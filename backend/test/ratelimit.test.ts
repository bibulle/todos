// Limitation des tentatives de connexion (#20).
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Db } from '../src/db.js';
import { LoginLimiter } from '../src/ratelimit.js';

describe('LoginLimiter', () => {
  const make = () => {
    let t = 1_000_000;
    const lim = new LoginLimiter({ maxFailures: 3, globalMaxFailures: 5, windowMs: 60_000, lockMs: 120_000, now: () => t });
    return { lim, advance: (ms: number) => (t += ms) };
  };

  it("bloque une IP après N échecs, puis la libère à la fin du blocage", () => {
    const { lim, advance } = make();
    for (let i = 0; i < 2; i++) lim.recordFailure('a');
    expect(lim.retryAfter('a')).toBe(0);
    lim.recordFailure('a');
    expect(lim.retryAfter('a')).toBe(120);
    expect(lim.retryAfter('b')).toBe(0); // une autre IP n'est pas concernée
    advance(120_000);
    expect(lim.retryAfter('a')).toBe(0);
  });

  it('oublie les échecs sortis de la fenêtre', () => {
    const { lim, advance } = make();
    lim.recordFailure('a');
    lim.recordFailure('a');
    advance(61_000);
    lim.recordFailure('a');
    expect(lim.retryAfter('a')).toBe(0);
  });

  it('une connexion réussie remet le compteur de l’IP à zéro', () => {
    const { lim } = make();
    lim.recordFailure('a');
    lim.recordFailure('a');
    lim.recordSuccess('a');
    lim.recordFailure('a');
    expect(lim.retryAfter('a')).toBe(0);
  });

  it('bloque tout le monde après trop d’échecs répartis sur plusieurs IP', () => {
    const { lim } = make();
    for (const ip of ['1', '2', '3', '4', '5']) lim.recordFailure(ip);
    expect(lim.retryAfter('6')).toBe(120);
  });
});

describe('POST /api/login limité', () => {
  const cfg = loadConfig({
    APP_PASSWORD: 'pw',
    MCP_TOKEN: 'tok',
    SECRET_KEY: 'secret',
    COOKIE_SECURE: 'false',
    LOGIN_MAX_FAILURES: '3',
    LOGIN_WINDOW_MINUTES: '15',
    APP_VERSION: 'test',
  });
  const { app } = createApp(cfg, new Db(':memory:'));

  it('répond 429 après 3 échecs, même envoyés en parallèle, y compris avec le bon mot de passe', async () => {
    const tries = await Promise.all(
      Array.from({ length: 6 }, () => request(app).post('/api/login').send({ password: 'mauvais' })),
    );
    const codes = tries.map((r) => r.status).sort();
    expect(codes).toEqual([401, 401, 401, 429, 429, 429]);

    const locked = await request(app).post('/api/login').send({ password: 'pw' });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    expect(locked.body.error).toContain('Trop de tentatives');
  });
});
