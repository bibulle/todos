import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openStore } from './mongo.js';

const cfg = loadConfig();
let store;
try {
  store = await openStore(cfg);
} catch (e) {
  console.error(`Démarrage impossible : ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
const { app, db, reminders } = createApp(cfg, store);
reminders.start();
const where = db.kind === 'mongo' ? `MongoDB ${cfg.mongoUrl.replace(/\/\/[^@/]*@/, '//***@')}` : `SQLite ${cfg.dbPath}`;

const server = app.listen(cfg.port, '0.0.0.0', () => {
  console.log(`todos ${cfg.version} à l'écoute sur :${cfg.port} (base : ${where})`);
  console.log(reminders.enabled ? `Rappels Web Push : chaque jour à ${cfg.reminderHour} h` : 'Rappels Web Push désactivés (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY absentes)');
});

function shutdown(signal: string) {
  console.log(`${signal} reçu, arrêt…`);
  reminders.stop();
  server.close(() => {
    void Promise.resolve(db.close()).finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
