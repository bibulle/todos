// Portage des tests pytest de la version Python (tests/test_app.py), plus quelques cas en complément.
// Toute la suite tourne deux fois : sur SQLite et sur MongoDB (voir test/mongo.ts pour le serveur Mongo de test).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { type Config, loadConfig } from '../src/config.js';
import { Db, type Store } from '../src/db.js';
import { MongoStore, openStore } from '../src/mongo.js';
import { startTestMongo } from './mongo.js';

const dir = mkdtempSync(join(tmpdir(), 'todos-'));
const staticDir = join(dir, 'public');
mkdirSync(staticDir);
writeFileSync(join(staticDir, 'index.html'), '<!doctype html><html><head><title>Tâches</title></head><body></body></html>');
writeFileSync(join(staticDir, 'manifest.webmanifest'), '{}');

function config(extra: Record<string, string> = {}): Config {
  return loadConfig({
    DB_PATH: join(dir, `test-${Math.random().toString(36).slice(2)}.db`),
    APP_PASSWORD: 'pw',
    MCP_TOKEN: 'tok',
    SECRET_KEY: 'secret',
    COOKIE_SECURE: 'false',
    STATIC_DIR: staticDir,
    APP_VERSION: 'test',
    ...extra,
  });
}

const MCP_HEADERS = {
  Authorization: 'Bearer tok',
  Accept: 'application/json, text/event-stream',
  'MCP-Protocol-Version': '2025-06-18',
};

const mongo = startTestMongo();
afterAll(async () => (await mongo).stop());

/** Fabrique un stockage vide pour chaque moteur. */
const backends: Record<'sqlite' | 'mongo', (cfg: Config) => Promise<Store>> = {
  sqlite: async (cfg) => new Db(cfg.dbPath),
  mongo: async () => MongoStore.connect((await mongo).url, (await mongo).newDbName()),
};

describe.each(Object.keys(backends) as (keyof typeof backends)[])('stockage %s', (backend) => {
  let app: Express;
  let db: Store;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    const cfg = config();
    db = await backends[backend](cfg);
    app = createApp(cfg, db).app;
    agent = request.agent(app);
  }, 120_000);
  afterAll(async () => {
    await db.close();
  });

  function rpc(method: string, params: object = {}, headers: Record<string, string> = MCP_HEADERS) {
    return request(app).post('/mcp').set(headers).send({ jsonrpc: '2.0', id: 1, method, params });
  }

  async function call(tool: string, args: object = {}) {
    const r = await rpc('tools/call', { name: tool, arguments: args });
    expect(r.status, r.text).toBe(200);
    return r.body.result;
  }

  describe('web', () => {
    it('health', async () => {
      expect((await request(app).get('/healthz')).text).toBe('ok');
    });

    it('requires login', async () => {
      expect((await request(app).get('/api/tasks')).status).toBe(401);
      expect((await request(app).post('/api/login').send({ password: 'bad' })).status).toBe(401);
    });

    it('crud', async () => {
      expect((await agent.post('/api/login').send({ password: 'pw' })).status).toBe(200);
      const m = (await agent.post('/api/modules').send({ name: 'Électronique', icon: '🔌' })).body;
      expect((await agent.post('/api/modules').send({ name: 'electronique' })).status).toBe(400); // doublon
      let t = (await agent.post('/api/tasks').send({ module_id: m.id, title: 'Mesurer les câbles' })).body;
      expect(t.module_name).toBe('Électronique');
      expect(t.done).toBe(false);
      t = (await agent.patch(`/api/tasks/${t.id}`).send({ done: true })).body;
      expect(t.done).toBe(true);
      expect(t.done_at).toBeTruthy();
      expect((await agent.get('/api/tasks?status=open')).body).toEqual([]);
      expect((await agent.get('/api/tasks?status=done')).body).toHaveLength(1);
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ due_date: 'pas-une-date' })).status).toBe(400);
      expect((await agent.delete('/api/tasks/9999')).status).toBe(404);
    });

    it('module counts, due date and invalid json', async () => {
      const mods = (await agent.get('/api/modules')).body;
      const elec = mods.find((m: { name: string }) => m.name === 'Électronique');
      expect(elec).toMatchObject({ open_count: 0, done_count: 1, archived: false });
      const t = (await agent.post('/api/tasks').send({ module_id: elec.id, title: 'Souder', due_date: '2026-12-24' })).body;
      expect(t.due_date).toBe('2026-12-24');
      const cleared = (await agent.patch(`/api/tasks/${t.id}`).send({ due_date: '' })).body;
      expect(cleared.due_date).toBeNull();
      const bad = await agent.post('/api/tasks').set('Content-Type', 'application/json').send('{oops');
      expect(bad.status).toBe(400);
    });

    it('static', async () => {
      const r = await request(app).get('/');
      expect(r.status).toBe(200);
      expect(r.text).toContain('<title>Tâches</title>');
      expect((await request(app).get('/manifest.webmanifest')).status).toBe(200);
    });
  });

  describe('mcp', () => {
    it('requires token', async () => {
      expect((await rpc('tools/list', {}, { ...MCP_HEADERS, Authorization: 'Bearer nope' })).status).toBe(401);
      expect((await rpc('tools/list', {}, { ...MCP_HEADERS, Authorization: '' })).status).toBe(401);
      const r = await rpc('tools/list', {}, { ...MCP_HEADERS, Authorization: '', 'X-API-Key': 'tok' });
      expect(r.status).toBe(200);
    });

    it('flow', async () => {
      const init = await rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'vitest', version: '1' },
      });
      expect(init.body.result.serverInfo.name).toBe('todos');
      const names = new Set((await rpc('tools/list')).body.result.tools.map((t: { name: string }) => t.name));
      for (const n of ['list_tasks', 'add_task', 'complete_task', 'delete_task', 'create_module']) {
        expect(names.has(n)).toBe(true);
      }

      await call('create_module', { name: 'Bricolage', icon: '🔨' });
      const res = await call('add_task', { module: 'bricolage', title: 'Finir la cabane', notes: "barrière d'abord" });
      expect(res.isError).toBeFalsy();
      const task = JSON.parse(res.content[0].text);
      expect(task.module_name).toBe('Bricolage');

      const found = (await call('list_tasks', { query: 'cabane' })).structuredContent.result;
      expect(found.map((t: { id: number }) => t.id)).toEqual([task.id]);

      const done = JSON.parse((await call('complete_task', { task_id: task.id })).content[0].text);
      expect(done.done).toBe(true);

      const err = await call('add_task', { module: 'Cuisine', title: 'x' });
      expect(err.isError).toBe(true);
      expect(err.content[0].text).toContain('Modules existants');

      await call('update_module', { module: 'Bricolage', archived: true });
      const mods = (await call('list_modules')).structuredContent.result;
      expect(mods.map((m: { name: string }) => m.name)).not.toContain('Bricolage');
    });

    it('réordonnancement par l’API (#24)', async () => {
      const mods = (await agent.get('/api/modules')).body;
      const elec = mods.find((m: { name: string }) => m.name === 'Électronique');
      const t1 = (await agent.post('/api/tasks').send({ module_id: elec.id, title: 'premier' })).body;
      const t2 = (await agent.post('/api/tasks').send({ module_id: elec.id, title: 'second' })).body;
      const res = await agent.post('/api/tasks/reorder').send({ module_id: elec.id, ids: [t2.id, t1.id] });
      expect(res.status).toBe(200);
      const open = (await agent.get(`/api/tasks?module_id=${elec.id}`)).body.map((t: { id: number }) => t.id);
      expect(open.indexOf(t2.id)).toBeLessThan(open.indexOf(t1.id));
      expect((await agent.post('/api/tasks/reorder').send({ module_id: elec.id, ids: 'x' })).status).toBe(400);
      const ids = mods.map((m: { id: number }) => m.id).reverse();
      expect((await agent.post('/api/modules/reorder').send({ ids })).status).toBe(200);
      expect((await agent.get('/api/modules')).body.map((m: { id: number }) => m.id)).toEqual(ids);
      await agent.delete(`/api/tasks/${t1.id}`);
      await agent.delete(`/api/tasks/${t2.id}`);
    });

    it('move_task et reorder_modules par le MCP (#24)', async () => {
      const ids = async () => (await call('list_tasks', { module: 'Bricolage' })).structuredContent.result.map((t: { id: number }) => t.id);
      const mk = async (title: string) => JSON.parse((await call('add_task', { module: 'Bricolage', title })).content[0].text).id as number;
      const a = await mk('m-un');
      const b = await mk('m-deux');
      const c = await mk('m-trois');
      const start = await ids();
      const moved = (await call('move_task', { task_id: c, position: 1 })).structuredContent.result;
      expect(moved[0].id).toBe(c);
      expect(await ids()).toEqual([c, ...start.filter((id: number) => id !== c)]);
      await call('move_task', { task_id: c, position: 999 });
      expect((await ids()).at(-1)).toBe(c);
      await call('complete_task', { task_id: a });
      const err = await call('move_task', { task_id: a, position: 1 });
      expect(err.isError).toBe(true);
      expect(err.content[0].text).toContain('ouvertes');

      const before = (await call('list_modules')).structuredContent.result.map((m: { name: string }) => m.name);
      const last = before.at(-1);
      const after = (await call('reorder_modules', { modules: [last] })).structuredContent.result.map((m: { name: string }) => m.name);
      expect(after).toEqual([last, ...before.slice(0, -1)]);
      expect((await call('reorder_modules', { modules: ['Inconnu'] })).isError).toBe(true);
      await call('reorder_modules', { modules: before });
      for (const id of [a, b, c]) await call('delete_task', { task_id: id });
    });

    it('checklist par l’API et par le MCP (#23)', async () => {
      const elec = (await agent.get('/api/modules')).body.find((m: { name: string }) => m.name === 'Électronique');
      const t = (await agent.post('/api/tasks').send({ module_id: elec.id, title: 'Tableau électrique' })).body;
      const patched = (await agent.patch(`/api/tasks/${t.id}`).send({ checklist: [{ text: 'Couper le courant', done: false }] })).body;
      expect(patched.checklist).toEqual([{ text: 'Couper le courant', done: false }]);
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ checklist: 'x' })).status).toBe(400);

      const added = JSON.parse((await call('add_checklist_items', { task_id: t.id, items: ['Poser le disjoncteur', 'Tester'] })).content[0].text);
      expect(added.checklist.map((c: { index: number; text: string }) => `${c.index}:${c.text}`)).toEqual([
        '0:Couper le courant',
        '1:Poser le disjoncteur',
        '2:Tester',
      ]);
      const byText = JSON.parse((await call('check_checklist_item', { task_id: t.id, text: 'poser' })).content[0].text);
      expect(byText.checklist[1].done).toBe(true);
      const byIndex = JSON.parse((await call('check_checklist_item', { task_id: t.id, index: 1, done: false })).content[0].text);
      expect(byIndex.checklist[1].done).toBe(false);
      const missing = await call('check_checklist_item', { task_id: t.id, text: 'inconnue' });
      expect(missing.isError).toBe(true);
      expect(missing.content[0].text).toContain('0: Couper le courant');
      const cleared = JSON.parse((await call('update_task', { task_id: t.id, checklist: [] })).content[0].text);
      expect(cleared.checklist).toBeUndefined();
      await agent.delete(`/api/tasks/${t.id}`);
    });

    it('due_before par l’API et par le MCP (#26)', async () => {
      const elec = (await agent.get('/api/modules')).body.find((m: { name: string }) => m.name === 'Électronique');
      const t = (await agent.post('/api/tasks').send({ module_id: elec.id, title: 'Échéance proche', due_date: '2000-01-01' })).body;
      const api = (await agent.get('/api/tasks?due_before=2000-01-31')).body;
      expect(api.map((x: { id: number }) => x.id)).toEqual([t.id]);
      expect((await agent.get('/api/tasks?due_before=31/01')).status).toBe(400);
      const mcp = (await call('list_tasks', { due_before: '2000-01-31' })).structuredContent.result;
      expect(mcp.map((x: { id: number }) => x.id)).toEqual([t.id]);
      await agent.delete(`/api/tasks/${t.id}`);
    });

    it('épinglage par l’API et par le MCP (#25)', async () => {
      const mods = (await agent.get('/api/modules')).body;
      const elec = mods.find((m: { name: string }) => m.name === 'Électronique');
      const t = (await agent.post('/api/tasks').send({ module_id: elec.id, title: 'À épingler' })).body;
      expect(t.pinned).toBe(false);
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ pinned: true })).body.pinned).toBe(true);
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ pinned: 'false' })).body.pinned).toBe(false);
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ pinned: 'oui' })).status).toBe(400);
      const viaMcp = JSON.parse((await call('add_task', { module: 'electronique', title: 'Épinglée par Claude', pinned: true })).content[0].text);
      expect(viaMcp.pinned).toBe(true);
      const first = (await call('list_tasks', { module: 'electronique' })).structuredContent.result[0];
      expect(first.id).toBe(viaMcp.id);
      const unpinned = JSON.parse((await call('update_task', { task_id: viaMcp.id, pinned: false })).content[0].text);
      expect(unpinned.pinned).toBeUndefined();
      await call('delete_task', { task_id: viaMcp.id });
      await agent.delete(`/api/tasks/${t.id}`);
    });

    it('booléens stricts pour done et archived (#21)', async () => {
      const elec = (await agent.get('/api/modules')).body.find((m: { name: string }) => m.name === 'Électronique');
      const t = (await agent.post('/api/tasks').send({ module_id: elec.id, title: 'Booléen' })).body;
      const bad = await agent.patch(`/api/tasks/${t.id}`).send({ done: 'peut-être' });
      expect(bad.status).toBe(400);
      expect(bad.body.error).toContain('true ou false');
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ done: 'false' })).body.done).toBe(false); // plus d'inversion
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ done: 'true' })).body.done).toBe(true);
      expect((await agent.patch(`/api/tasks/${t.id}`).send({ done: 0 })).body.done).toBe(false);
      const m = (await agent.post('/api/modules').send({ name: 'Booléens' })).body;
      expect((await agent.patch(`/api/modules/${m.id}`).send({ archived: 'false' })).body.archived).toBe(false);
      expect((await agent.patch(`/api/modules/${m.id}`).send({ archived: 'non' })).status).toBe(400);
      expect((await agent.patch(`/api/modules/${m.id}`).send({ archived: true })).body.archived).toBe(true);
      await agent.delete(`/api/modules/${m.id}`);
      await agent.delete(`/api/tasks/${t.id}`);
    });

    it('update_task moves and reopen_task reopens', async () => {
      const t = JSON.parse((await call('add_task', { module: 'electronique', title: 'Tester' })).content[0].text);
      await call('update_module', { module: 'Bricolage', archived: false });
      const moved = JSON.parse((await call('update_task', { task_id: t.id, module: 'Bricolage' })).content[0].text);
      expect(moved.module_name).toBe('Bricolage');
      await call('complete_task', { task_id: t.id });
      const reopened = JSON.parse((await call('reopen_task', { task_id: t.id })).content[0].text);
      expect(reopened.done).toBe(false);
      const del = JSON.parse((await call('delete_task', { task_id: t.id })).content[0].text);
      expect(del.deleted).toBe(true);
    });
  });

  describe('db', () => {
    let mem: Db;
    beforeAll(() => {
      mem = new Db(':memory:');
    });
    afterAll(() => mem.close());

    it('finds modules by name ignoring case, accents and brackets', async () => {
      const m = await mem.createModule('Home Assistant');
      expect((await mem.findModule('[home assistant]')).id).toBe(m.id);
      expect((await mem.findModule(String(m.id))).name).toBe('Home Assistant');
    });

    it('accepts Material icon names as module icon', async () => {
      const m = await mem.updateModule((await mem.findModule('home assistant')).id, { icon: 'electrical_services' });
      expect(m.icon).toBe('electrical_services');
      await expect(async () => mem.updateModule(m.id, { icon: 'x'.repeat(41) })).rejects.toThrow('40');
    });

    it('rejects impossible dates', async () => {
      const m = await mem.findModule('home assistant');
      await expect(async () => mem.createTask(m.id, 'x', '', '2026-02-30')).rejects.toThrow('AAAA-MM-JJ');
    });

    it('sorts open tasks by due date (none last), then creation; done tasks by completion', async () => {
      const m = await mem.createModule('Tri');
      const a = await mem.createTask(m.id, 'sans échéance');
      const b = await mem.createTask(m.id, 'plus tard', '', '2030-05-01');
      const c = await mem.createTask(m.id, 'bientôt', '', '2030-01-01');
      expect((await mem.listTasks(m.id)).map((t) => t.id)).toEqual([c.id, b.id, a.id]);
      await mem.updateTask(b.id, { done: true });
      await new Promise((r) => setTimeout(r, 1100)); // done_at à la seconde
      await mem.updateTask(a.id, { done: true });
      expect((await mem.listTasks(m.id, 'done')).map((t) => t.id)).toEqual([a.id, b.id]);
      expect((await mem.listTasks(m.id, 'all', 'BIENT')).map((t) => t.id)).toEqual([c.id]);
      expect((await mem.listModules()).find((x) => x.id === m.id)).toMatchObject({ open_count: 1, done_count: 2 });
    });

    it('réordonne les tâches d’un module et les modules (#24)', async () => {
      const m = await mem.createModule('Ordre');
      const other = await mem.createModule('Autre ordre');
      const a = await mem.createTask(m.id, 'a', '', '2030-01-01');
      const b = await mem.createTask(m.id, 'b');
      const c = await mem.createTask(m.id, 'c');
      const ids = async () => (await mem.listTasks(m.id)).map((t) => t.id);
      expect(await ids()).toEqual([a.id, b.id, c.id]); // sans ordre manuel : échéance puis création
      const r = await mem.reorderTasks(m.id, [c.id, a.id, b.id]);
      expect(r.map((t) => t.id)).toEqual([c.id, a.id, b.id]);
      expect(r.map((t) => t.position)).toEqual([1, 2, 3]);
      const d = await mem.createTask(m.id, 'd'); // pas encore placée : en tête
      expect(await ids()).toEqual([d.id, c.id, a.id, b.id]);
      const x = await mem.createTask(other.id, 'x');
      await expect(async () => mem.reorderTasks(m.id, [x.id])).rejects.toThrow("n'appartient pas");
      await expect(async () => mem.reorderTasks(m.id, [a.id, a.id])).rejects.toThrow('doublons');
      await expect(async () => mem.reorderTasks(m.id, [])).rejects.toThrow('non vide');

      const before = (await mem.listModules()).map((x) => x.id);
      const wanted = [...before].reverse();
      expect((await mem.reorderModules(wanted)).filter((x) => !x.archived).map((x) => x.id)).toEqual(wanted);
      expect((await mem.listModules()).map((x) => x.id)).toEqual(wanted);
      await expect(async () => mem.reorderModules([99999])).rejects.toThrow('introuvable');
      await mem.reorderModules(before);
    });

    it('enregistre, remplace et valide la checklist (#23)', async () => {
      const m = await mem.createModule('Étapes');
      const t = await mem.createTask(m.id, 'Barrière');
      expect(t.checklist).toEqual([]);
      const u = await mem.updateTask(t.id, { checklist: [{ text: ' Poteaux ', done: true }, 'Grillage'] });
      expect(u.checklist).toEqual([
        { text: 'Poteaux', done: true },
        { text: 'Grillage', done: false },
      ]);
      expect((await mem.getTask(t.id)).checklist).toHaveLength(2);
      expect((await mem.listTasks(m.id))[0].checklist).toHaveLength(2);
      await expect(async () => mem.updateTask(t.id, { checklist: 'pas une liste' })).rejects.toThrow('liste');
      await expect(async () => mem.updateTask(t.id, { checklist: [{ text: '' }] })).rejects.toThrow('obligatoire');
      await expect(async () => mem.updateTask(t.id, { checklist: [{ text: 'x', done: 'oui' }] })).rejects.toThrow('true ou false');
      await expect(async () => mem.updateTask(t.id, { checklist: Array.from({ length: 51 }, (_, i) => `e${i}`) })).rejects.toThrow('50');
      expect((await mem.updateTask(t.id, { checklist: [] })).checklist).toEqual([]);
    });

    it('filtre les tâches par échéance maximale (#26)', async () => {
      const m = await mem.createModule('Échéances');
      const late = await mem.createTask(m.id, 'en retard', '', '2020-01-01');
      const soon = await mem.createTask(m.id, 'bientôt', '', '2030-01-05');
      await mem.createTask(m.id, 'plus tard', '', '2030-06-01');
      await mem.createTask(m.id, 'sans échéance');
      const done = await mem.createTask(m.id, 'déjà faite', '', '2020-01-02');
      await mem.updateTask(done.id, { done: true });
      const ids = async (status: string) => (await mem.listTasks(m.id, status, null, 500, { dueBefore: '2030-01-05' })).map((t) => t.id);
      expect(await ids('open')).toEqual([late.id, soon.id]);
      expect((await ids('all')).sort()).toEqual([late.id, soon.id, done.id].sort());
      await expect(async () => mem.listTasks(m.id, 'open', null, 500, { dueBefore: 'demain' })).rejects.toThrow('AAAA-MM-JJ');
    });

    it('épingle une tâche en tête de son module (#25)', async () => {
      const m = await mem.createModule('Épingles');
      const a = await mem.createTask(m.id, 'urgent un jour', '', '2030-01-01');
      const b = await mem.createTask(m.id, 'sans échéance');
      expect(a.pinned).toBe(false);
      const pinned = await mem.updateTask(b.id, { pinned: true });
      expect(pinned.pinned).toBe(true);
      expect((await mem.listTasks(m.id)).map((t) => t.id)).toEqual([b.id, a.id]);
      await mem.updateTask(b.id, { pinned: false });
      expect((await mem.listTasks(m.id)).map((t) => t.id)).toEqual([a.id, b.id]);
      await expect(async () => mem.updateTask(b.id, { pinned: 'peut-être' as unknown as boolean })).rejects.toThrow('true ou false');
    });

    it('les tâches épinglées restent en tête, l’ordre manuel s’applique ensuite (#24 + #25)', async () => {
      const m = await mem.createModule('Épingle et ordre');
      const a = await mem.createTask(m.id, 'a');
      const b = await mem.createTask(m.id, 'b');
      const c = await mem.createTask(m.id, 'c');
      await mem.updateTask(c.id, { pinned: true });
      await mem.reorderTasks(m.id, [b.id, a.id, c.id]);
      expect((await mem.listTasks(m.id)).map((t) => t.id)).toEqual([c.id, b.id, a.id]);
    });

    it('refuse un renommage en doublon et une position non entière (#22)', async () => {
      const a = await mem.createModule('Doublon A');
      await mem.createModule('Doublon B');
      await expect(async () => mem.updateModule(a.id, { name: 'doublon b' })).rejects.toThrow('existe déjà');
      expect((await mem.updateModule(a.id, { name: 'Doublon A' })).name).toBe('Doublon A'); // son propre nom : accepté
      await expect(async () => mem.updateModule(a.id, { position: 1.5 })).rejects.toThrow('entier');
      expect((await mem.updateModule(a.id, { position: 7 })).position).toBe(7);
    });

    it('deleting a module deletes its tasks', async () => {
      const m = await mem.createModule('Éphémère');
      const t = await mem.createTask(m.id, 'à disparaître');
      await mem.deleteModule(m.id);
      await expect(async () => mem.getTask(t.id)).rejects.toThrow('introuvable');
    });
  });
});

describe('migration SQLite', () => {
  /** Base au schéma d'origine (avant les colonnes ajoutées par Db.migrate()). */
  function oldDb(name: string): string {
    const path = join(dir, name);
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE modules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT '📁', color TEXT NOT NULL DEFAULT '#0f766e', position INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
        title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', due_date TEXT, done INTEGER NOT NULL DEFAULT 0, done_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO modules (name, created_at) VALUES ('Vieux', '2026-01-01T00:00:00+00:00');
      INSERT INTO tasks (module_id, title, created_at, updated_at) VALUES (1, 'ancienne tâche', '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00');`);
    old.close();
    return path;
  }

  it('ajoute la colonne pinned à une base créée avant l’épinglage', () => {
    const db = new Db(oldDb('ancienne.db'));
    expect(db.getTask(1)).toMatchObject({ title: 'ancienne tâche', pinned: false });
    expect(db.updateTask(1, { pinned: true }).pinned).toBe(true);
    db.close();
  });

  it('ajoute la colonne position à une base créée avant le glisser-déposer', () => {
    const db = new Db(oldDb('avant-position.db'));
    expect(db.getTask(1).position).toBe(0);
    expect(db.reorderTasks(1, [1])[0].position).toBe(1);
    db.close();
  });

  it('ajoute la colonne checklist à une base créée avant les checklists', () => {
    const db = new Db(oldDb('avant-checklist.db'));
    expect(db.getTask(1).checklist).toEqual([]);
    expect(db.updateTask(1, { checklist: ['a'] }).checklist).toEqual([{ text: 'a', done: false }]);
    db.close();
  });
});

describe('choix du stockage et import SQLite → MongoDB', () => {
  it('refuse de démarrer sans MONGO_URL si REQUIRE_MONGO=true (#35)', async () => {
    const cfg = config({ REQUIRE_MONGO: 'true' });
    expect(cfg.requireMongo).toBe(true);
    await expect(openStore(cfg)).rejects.toThrow('REQUIRE_MONGO');
    expect(config().requireMongo).toBe(false);
  });

  it('utilise SQLite sans MONGO_URL', async () => {
    const store = await openStore(config());
    expect(store.kind).toBe('sqlite');
    await store.close();
  });

  it('importe la base SQLite dans un Mongo vide, ids et compteurs conservés, une seule fois', async () => {
    const cfg = config();
    const sqlite = new Db(cfg.dbPath);
    const elec = sqlite.createModule('Électronique', '', 'memory');
    sqlite.createModule('Archivé');
    sqlite.updateModule(sqlite.findModule('Archivé').id, { archived: true });
    const t1 = sqlite.createTask(elec.id, 'Mesurer les câbles', 'salle de bain', '2026-12-24');
    const t2 = sqlite.createTask(elec.id, 'Choisir les presse-étoupe');
    sqlite.updateTask(t1.id, { checklist: [{ text: 'mètre ruban', done: true }] });
    sqlite.updateTask(t2.id, { done: true });
    sqlite.close();

    const m = await mongo;
    const dbName = m.newDbName();
    const opts = { ...cfg, mongoUrl: m.url, mongoDb: dbName, importSqlite: true };
    const store = await openStore(opts);
    expect(store.kind).toBe('mongo');
    expect(await store.getTask(t1.id)).toMatchObject({ title: 'Mesurer les câbles', notes: 'salle de bain', due_date: '2026-12-24', module_name: 'Électronique' });
    expect((await store.getTask(t2.id)).done).toBe(true);
    expect((await store.getTask(t1.id)).checklist).toEqual([{ text: 'mètre ruban', done: true }]);
    expect((await store.listModules(true)).map((x) => [x.name, x.archived])).toEqual([
      ['Électronique', false],
      ['Archivé', true],
    ]);
    const t3 = await store.createTask(elec.id, 'nouvelle');
    expect(t3.id).toBe(t2.id + 1);
    await store.close();

    // Second démarrage : Mongo n'est plus vide, rien n'est réimporté.
    const again = await openStore(opts);
    expect(await again.listTasks(null, 'all')).toHaveLength(3);
    await again.close();
  }, 60_000);
});
