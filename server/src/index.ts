import { createBackend } from './app.ts';
import { openDatabase } from './db/database.ts';
import { createDIntegration } from './modules/d/sqlite/integration.ts';
import {
  createRecordEventDispatcher,
  startRecordEventWorker,
} from './modules/records/outbox.ts';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const db = openDatabase();
const d = createDIntegration(db, { now: Date.now });
const { app, cleanup } = createBackend(db, Date.now, {
  guardPath: process.env.CLEANUP_GUARD_PATH,
  webOrigin: process.env.WELLLOOP_WEB_ORIGIN,
  settingsDependencies: d.settingsDependencies,
  planDependencies: d.planDependencies,
  feedbackDependencies: d.feedbackDependencies,
  cleanupDependencies: d.cleanupDependencies,
  dRouter: d.router,
});
const dispatcher = createRecordEventDispatcher(db, d.recordConsumer, Date.now);
const stopWorker = startRecordEventWorker(dispatcher, 1000);
const stopCleanup = cleanup.start();
const server = app.listen(port, process.env.HOST ?? '0.0.0.0', () => console.log(`WellLoop server listening on port ${port}`));
server.on('error', () => {
  stopWorker();
  stopCleanup();
  db.close();
  console.error('Server could not start');
  process.exitCode = 1;
});
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    stopWorker();
    stopCleanup();
    server.close(() => { db.close(); });
  });
}
