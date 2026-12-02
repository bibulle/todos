import { defineConfig } from '@playwright/test';

// Lance le vrai serveur (API + appli Angular buildée) sur une base jetable.
// Prérequis : `npm run build` (frontend et backend) puis `npx playwright install chromium`.
// Par défaut sur SQLite ; avec E2E_MONGO_URL (ex. mongodb://localhost:27017), sur une base Mongo jetable.
const PORT = 8123;
const RUN = Date.now();
const mongo = process.env.E2E_MONGO_URL
  ? { MONGO_URL: process.env.E2E_MONGO_URL, MONGO_DB: `todos_e2e_${RUN}`, MONGO_IMPORT_SQLITE: 'false' }
  : {};

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    ...(process.env.PLAYWRIGHT_CHROME ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROME } } : {}),
  },
  webServer: {
    command: 'node --disable-warning=ExperimentalWarning ../backend/dist/server.js',
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      DB_PATH: `/tmp/todos-e2e-${RUN}.db`,
      ...mongo,
      APP_PASSWORD: 'pw',
      MCP_TOKEN: 'tok',
      SECRET_KEY: 'e2e',
      COOKIE_SECURE: 'false',
      // rappels Web Push (#30) : clés factices, seul l'affichage du bouton est testé
      VAPID_PUBLIC_KEY: 'BE2E-cle-publique-factice',
      VAPID_PRIVATE_KEY: 'e2e-cle-privee-factice',
      REMINDER_HOUR: '9',
      STATIC_DIR: 'dist/frontend/browser',
    },
  },
});
