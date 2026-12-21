// Compiled C03 HTTP/restart verification with explicit test-only D projections.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../dist/app.js';
import { openDatabase, serverDirectory } from '../dist/db/database.js';
import { readSettingsContext } from '../dist/modules/settings/service.js';

const now = () => Date.parse('2026-12-07T12:00:00.000Z');
if (process.argv[2] === '--worker') {
  const db = openDatabase(process.argv[3]);
  const action = { actionId: 'compiled-test-action', actionVersion: 1, title: 'Test action', durationMinutes: 10,
    source: { title: 'Test source', url: 'https://example.invalid/test' }, reviewedAt: '2026-12-01T00:00:00.000Z' };
  function snapshot(userId, generation) {
    return { ownerUserId: userId, dataGeneration: generation, retired: false, instance: {
      id: `compiled-${userId}`, planId: 'compiled-test-plan', planVersion: 1, action,
      scheduledAt: '2026-12-07T08:00:00.000Z', dueAt: '2026-12-07T08:10:00.000Z',
    } };
  }
  const plans = {
    getCurrentPlan(connection, userId) {
      const goal = readSettingsContext(connection, userId).goal;
      return goal ? { id: 'compiled-test-plan', version: 1, status: 'active', goalId: goal.id, timezone: 'UTC',
        templates: [0, 1, 2].map(index => ({ ...action, actionId: `compiled-test-${index}`, weekdays: [1], startTime: `${8 + index}:00`.padStart(5, '0'), rationale: 'test' })) } : null;
    },
    listInstances(_connection, userId, range) { return [snapshot(userId, range.dataGeneration)]; },
    getInstance(connection, userId, id) {
      return id === `compiled-${userId}` ? snapshot(userId, readSettingsContext(connection, userId).dataGeneration) : null;
    },
    validateAndPostpone() { throw new Error('Postponement is covered by the persisted adapter tests'); },
  };
  const settings = { hasCurrentPlan: () => false, isApprovedGoalCode: (_connection, code) => code === 'compiled-test-goal' };
  const server = createApp(db, now, settings, plans).listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
  process.on('message', message => {
    if (message === 'stop') server.close(() => { db.close(); process.disconnect(); });
  });
} else {
  const root = resolve(serverDirectory, 'data');
  const directory = mkdtempSync(join(root, '.c03-compiled-'));
  const database = join(directory, 'test.sqlite');
  let child;
  async function start() {
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', database], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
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
    const session = await request(base, '/auth/register', 'POST', { email: 'compiled-c03@example.test', password: 'Local-test-password-9!' });
    const token = session.sessionToken;
    await request(base, '/goal', 'PUT', { goalCode: 'compiled-test-goal', baseRevision: 0 }, token);
    await request(base, '/preferences', 'PUT', { baseRevision: 0, timezone: 'UTC', reminderLimit: 0, quietHours: null,
      availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '23:59' }] }, token);
    const today = await request(base, '/today', 'GET', undefined, token);
    const input = { operationId: randomUUID(), instanceId: today.instances[0].id, baseRevision: 0, dataGeneration: 0,
      status: 'completed', reasonCode: null, postponedTo: null, recordedAt: new Date(now()).toISOString() };
    const expected = await request(base, '/records/sync', 'POST', input, token);
    await stop();
    base = await start();
    assert.deepEqual(await request(base, `/operations/${input.operationId}`, 'GET', undefined, token), expected);
    assert.deepEqual(await request(base, '/records/sync', 'POST', input, token), expected);
    assert.deepEqual((await request(base, '/today', 'GET', undefined, token)).instances, [expected.instance]);
    const stats = await request(base, '/stats/week', 'GET', undefined, token);
    assert.equal(stats.completedCount, 1);
    assert.equal(stats.validRecordCount, 1);
    assert.equal(stats.evidenceRevision, 1);
    console.log('C03 compiled HTTP sync/restart/replay/today/week: passed (test D adapters)');
  } finally {
    try { await stop(); } finally {
      if (child && child.exitCode === null) {
        const exited = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
        child.kill(); await exited;
      }
      assert.equal(resolve(dirname(directory)), root);
      assert.ok(basename(directory).startsWith('.c03-compiled-'));
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
