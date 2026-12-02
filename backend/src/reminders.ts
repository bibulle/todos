// Rappels d'échéance par notification Web Push (#30).
//
// Chaque appareil qui active les rappels enregistre un abonnement Web Push. Une fois par jour, à
// REMINDER_HOUR (heure locale du serveur : TZ), le serveur envoie à tous les abonnés un résumé des
// tâches en retard, du jour et du lendemain — rien s'il n'y en a pas.
import { sendNotification } from 'web-push';
import type { Config } from './config.js';
import type { PushSubscriptionData, Store, Task } from './db.js';

/** Date locale (YYYY-MM-DD) du jour décalé de `offset` jours. */
export function localDay(offset = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** Envoie une notification ; doit rejeter avec `statusCode` 404/410 si l'abonnement n'existe plus. */
export type PushSender = (sub: PushSubscriptionData, payload: string) => Promise<unknown>;

/** Résumé du jour, ou null s'il n'y a rien à rappeler. */
export function buildReminder(openTasks: Task[], now = new Date()): PushPayload | null {
  const today = localDay(0, now);
  const tomorrow = localDay(1, now);
  const late = openTasks.filter((t) => !t.done && t.due_date && t.due_date < today);
  const todayTasks = openTasks.filter((t) => !t.done && t.due_date === today);
  const tomorrowTasks = openTasks.filter((t) => !t.done && t.due_date === tomorrow);
  const all = [...late, ...todayTasks, ...tomorrowTasks];
  if (!all.length) return null;
  const parts = [
    late.length && `${late.length} en retard`,
    todayTasks.length && `${todayTasks.length} aujourd'hui`,
    tomorrowTasks.length && `${tomorrowTasks.length} demain`,
  ].filter(Boolean);
  const names = all.slice(0, 3).map((t) => `• ${t.title}`);
  if (all.length > 3) names.push(`… et ${all.length - 3} autre${all.length - 3 > 1 ? 's' : ''}`);
  return {
    title: `Tâches : ${parts.join(', ')}`,
    body: names.join('\n'),
    url: '/',
    tag: `todos-rappel-${today}`,
  };
}

export class Reminders {
  private lastSentDay: string | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  readonly sender: PushSender | null;

  constructor(
    private readonly db: Store,
    private readonly cfg: Pick<Config, 'vapidPublicKey' | 'vapidPrivateKey' | 'vapidSubject' | 'reminderHour'>,
    sender?: PushSender,
  ) {
    if (sender) this.sender = sender;
    else if (cfg.vapidPublicKey && cfg.vapidPrivateKey) {
      const details = { subject: cfg.vapidSubject, publicKey: cfg.vapidPublicKey, privateKey: cfg.vapidPrivateKey };
      this.sender = (sub, payload) => sendNotification(sub, payload, { vapidDetails: details, TTL: 12 * 3600 });
    } else this.sender = null;
  }

  get enabled(): boolean {
    return this.sender !== null && Boolean(this.cfg.vapidPublicKey);
  }

  /** Envoie à tous les abonnés ; supprime les abonnements expirés. Renvoie le nombre d'envois réussis. */
  async sendAll(payload: PushPayload): Promise<number> {
    if (!this.sender) return 0;
    const subs = await this.db.listPushSubscriptions();
    const json = JSON.stringify(payload);
    let ok = 0;
    for (const sub of subs) {
      try {
        await this.sender(sub, json);
        ok++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await this.db.deletePushSubscription(sub.endpoint);
        else console.warn(`Rappel non envoyé (${code ?? 'erreur'}) :`, (e as Error).message);
      }
    }
    return ok;
  }

  /** À appeler régulièrement : envoie le rappel une fois par jour, à l'heure prévue. */
  async tick(now = new Date()): Promise<boolean> {
    const today = localDay(0, now);
    if (now.getHours() !== this.cfg.reminderHour || this.lastSentDay === today) return false;
    this.lastSentDay = today;
    const payload = buildReminder(await this.db.listTasks(null, 'open', null, 2000), now);
    if (!payload) return false;
    await this.sendAll(payload);
    return true;
  }

  start(): void {
    if (!this.enabled) return;
    const now = new Date();
    // Démarré après l'heure du rappel : celui du jour est considéré comme envoyé (pas de doublon au redémarrage).
    if (now.getHours() >= this.cfg.reminderHour) this.lastSentDay = localDay(0, now);
    this.timer = setInterval(() => void this.tick().catch((e) => console.error('Rappels :', e)), 60_000);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
