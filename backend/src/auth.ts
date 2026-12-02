// Authentification : mot de passe + cookie signé pour le web, jeton fixe pour le MCP.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Config } from './config.js';

export const COOKIE_NAME = 'taches_session';
export const SESSION_MAX_AGE = 90 * 24 * 3600; // 90 jours, en secondes

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export class Auth {
  constructor(private readonly cfg: Config) {}

  private sign(payload: string): string {
    return createHmac('sha256', this.cfg.secretKey).update(payload).digest('hex');
  }

  makeSession(): string {
    const exp = String(Math.floor(Date.now() / 1000) + SESSION_MAX_AGE);
    return `${exp}.${this.sign(exp)}`;
  }

  checkSession(value: string | undefined): boolean {
    if (!value || !value.includes('.')) return false;
    const i = value.indexOf('.');
    const exp = value.slice(0, i);
    const sig = value.slice(i + 1);
    if (!safeEqual(sig, this.sign(exp))) return false;
    return /^\d+$/.test(exp) && Number(exp) > Date.now() / 1000;
  }

  checkPassword(password: string): boolean {
    return Boolean(this.cfg.appPassword) && safeEqual(password, this.cfg.appPassword);
  }

  /** Exige `Authorization: Bearer <MCP_TOKEN>` ou `X-API-Key: <MCP_TOKEN>`. */
  mcpGuard = (req: Request, res: Response, next: NextFunction): void => {
    let token = req.get('x-api-key') ?? '';
    const authz = req.get('authorization') ?? '';
    if (!token && authz.toLowerCase().startsWith('bearer ')) token = authz.slice(7).trim();
    if (this.cfg.mcpToken && token && safeEqual(token, this.cfg.mcpToken)) {
      next();
      return;
    }
    res.status(401).json({ error: 'unauthorized' });
  };

  /** Session web obligatoire. */
  /** Jeton d'API valide (`Authorization: Bearer …` ou `X-API-Key`) ? Toujours faux si API_TOKEN n'est pas défini. */
  checkApiToken(req: Request): boolean {
    if (!this.cfg.apiToken) return false;
    let token = req.get('x-api-key') ?? '';
    const authz = req.get('authorization') ?? '';
    if (!token && authz.toLowerCase().startsWith('bearer ')) token = authz.slice(7).trim();
    return Boolean(token) && safeEqual(token, this.cfg.apiToken);
  }

  /** Session web obligatoire, ou jeton d'API (intégrations : Home Assistant, scripts). */
  sessionGuard = (req: Request, res: Response, next: NextFunction): void => {
    if (this.checkSession(req.cookies?.[COOKIE_NAME]) || this.checkApiToken(req)) {
      next();
      return;
    }
    res.status(401).json({ error: 'Non connecté' });
  };
}
