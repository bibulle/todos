import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/**
 * Rappels d'échéance par notification (#30).
 * - unsupported : navigateur sans Web Push (ou page non sécurisée) ;
 * - disabled : serveur sans clés VAPID ;
 * - denied : notifications refusées dans le navigateur ;
 * - off / on : rappels désactivés / activés sur cet appareil.
 */
export type PushState = 'unsupported' | 'disabled' | 'denied' | 'off' | 'on';

interface PushConfig {
  enabled: boolean;
  publicKey: string | null;
  hour: number;
}

/** Clé VAPID publique (base64url) → octets, pour pushManager.subscribe. */
export function vapidKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly http = inject(HttpClient);
  readonly state = signal<PushState>('unsupported');
  readonly hour = signal(8);
  readonly busy = signal(false);
  private config: PushConfig | null = null;

  private supported(): boolean {
    return typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }

  private async registration(): Promise<ServiceWorkerRegistration | null> {
    return (await navigator.serviceWorker.getRegistration('/')) ?? null;
  }

  /** Détermine l'état sur cet appareil (à appeler après connexion). */
  async init(): Promise<void> {
    if (!this.supported()) return this.state.set('unsupported');
    try {
      this.config = await firstValueFrom(this.http.get<PushConfig>('/api/push/config'));
    } catch {
      return;
    }
    this.hour.set(this.config.hour);
    if (!this.config.enabled || !this.config.publicKey) return this.state.set('disabled');
    if (Notification.permission === 'denied') return this.state.set('denied');
    let sub: PushSubscription | null = null;
    try {
      const reg = await this.registration();
      sub = reg ? await reg.pushManager.getSubscription() : null;
    } catch {
      return this.state.set('unsupported'); // service worker ou push indisponible malgré l'API
    }
    if (sub) {
      // ré-enregistre (base neuve, clés changées…) : sans effet si déjà connu du serveur
      void firstValueFrom(this.http.post('/api/push/subscribe', { subscription: sub.toJSON() })).catch(() => {});
    }
    this.state.set(sub ? 'on' : 'off');
  }

  async enable(): Promise<void> {
    if (!this.config?.publicKey || this.busy()) return;
    this.busy.set(true);
    try {
      if ((await Notification.requestPermission()) !== 'granted') return this.state.set('denied');
      const reg = (await this.registration()) ?? (await navigator.serviceWorker.register('/sw.js'));
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyBytes(this.config.publicKey) }));
      await firstValueFrom(this.http.post('/api/push/subscribe', { subscription: sub.toJSON() }));
      await firstValueFrom(this.http.post('/api/push/test', {}));
      this.state.set('on');
    } catch (e) {
      console.warn('Activation des rappels impossible :', e);
    } finally {
      this.busy.set(false);
    }
  }

  async disable(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const sub = await (await this.registration())?.pushManager.getSubscription();
      if (sub) {
        await firstValueFrom(this.http.post('/api/push/unsubscribe', { endpoint: sub.endpoint })).catch(() => {});
        await sub.unsubscribe();
      }
      this.state.set('off');
    } finally {
      this.busy.set(false);
    }
  }
}
