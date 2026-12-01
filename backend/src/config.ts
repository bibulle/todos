import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Config {
  appPassword: string;
  mcpToken: string;
  secretKey: string;
  cookieSecure: boolean;
  dbPath: string;
  journalMode: string;
  staticDir: string | null;
  version: string;
  port: number;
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
    secretKey,
    cookieSecure: (env.COOKIE_SECURE ?? 'true').toLowerCase() !== 'false',
    dbPath: env.DB_PATH ?? '/data/todos.db',
    journalMode: env.SQLITE_JOURNAL_MODE ?? 'DELETE',
    staticDir: env.STATIC_DIR ?? null,
    version: env.APP_VERSION ?? readVersion(),
    port: Number(env.PORT ?? 8000),
  };
}
