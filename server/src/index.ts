import { createBackend } from './app.ts';
import { openDatabase } from './db/database.ts';
import { createDeepSeekModelFromEnv } from './modules/d/agent/deepseek.ts';
import { createDIntegration } from './modules/d/sqlite/integration.ts';
import {
  createRecordEventDispatcher,
  startRecordEventWorker,
} from './modules/records/outbox.ts';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const db = openDatabase();
const model = createDeepSeekModelFromEnv();
const d = createDIntegration(db, { now: Date.now, model });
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
const rawInterval = Number(process.env.ACCOUNTABILITY_INTERVAL_MS ?? 60000);
const accountabilityInterval =
  Number.isFinite(rawInterval) && rawInterval >= 1000 ? rawInterval : 60000;
const runAccountabilityCheck = () => {
  try {
    d.m2.checkAccountability(Date.now());
  } catch {
    console.error('Accountability check failed');
  }
};
runAccountabilityCheck();
const accountabilityTimer = setInterval(runAccountabilityCheck, accountabilityInterval);
accountabilityTimer.unref();
const stopAccountability = () => clearInterval(accountabilityTimer);
const server = app.listen(port, process.env.HOST ?? '0.0.0.0', () => console.log(`WellLoop server listening on port ${port}`));
server.on('error', () => {
  stopAccountability();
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
    stopAccountability();
    stopWorker();
    stopCleanup();
    server.close(() => { db.close(); });
  });
}
