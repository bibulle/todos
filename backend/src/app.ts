// Application Express : API REST + PWA Angular (statique) + endpoint MCP (/mcp).
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Auth, COOKIE_NAME, SESSION_MAX_AGE } from './auth.js';
import type { Config } from './config.js';
import { Db, MAX_ATTACHMENT_BYTES, NotFoundError, type Store, ValidationError } from './db.js';
import { buildMcpServer } from './mcp.js';
import { LoginLimiter } from './ratelimit.js';
import { type PushSender, Reminders } from './reminders.js';
import { computeStats } from './stats.js';

type Handler = (req: Request, res: Response) => unknown;

/** Convertit les erreurs métier en codes HTTP. */
function api(handler: Handler) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const out = await handler(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) {
      if (e instanceof NotFoundError) res.status(404).json({ error: e.message });
      else if (e instanceof ValidationError) res.status(400).json({ error: e.message });
      else next(e);
    }
  };
}

function body(req: Request): Record<string, unknown> {
  const b = req.body;
  if (b === undefined || b === null || typeof b !== 'object' || Array.isArray(b)) {
    throw new ValidationError('Un objet JSON est attendu');
  }
  return b as Record<string, unknown>;
}

function id(req: Request): number {
  const v = Number(req.params.id);
  if (!Number.isInteger(v)) throw new NotFoundError('Identifiant invalide');
  return v;
}

function pick(src: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => k in src).map((k) => [k, src[k]]));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AppContext {
  app: express.Express;
  db: Store;
  reminders: Reminders;
}

/** `db` : stockage déjà ouvert (voir openStore) ; à défaut, SQLite sur DB_PATH. */
export function createApp(
  cfg: Config,
  db: Store = new Db(cfg.dbPath, cfg.journalMode),
  pushSender?: PushSender,
): AppContext {
  const reminders = new Reminders(db, cfg, pushSender);
  const auth = new Auth(cfg);
  const loginLimiter = new LoginLimiter({
    maxFailures: cfg.loginMaxFailures,
    globalMaxFailures: cfg.loginGlobalMaxFailures,
    windowMs: cfg.loginWindowMinutes * 60_000,
    lockMs: cfg.loginWindowMinutes * 60_000,
  });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.get('/healthz', async (_req, res) => {
    try {
      await db.ping();
      res.type('text/plain').send('ok');
    } catch (e) {
      console.error('healthz :', e);
      res.status(503).type('text/plain').send('base indisponible');
    }
  });

  // ───────────────────────── MCP ─────────────────────────
  // Sans état : un serveur + un transport par requête. L'auth est faite par mcpGuard.
  const mcpHandler = async (req: Request, res: Response) => {
    const server = buildMcpServer(db, cfg.version);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
  const mcpJson = express.json({ limit: '1mb' });
  app.post(['/mcp', '/mcp/'], auth.mcpGuard, mcpJson, mcpHandler);
  app.all(['/mcp', '/mcp/'], auth.mcpGuard, (_req, res) => {
    res.status(405).set('Allow', 'POST').json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    });
  });

  // ───────────────────────── API ─────────────────────────
  const r = express.Router();
  r.use(express.json({ limit: '1mb' }));
  r.use(cookieParser());

  r.post('/login', async (req, res) => {
    const ip = req.ip ?? 'inconnue';
    const wait = loginLimiter.retryAfter(ip);
    if (wait > 0) {
      res.status(429).set('Retry-After', String(wait)).json({
        error: `Trop de tentatives, réessayez dans ${Math.ceil(wait / 60)} min`,
      });
      return;
    }
    const pw = typeof req.body?.password === 'string' ? req.body.password : String(req.body?.password ?? '');
    if (!auth.checkPassword(pw)) {
      loginLimiter.recordFailure(ip); // compté avant toute attente : les requêtes parallèles sont comptées aussi
      await sleep(cfg.appPassword ? 1000 : 0); // freine le brute-force
      res.status(401).json({ error: 'Mot de passe incorrect' });
      return;
    }
    loginLimiter.recordSuccess(ip);
    res.cookie(COOKIE_NAME, auth.makeSession(), {
      maxAge: SESSION_MAX_AGE * 1000,
      httpOnly: true,
      secure: cfg.cookieSecure,
      sameSite: 'lax',
      path: '/',
    });
    res.json({ ok: true });
  });

  r.post('/logout', (_req, res) => {
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  });

  r.use(auth.sessionGuard);

  r.get('/me', api(() => ({ ok: true, version: cfg.version })));

  r.get(
    '/modules',
    api((req) => db.listModules(['1', 'true'].includes(String(req.query.archived)))),
  );
  r.post(
    '/modules',
    api(async (req, res) => {
      const d = body(req);
      const m = await db.createModule(d.name ?? '', d.description ?? '', d.icon ?? '📁', d.color ?? '#0f766e');
      res.status(201);
      return m;
    }),
  );
  // Avant '/modules/:id' : « reorder » n'est pas un id.
  r.post(
    '/modules/reorder',
    api((req) => db.reorderModules(body(req).ids as number[])),
  );
  r.patch(
    '/modules/:id',
    api((req) => db.updateModule(id(req), pick(body(req), ['name', 'description', 'icon', 'color', 'archived', 'position']))),
  );
  r.delete(
    '/modules/:id',
    api((req) => db.deleteModule(id(req))),
  );

  r.get(
    '/tasks',
    api((req) => {
      const q = req.query;
      const moduleId = q.module_id ? Number(q.module_id) : null;
      if (moduleId !== null && !Number.isInteger(moduleId)) throw new ValidationError('module_id invalide');
      return db.listTasks(moduleId, String(q.status ?? 'open'), q.q ? String(q.q) : null, Number(q.limit ?? 500), {
        dueBefore: q.due_before ? String(q.due_before) : null,
      });
    }),
  );
  r.post(
    '/tasks',
    api(async (req, res) => {
      const d = body(req);
      // module_id, ou à défaut `module` = nom du module (pratique depuis Home Assistant)
      const moduleId = d.module_id != null ? Number(d.module_id) || 0 : d.module != null ? (await db.findModule(String(d.module))).id : 0;
      const t = await db.createTask(moduleId, d.title ?? '', d.notes ?? '', d.due_date ?? null);
      res.status(201);
      return t;
    }),
  );
  // ── Rappels Web Push (#30) ──
  r.get(
    '/push/config',
    api(() => ({ enabled: reminders.enabled, publicKey: reminders.enabled ? cfg.vapidPublicKey : null, hour: cfg.reminderHour })),
  );
  r.post(
    '/push/subscribe',
    api(async (req, res) => {
      if (!reminders.enabled) throw new ValidationError('Rappels désactivés : clés VAPID absentes côté serveur.');
      const b = body(req);
      await db.savePushSubscription(b.subscription ?? b);
      res.status(201);
      return { ok: true };
    }),
  );
  r.post(
    '/push/unsubscribe',
    api(async (req) => {
      await db.deletePushSubscription(String(body(req).endpoint ?? ''));
      return { ok: true };
    }),
  );
  r.post(
    '/push/test',
    api(async () => {
      if (!reminders.enabled) throw new ValidationError('Rappels désactivés : clés VAPID absentes côté serveur.');
      const sent = await reminders.sendAll({
        title: 'Tâches : rappels activés',
        body: `Tu recevras chaque jour vers ${cfg.reminderHour} h les tâches en retard, du jour et du lendemain.`,
        url: '/',
        tag: 'todos-test',
      });
      return { ok: true, sent };
    }),
  );
  // Synthèse pour Home Assistant (capteurs REST) et autres tableaux de bord (#29).
  r.get(
    '/stats',
    api(async () => computeStats(await db.listModules(), await db.listTasks(null, 'open', null, 2000))),
  );
  r.post(
    '/tasks/reorder',
    api((req) => {
      const d = body(req);
      return db.reorderTasks(Number(d.module_id) || 0, d.ids as number[]);
    }),
  );
  r.patch(
    '/tasks/:id',
    api((req) => db.updateTask(id(req), pick(body(req), ['title', 'notes', 'due_date', 'module_id', 'done', 'pinned', 'checklist']))),
  );
  r.delete(
    '/tasks/:id',
    api((req) => db.deleteTask(id(req))),
  );

  // ── Pièces jointes (#27) : corps brut, type dans Content-Type, nom dans ?name= ──
  r.get(
    '/tasks/:id/attachments',
    api((req) => db.listAttachments(id(req))),
  );
  r.post(
    '/tasks/:id/attachments',
    express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES }),
    api(async (req, res) => {
      const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const a = await db.addAttachment(id(req), req.query.name, req.headers['content-type'], data);
      res.status(201);
      return a;
    }),
  );
  r.get(
    '/attachments/:id',
    api(async (req, res) => {
      const a = await db.getAttachment(id(req));
      res.setHeader('Content-Type', a.mime);
      res.setHeader('Content-Length', String(a.data.length));
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.end(a.data);
    }),
  );
  r.delete(
    '/attachments/:id',
    api((req) => db.deleteAttachment(id(req))),
  );

  // Pièce jointe trop lourde → 413
  r.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if ((err as { type?: string })?.type === 'entity.too.large') {
      res.status(413).json({ error: `Pièce jointe trop lourde (${MAX_ATTACHMENT_BYTES / 1024 / 1024} Mo max).` });
      return;
    }
    next(err);
  });

  // JSON invalide → 400
  r.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError || (err as { type?: string })?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'JSON invalide' });
      return;
    }
    next(err);
  });
  r.use((_req, res) => {
    res.status(404).json({ error: 'Introuvable' });
  });
  app.use('/api', r);

  // ───────────────────────── PWA Angular ─────────────────────────
  const staticDir = resolveStaticDir(cfg.staticDir);
  if (staticDir) {
    app.use(
      express.static(staticDir, {
        index: false,
        setHeaders: (res, path) => {
          // index.html et le service worker doivent toujours être revalidés
          if (/(index\.html|ngsw-worker\.js|ngsw\.json|manifest\.webmanifest)$/.test(path)) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    // Toutes les autres routes GET renvoient l'appli (routage côté client).
    app.get(/^(?!\/api\/|\/mcp).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(staticDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Erreur interne' });
  });

  return { app, db, reminders };
}

/** Dossier du build Angular : STATIC_DIR, sinon frontend/dist/frontend/browser, sinon ./public. */
function resolveStaticDir(configured: string | null): string | null {
  const here = new URL('.', import.meta.url).pathname;
  const candidates = configured
    ? [configured]
    : [join(here, '../public'), join(here, '../../frontend/dist/frontend/browser')];
  for (const c of candidates) {
    const p = resolve(c);
    if (existsSync(join(p, 'index.html'))) return p;
  }
  if (configured) console.warn(`STATIC_DIR=${configured} ne contient pas index.html : interface non servie.`);
  return null;
}
