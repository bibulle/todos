// Intégration Home Assistant (#29) : jeton d'API, création par nom de module, synthèse /api/stats.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { Db } from '../src/db.js';
import { computeStats, localDay } from '../src/stats.js';

const cfg = loadConfig({
  APP_PASSWORD: 'pw',
  MCP_TOKEN: 'mcp',
  API_TOKEN: 'ha-secret',
  SECRET_KEY: 'secret',
  COOKIE_SECURE: 'false',
  APP_VERSION: 'test',
});
const db = new Db(':memory:');
const { app } = createApp(cfg, db);
const HA = { Authorization: 'Bearer ha-secret' };

describe('jeton d’API', () => {
  it('donne accès à /api sans session, refuse un mauvais jeton et le jeton MCP', async () => {
    expect((await request(app).get('/api/modules').set(HA)).status).toBe(200);
    expect((await request(app).get('/api/modules').set('X-API-Key', 'ha-secret')).status).toBe(200);
    expect((await request(app).get('/api/modules').set('Authorization', 'Bearer mauvais')).status).toBe(401);
    expect((await request(app).get('/api/modules').set('Authorization', 'Bearer mcp')).status).toBe(401);
    expect((await request(app).get('/api/modules')).status).toBe(401);
  });

  it('est désactivé si API_TOKEN est vide', async () => {
    const off = createApp(loadConfig({ APP_PASSWORD: 'pw', MCP_TOKEN: 'mcp', SECRET_KEY: 's' }), new Db(':memory:')).app;
    expect((await request(off).get('/api/modules').set('Authorization', 'Bearer ')).status).toBe(401);
  });
});

describe('création depuis une automatisation', () => {
  it('accepte le nom du module (casse et accents ignorés) à la place de module_id', async () => {
    db.createModule('Piscine');
    const r = await request(app).post('/api/tasks').set(HA).send({ module: 'piscine', title: 'Nettoyer le filtre', due_date: localDay() });
    expect(r.status).toBe(201);
    expect(r.body.module_name).toBe('Piscine');
    const bad = await request(app).post('/api/tasks').set(HA).send({ module: 'Garage', title: 'x' });
    expect(bad.status).toBe(404);
    expect(bad.body.error).toContain('Modules existants');
  });
});

describe('/api/stats', () => {
  it('compte tâches ouvertes, retards et échéances par module', async () => {
    const m = db.createModule('Électronique');
    db.createTask(m.id, 'en retard', '', localDay(-2));
    db.createTask(m.id, 'dans 3 jours', '', localDay(3));
    db.createTask(m.id, 'sans échéance');
    const done = db.createTask(m.id, 'faite', '', localDay(-5));
    db.updateTask(done.id, { done: true });

    const s = (await request(app).get('/api/stats').set(HA)).body;
    expect(s.today).toBe(localDay());
    const elec = s.modules.find((x: { name: string }) => x.name === 'Électronique');
    expect(elec).toMatchObject({ open: 3, late: 1, due_today: 0, due_soon: 2 });
    const piscine = s.modules.find((x: { name: string }) => x.name === 'Piscine');
    expect(piscine).toMatchObject({ open: 1, late: 0, due_today: 1, due_soon: 1 });
    expect(s.totals).toMatchObject({ open: 4, late: 1, due_today: 1, due_soon: 3, modules: 2 });
    expect(s.totals.next_due).toMatchObject({ title: 'en retard', module: 'Électronique' });
  });

  it('ignore les modules archivés', () => {
    const now = new Date(2026, 11, 2, 12);
    const stats = computeStats([], [], now);
    expect(stats.totals).toMatchObject({ open: 0, late: 0, modules: 0, next_due: null });
    expect(stats.today).toBe('2026-12-02');
  });
});
