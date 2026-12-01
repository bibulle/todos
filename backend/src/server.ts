import { createApp } from './app.js';
import { loadConfig } from './config.js';

const cfg = loadConfig();
const { app, db } = createApp(cfg);

const server = app.listen(cfg.port, '0.0.0.0', () => {
  console.log(`todos ${cfg.version} à l'écoute sur :${cfg.port} (base : ${cfg.dbPath})`);
});

function shutdown(signal: string) {
  console.log(`${signal} reçu, arrêt…`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
