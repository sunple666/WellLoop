import { createBackend } from './app.ts';
import { openDatabase } from './db/database.ts';
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const db = openDatabase();
const { app, cleanup } = createBackend(db, Date.now, { guardPath: process.env.CLEANUP_GUARD_PATH });
const stop = cleanup.start();
const server = app.listen(port, process.env.HOST ?? '0.0.0.0', () => console.log(`WellLoop server listening on port ${port}`));
server.on('error', () => { stop(); db.close(); console.error('Server could not start'); process.exitCode = 1; });
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    stop();
    server.close(() => { db.close(); });
  });
}
