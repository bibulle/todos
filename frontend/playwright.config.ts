import { defineConfig } from '@playwright/test';

// Lance le vrai serveur (API + appli Angular buildée) sur une base jetable.
// Prérequis : `npm run build` (frontend et backend) puis `npx playwright install chromium`.
const PORT = 8123;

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
      DB_PATH: `/tmp/todos-e2e-${Date.now()}.db`,
      APP_PASSWORD: 'pw',
      MCP_TOKEN: 'tok',
      SECRET_KEY: 'e2e',
      COOKIE_SECURE: 'false',
      STATIC_DIR: 'dist/frontend/browser',
    },
  },
});
