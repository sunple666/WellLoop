// Run after build:server. All dependencies below are explicit test doubles.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../dist/app.js';
import { openDatabase, serverDirectory } from '../dist/db/database.js';

if (process.argv[2] === '--worker') {
  const db = openDatabase(process.argv[3]);
  const dependencies = {
    hasCurrentPlan: () => false,
    isApprovedGoalCode: (_db, code) => code === 'test-compiled-goal',
  };
  const server = createApp(db, Date.now, dependencies).listen(0, '127.0.0.1', () => {
    process.send({ port: server.address().port });
  });
  process.on('message', message => {
    if (message === 'stop') server.close(() => { db.close(); process.disconnect(); });
  });
} else {
  const dataDirectory = resolve(serverDirectory, 'data');
  const directory = mkdtempSync(join(dataDirectory, '.c02-compiled-'));
  const database = join(directory, 'test.sqlite');
  let child;
  async function start() {
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', database], {
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    const [message] = await once(child, 'message', { signal: AbortSignal.timeout(15000) });
    return `http://127.0.0.1:${message.port}`;
  }
  async function stop() {
    if (!child || child.exitCode !== null) return;
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
    child.send('stop');
    assert.equal((await exited)[0], 0);
    child = undefined;
  }
  async function request(base, path, method = 'GET', body, token) {
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(10000), headers: {
      'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(response.status, path === '/auth/register' ? 201 : 200);
    return (await response.json()).data;
  }
  try {
    let base = await start();
    const session = await request(base, '/auth/register', 'POST', {
      email: 'compiled-c02@example.test', password: 'Local-test-password-9!',
    });
    assert.deepEqual(await request(base, '/goal', 'GET', undefined, session.sessionToken), { goal: null });
    const goal = await request(base, '/goal', 'PUT', { goalCode: 'test-compiled-goal', baseRevision: 0 }, session.sessionToken);
    const preferences = await request(base, '/preferences', 'PUT', {
      baseRevision: 0, timezone: 'Asia/Shanghai', reminderLimit: 0, quietHours: null,
      availableSlots: [{ weekdays: [1, 2, 3, 4, 5], start: '18:00', end: '20:00' }],
    }, session.sessionToken);
    await stop();
    base = await start();
    assert.deepEqual(await request(base, '/goal', 'GET', undefined, session.sessionToken), goal);
    assert.deepEqual(await request(base, '/preferences', 'GET', undefined, session.sessionToken), preferences);
    console.log('C02 compiled HTTP save/process restart/read: passed (test D adapters)');
  } finally {
    try { await stop(); } finally {
      if (child && child.exitCode === null) {
        const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
        child.kill();
        await exited;
      }
      assert.equal(resolve(dirname(directory)), dataDirectory);
      assert.ok(basename(directory).startsWith('.c02-compiled-'));
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
