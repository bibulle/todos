import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Config {
  appPassword: string;
  mcpToken: string;
  /** Jeton d'API (Home Assistant, scripts) : `Authorization: Bearer <API_TOKEN>` sur /api/*. Vide = désactivé */
  apiToken: string;
  secretKey: string;
  cookieSecure: boolean;
  dbPath: string;
  /** MongoDB (prioritaire sur SQLite si défini), ex. mongodb://user:mdp@mongo:27017/todos?authSource=admin */
  mongoUrl: string;
  /** Nom de la base Mongo (défaut : celui de l'URL, sinon « todos ») */
  mongoDb: string;
  /** Au premier démarrage sur un Mongo vide, importer la base SQLite DB_PATH si elle existe */
  importSqlite: boolean;
  /** Refuser de démarrer sans MONGO_URL (prod : ne jamais repartir sur une base SQLite vide) */
  requireMongo: boolean;
  journalMode: string;
  staticDir: string | null;
  version: string;
  port: number;
  /** Web Push (rappels, #30) : clés VAPID (`npx web-push generate-vapid-keys`) ; sans elles, rappels désactivés */
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  /** Heure locale (0-23) de l'envoi quotidien des rappels */
  reminderHour: number;
  /** Échecs de connexion tolérés par IP dans la fenêtre avant blocage */
  loginMaxFailures: number;
  /** Échecs tolérés toutes IP confondues dans la fenêtre avant blocage global */
  loginGlobalMaxFailures: number;
  /** Fenêtre de comptage et durée de blocage, en minutes */
  loginWindowMinutes: number;
}

function readVersion(): string {
  for (const p of ['../VERSION', '../../VERSION', 'VERSION']) {
    try {
      return readFileSync(new URL(p, import.meta.url), 'utf8').trim();
    } catch {
      /* suivant */
    }
  }
  return 'dev';
}

/** Lit la configuration depuis les variables d'environnement (au moment de l'appel). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  let secretKey = env.SECRET_KEY ?? '';
  if (!secretKey) {
    secretKey = randomBytes(32).toString('hex');
    console.warn('SECRET_KEY absent : clé temporaire générée, les sessions seront perdues au redémarrage.');
  }
  if (!env.APP_PASSWORD) console.warn("APP_PASSWORD absent : la connexion à l'interface web est impossible.");
  if (!env.MCP_TOKEN) console.warn("MCP_TOKEN absent : l'endpoint MCP refusera toutes les requêtes.");
  return {
    appPassword: env.APP_PASSWORD ?? '',
    mcpToken: env.MCP_TOKEN ?? '',
    apiToken: env.API_TOKEN ?? '',
    secretKey,
    cookieSecure: (env.COOKIE_SECURE ?? 'true').toLowerCase() !== 'false',
    dbPath: env.DB_PATH ?? '/data/todos.db',
    mongoUrl: env.MONGO_URL ?? '',
    mongoDb: env.MONGO_DB ?? '',
    importSqlite: (env.MONGO_IMPORT_SQLITE ?? 'true').toLowerCase() !== 'false',
    requireMongo: (env.REQUIRE_MONGO ?? 'false').toLowerCase() === 'true',
    journalMode: env.SQLITE_JOURNAL_MODE ?? 'DELETE',
    staticDir: env.STATIC_DIR ?? null,
    version: env.APP_VERSION ?? readVersion(),
    port: Number(env.PORT ?? 8000),
    vapidPublicKey: env.VAPID_PUBLIC_KEY ?? '',
    vapidPrivateKey: env.VAPID_PRIVATE_KEY ?? '',
    vapidSubject: env.VAPID_SUBJECT ?? 'mailto:todos@localhost',
    reminderHour: Math.min(23, Math.max(0, Number(env.REMINDER_HOUR ?? 8) || 0)),
    loginMaxFailures: Number(env.LOGIN_MAX_FAILURES ?? 5),
    loginGlobalMaxFailures: Number(env.LOGIN_GLOBAL_MAX_FAILURES ?? 30),
    loginWindowMinutes: Number(env.LOGIN_WINDOW_MINUTES ?? 15),
  };
}
