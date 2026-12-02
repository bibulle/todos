// Rappels Web Push (#30) : abonnements (SQLite et MongoDB), routes /api/push/*, contenu et envoi quotidien.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { type Config, loadConfig } from '../src/config.js';
import { Db, type PushSubscriptionData, type Store, type Task } from '../src/db.js';
import { MongoStore } from '../src/mongo.js';
import { buildReminder, localDay, type PushSender, Reminders } from '../src/reminders.js';
import { generateVAPIDKeys } from 'web-push';
import { startTestMongo } from './mongo.js';

const dir = mkdtempSync(join(tmpdir(), 'todos-push-'));
function config(extra: Record<string, string> = {}): Config {
  return loadConfig({
    DB_PATH: join(dir, `t-${Math.random().toString(36).slice(2)}.db`),
    APP_PASSWORD: 'pw',
    MCP_TOKEN: 'tok',
    SECRET_KEY: 'secret',
    COOKIE_SECURE: 'false',
    APP_VERSION: 'test',
    VAPID_PUBLIC_KEY: 'BPub',
    VAPID_PRIVATE_KEY: 'priv',
    REMINDER_HOUR: '8',
    ...extra,
  });
}

const SUB = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p256', auth: 'au' } };

const mongo = startTestMongo();
afterAll(async () => (await mongo).stop());

const backends: Record<'sqlite' | 'mongo', (cfg: Config) => Promise<Store>> = {
  sqlite: async (cfg) => new Db(cfg.dbPath),
  mongo: async () => MongoStore.connect((await mongo).url, (await mongo).newDbName()),
};

/** Faux envoi : enregistre les notifications ; un endpoint contenant « gone » répond 410. */
function fakeSender() {
  const sent: { endpoint: string; payload: Record<string, string> }[] = [];
  const sender: PushSender = async (sub, payload) => {
    if (sub.endpoint.includes('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
    sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
  };
  return { sent, sender };
}

describe.each(Object.keys(backends) as (keyof typeof backends)[])('rappels, stockage %s', (backend) => {
  let db: Store;
  let cfg: Config;
  beforeAll(async () => {
    cfg = config();
    db = await backends[backend](cfg);
  }, 120_000);
  afterAll(async () => {
    await db.close();
  });

  it('enregistre, met à jour et supprime des abonnements', async () => {
    await db.savePushSubscription(SUB);
    await db.savePushSubscription({ ...SUB, keys: { p256dh: 'p2', auth: 'a2' } });
    await db.savePushSubscription({ endpoint: 'https://push.example.com/def', keys: { p256dh: 'x', auth: 'y' } });
    const subs: PushSubscriptionData[] = await db.listPushSubscriptions();
    expect(subs).toHaveLength(2);
    expect(subs.find((s) => s.endpoint === SUB.endpoint)?.keys).toEqual({ p256dh: 'p2', auth: 'a2' });
    await db.deletePushSubscription('https://push.example.com/def');
    expect(await db.listPushSubscriptions()).toHaveLength(1);
  });

  it('refuse un abonnement invalide', async () => {
    for (const bad of [null, {}, { endpoint: 'http://x', keys: { p256dh: 'a', auth: 'b' } }, { endpoint: 'https://x' }]) {
      await expect(Promise.resolve().then(() => db.savePushSubscription(bad))).rejects.toThrow(/Abonnement/);
    }
  });

  it('API : config, abonnement, test, désabonnement', async () => {
    const { sent, sender } = fakeSender();
    const { app } = createApp(cfg, db, sender);
    const agent = request.agent(app);
    expect((await request(app).get('/api/push/config')).status).toBe(401);
    await agent.post('/api/login').send({ password: 'pw' });
    expect((await agent.get('/api/push/config')).body).toEqual({ enabled: true, publicKey: 'BPub', hour: 8 });
    expect((await agent.post('/api/push/subscribe').send({ subscription: { endpoint: 'bad' } })).status).toBe(400);
    expect((await agent.post('/api/push/subscribe').send({ subscription: SUB })).status).toBe(201);
    await db.savePushSubscription({ endpoint: 'https://push.example.com/gone', keys: { p256dh: 'g', auth: 'g' } });
    const t = await agent.post('/api/push/test');
    expect(t.body).toEqual({ ok: true, sent: 1 });
    expect(sent[0].payload.title).toContain('rappels activés');
    // l'abonnement expiré (410) a été supprimé
    expect((await db.listPushSubscriptions()).map((s) => s.endpoint)).toEqual([SUB.endpoint]);
    expect((await agent.post('/api/push/unsubscribe').send({ endpoint: SUB.endpoint })).status).toBe(200);
    expect(await db.listPushSubscriptions()).toHaveLength(0);
  });

  it('envoi quotidien : une fois par jour, à l’heure prévue, seulement s’il y a quelque chose', async () => {
    const { sent, sender } = fakeSender();
    const r = new Reminders(db, cfg, sender);
    await db.savePushSubscription(SUB);
    const at = (h: number) => new Date(2026, 11, 2, h, 5);
    expect(await r.tick(at(8))).toBe(false); // rien d'échu
    const m = await db.createModule(`Rappels ${backend}`);
    await db.createTask(m.id, 'En retard', '', '2026-11-30');
    await db.createTask(m.id, 'Demain', '', '2026-12-03');
    await db.createTask(m.id, 'Plus tard', '', '2026-12-20');
    const r2 = new Reminders(db, cfg, sender);
    expect(await r2.tick(at(7))).toBe(false); // pas encore l'heure
    expect(await r2.tick(at(8))).toBe(true);
    expect(await r2.tick(at(8))).toBe(false); // déjà envoyé aujourd'hui
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.title).toBe('Tâches : 1 en retard, 1 demain');
    expect(sent[0].payload.body).toBe('• En retard\n• Demain');
  });
});

describe('rappels désactivés sans clés VAPID', () => {
  it('config enabled=false, abonnement refusé, pas de timer', async () => {
    const cfg = config({ VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '' });
    const db = new Db(cfg.dbPath);
    const { app, reminders } = createApp(cfg, db);
    expect(reminders.enabled).toBe(false);
    const agent = request.agent(app);
    await agent.post('/api/login').send({ password: 'pw' });
    expect((await agent.get('/api/push/config')).body).toEqual({ enabled: false, publicKey: null, hour: 8 });
    expect((await agent.post('/api/push/subscribe').send({ subscription: SUB })).status).toBe(400);
    reminders.start();
    reminders.stop();
    db.close();
  });
});

describe('envoi réel (web-push)', () => {
  it('chiffre et tente l’envoi ; un échec réseau ne supprime pas l’abonnement', async () => {
    const k = generateVAPIDKeys();
    const cfg = config({ VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey });
    const db = new Db(cfg.dbPath);
    const r = new Reminders(db, cfg);
    expect(r.enabled).toBe(true);
    // clés d'abonnement valides (P-256 + secret 16 octets), endpoint injoignable
    const sub = generateVAPIDKeys().publicKey;
    db.savePushSubscription({ endpoint: 'https://127.0.0.1:1/push', keys: { p256dh: sub, auth: 'AAAAAAAAAAAAAAAAAAAAAA' } });
    const warn = console.warn;
    console.warn = () => {};
    try {
      expect(await r.sendAll({ title: 't', body: 'b', url: '/', tag: 'x' })).toBe(0);
    } finally {
      console.warn = warn;
    }
    expect(db.listPushSubscriptions()).toHaveLength(1);
    db.close();
  });
});

describe('buildReminder', () => {
  const now = new Date(2026, 11, 2, 8);
  const task = (title: string, due: string | null, done = false) => ({ title, due_date: due, done }) as Task;

  it('rien à rappeler', () => {
    expect(buildReminder([], now)).toBeNull();
    expect(buildReminder([task('a', null), task('b', '2026-12-10'), task('c', '2026-12-01', true)], now)).toBeNull();
  });

  it('résume retards, jour et lendemain, limite à trois titres', () => {
    const p = buildReminder(
      [task('r1', '2026-11-01'), task('r2', '2026-12-01'), task('j', '2026-12-02'), task('d1', '2026-12-03'), task('d2', '2026-12-03')],
      now,
    );
    expect(p?.title).toBe("Tâches : 2 en retard, 1 aujourd'hui, 2 demain");
    expect(p?.body).toBe('• r1\n• r2\n• j\n… et 2 autres');
    expect(p?.tag).toBe('todos-rappel-2026-12-02');
  });

  it('localDay', () => {
    expect(localDay(0, now)).toBe('2026-12-02');
    expect(localDay(30, now)).toBe('2027-01-01');
  });
});
