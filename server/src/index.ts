import { createApp } from './app.ts';
import { openDatabase } from './db/database.ts';
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const db = openDatabase();
const server = createApp(db).listen(port, '0.0.0.0', () => console.log(`WellLoop server listening on port ${port}`));
server.on('error', () => { db.close(); console.error('Server could not start'); process.exitCode = 1; });
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    server.close(() => { db.close(); });
  });
}
