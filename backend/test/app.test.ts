// Portage des tests pytest de la version Python (tests/test_app.py), plus quelques cas en complément.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Db } from '../src/db.js';

const dir = mkdtempSync(join(tmpdir(), 'todos-'));
const staticDir = join(dir, 'public');
mkdirSync(staticDir);
writeFileSync(join(staticDir, 'index.html'), '<!doctype html><html><head><title>Tâches</title></head><body></body></html>');
writeFileSync(join(staticDir, 'manifest.webmanifest'), '{}');

const cfg = loadConfig({
  DB_PATH: join(dir, 'test.db'),
  APP_PASSWORD: 'pw',
  MCP_TOKEN: 'tok',
  SECRET_KEY: 'secret',
  COOKIE_SECURE: 'false',
  STATIC_DIR: staticDir,
  APP_VERSION: 'test',
});
const { app, db } = createApp(cfg);
const agent = request.agent(app);

const MCP_HEADERS = {
  Authorization: 'Bearer tok',
  Accept: 'application/json, text/event-stream',
  'MCP-Protocol-Version': '2025-06-18',
};

function rpc(method: string, params: object = {}, headers: Record<string, string> = MCP_HEADERS) {
  return request(app).post('/mcp').set(headers).send({ jsonrpc: '2.0', id: 1, method, params });
}

async function call(tool: string, args: object = {}) {
  const r = await rpc('tools/call', { name: tool, arguments: args });
  expect(r.status, r.text).toBe(200);
  return r.body.result;
}

afterAll(() => db.close());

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

  it('finds modules by name ignoring case, accents and brackets', () => {
    const m = mem.createModule('Home Assistant');
    expect(mem.findModule('[home assistant]').id).toBe(m.id);
    expect(mem.findModule(String(m.id)).name).toBe('Home Assistant');
  });

  it('accepts Material icon names as module icon', () => {
    const m = mem.updateModule(mem.findModule('home assistant').id, { icon: 'electrical_services' });
    expect(m.icon).toBe('electrical_services');
    expect(() => mem.updateModule(m.id, { icon: 'x'.repeat(41) })).toThrow('40');
  });

  it('rejects impossible dates', () => {
    const m = mem.findModule('home assistant');
    expect(() => mem.createTask(m.id, 'x', '', '2026-02-30')).toThrow('AAAA-MM-JJ');
  });
});
