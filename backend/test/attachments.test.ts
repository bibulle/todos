// Pièces jointes (#27) : stockage SQLite (BLOB) et MongoDB (GridFS), routes, limites, suppression en cascade.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { type Config, loadConfig } from '../src/config.js';
import { Db, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_TASK, type Store } from '../src/db.js';
import { MongoStore } from '../src/mongo.js';
import { startTestMongo } from './mongo.js';

const dir = mkdtempSync(join(tmpdir(), 'todos-att-'));
function config(): Config {
  return loadConfig({
    DB_PATH: join(dir, `t-${Math.random().toString(36).slice(2)}.db`),
    APP_PASSWORD: 'pw',
    MCP_TOKEN: 'tok',
    SECRET_KEY: 'secret',
    COOKIE_SECURE: 'false',
    APP_VERSION: 'test',
  });
}

// PNG 1×1
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const mongo = startTestMongo();
afterAll(async () => (await mongo).stop());

const backends: Record<'sqlite' | 'mongo', (cfg: Config) => Promise<Store>> = {
  sqlite: async (cfg) => new Db(cfg.dbPath),
  mongo: async () => MongoStore.connect((await mongo).url, (await mongo).newDbName()),
};

describe.each(Object.keys(backends) as (keyof typeof backends)[])('pièces jointes, stockage %s', (backend) => {
  let db: Store;
  let app: Express;
  let agent: ReturnType<typeof request.agent>;
  beforeAll(async () => {
    const cfg = config();
    db = await backends[backend](cfg);
    app = createApp(cfg, db).app;
    agent = request.agent(app);
    await agent.post('/api/login').send({ password: 'pw' });
  }, 120_000);
  afterAll(async () => {
    await db.close();
  });

  const upload = (taskId: number, data: Buffer, type = 'image/png', name = 'tableau électrique.png') =>
    agent.post(`/api/tasks/${taskId}/attachments`).query({ name }).set('Content-Type', type).send(data);

  it('ajoute, liste, sert et supprime une photo', async () => {
    const m = await db.createModule('Électricité');
    const t = await db.createTask(m.id, 'Tableau');
    expect((await request(app).get(`/api/tasks/${t.id}/attachments`)).status).toBe(401);

    const up = await upload(t.id, PNG);
    expect(up.status, up.text).toBe(201);
    expect(up.body).toMatchObject({ task_id: t.id, filename: 'tableau électrique.png', mime: 'image/png', size: PNG.length });

    const list = await agent.get(`/api/tasks/${t.id}/attachments`);
    expect(list.body.map((a: { id: number }) => a.id)).toEqual([up.body.id]);

    const get = await agent.get(`/api/attachments/${up.body.id}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(get.status).toBe(200);
    expect(get.headers['content-type']).toBe('image/png');
    expect(get.headers['x-content-type-options']).toBe('nosniff');
    expect(get.headers['content-disposition']).toContain("filename*=UTF-8''tableau%20%C3%A9lectrique.png");
    expect(Buffer.compare(get.body as Buffer, PNG)).toBe(0);

    expect((await agent.delete(`/api/attachments/${up.body.id}`)).status).toBe(200);
    expect((await agent.get(`/api/attachments/${up.body.id}`)).status).toBe(404);
    expect((await agent.get(`/api/tasks/${t.id}/attachments`)).body).toEqual([]);
  });

  it('refuse les types non pris en charge, les fichiers vides ou trop lourds, une tâche inconnue', async () => {
    const m = await db.createModule('Limites');
    const t = await db.createTask(m.id, 'x');
    expect((await upload(t.id, Buffer.from('<svg/>'), 'image/svg+xml')).status).toBe(400);
    expect((await upload(t.id, Buffer.from('MZ'), 'application/octet-stream')).status).toBe(400);
    expect((await upload(t.id, Buffer.alloc(0))).status).toBe(400);
    expect((await upload(t.id, Buffer.alloc(MAX_ATTACHMENT_BYTES + 1))).status).toBe(413);
    expect((await upload(99999, PNG)).status).toBe(404);
    // un PDF passe, le nom est nettoyé
    const pdf = await upload(t.id, Buffer.from('%PDF-1.4'), 'application/pdf', '../../facture\n.pdf');
    expect(pdf.status).toBe(201);
    expect(pdf.body.filename).toBe('....facture.pdf');
  });

  it(`limite à ${MAX_ATTACHMENTS_PER_TASK} pièces jointes par tâche`, async () => {
    const m = await db.createModule('Beaucoup');
    const t = await db.createTask(m.id, 'x');
    for (let i = 0; i < MAX_ATTACHMENTS_PER_TASK; i++) await db.addAttachment(t.id, `p${i}.png`, 'image/png', PNG);
    const r = await upload(t.id, PNG);
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('max');
  });

  it('supprime les pièces jointes avec la tâche et avec le module', async () => {
    const m = await db.createModule('Cascade');
    const t1 = await db.createTask(m.id, 'un');
    const t2 = await db.createTask(m.id, 'deux');
    const a1 = await db.addAttachment(t1.id, 'a.png', 'image/png', PNG);
    const a2 = await db.addAttachment(t2.id, 'b.png', 'image/png', PNG);
    await db.deleteTask(t1.id);
    await expect(Promise.resolve().then(() => db.getAttachment(a1.id))).rejects.toThrow(/introuvable/);
    expect((await db.getAttachment(a2.id)).size).toBe(PNG.length);
    await db.deleteModule(m.id);
    await expect(Promise.resolve().then(() => db.getAttachment(a2.id))).rejects.toThrow(/introuvable/);
  });
});
