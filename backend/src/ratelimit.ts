// Limitation des tentatives de connexion (en mémoire : l'appli tourne sur un seul réplica).
//
// - par adresse IP : après `maxFailures` échecs dans la fenêtre, l'IP est bloquée pendant `lockMs` ;
// - globalement : après `globalMaxFailures` échecs (toutes IP confondues) dans la fenêtre, toute
//   connexion est refusée pendant `lockMs` (protège contre une attaque répartie sur beaucoup d'IP).
// Une connexion réussie remet le compteur de l'IP à zéro. Les compteurs sont enregistrés de façon
// synchrone, avant toute attente : des requêtes envoyées en parallèle sont donc bien comptées.

export interface LoginLimiterOptions {
  maxFailures: number;
  globalMaxFailures: number;
  windowMs: number;
  lockMs: number;
  now?: () => number;
}

interface Entry {
  failures: number[];
  lockedUntil: number;
}

export class LoginLimiter {
  private readonly byIp = new Map<string, Entry>();
  private readonly global: Entry = { failures: [], lockedUntil: 0 };
  private readonly now: () => number;

  constructor(private readonly opts: LoginLimiterOptions) {
    this.now = opts.now ?? Date.now;
  }

  /** Secondes restantes avant de pouvoir réessayer, ou 0 si la tentative est autorisée. */
  retryAfter(ip: string): number {
    const t = this.now();
    const until = Math.max(this.global.lockedUntil, this.byIp.get(ip)?.lockedUntil ?? 0);
    return until > t ? Math.ceil((until - t) / 1000) : 0;
  }

  recordFailure(ip: string): void {
    const t = this.now();
    this.bump(this.entry(ip), this.opts.maxFailures, t);
    this.bump(this.global, this.opts.globalMaxFailures, t);
    this.prune(t);
  }

  recordSuccess(ip: string): void {
    this.byIp.delete(ip);
  }

  private entry(ip: string): Entry {
    let e = this.byIp.get(ip);
    if (!e) {
      e = { failures: [], lockedUntil: 0 };
      this.byIp.set(ip, e);
    }
    return e;
  }

  private bump(e: Entry, max: number, t: number): void {
    e.failures = e.failures.filter((f) => f > t - this.opts.windowMs);
    e.failures.push(t);
    if (e.failures.length >= max) {
      e.lockedUntil = t + this.opts.lockMs;
      e.failures = [];
    }
  }

  /** Évite que la table grossisse indéfiniment. */
  private prune(t: number): void {
    if (this.byIp.size < 1000) return;
    for (const [ip, e] of this.byIp) {
      if (e.lockedUntil <= t && e.failures.every((f) => f <= t - this.opts.windowMs)) this.byIp.delete(ip);
    }
  }
}
