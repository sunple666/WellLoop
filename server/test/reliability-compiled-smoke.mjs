// Explicit test D projections/consumer; never used by the production entry point.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { openDatabase, serverDirectory, withTransaction } from '../dist/db/database.js';
import { createSettingsService } from '../dist/modules/settings/service.js';
import { createRecordService } from '../dist/modules/records/service.js';
import { assertEvidenceCurrent, captureEvidenceStamp, invalidateEvidence } from '../dist/modules/stats/evidence.js';
import { createFeedbackStatsService } from '../dist/modules/stats/feedback.js';

const root = resolve(serverDirectory, 'data');
const directory = mkdtempSync(join(root, '.c04-compiled-'));
const database = join(directory, 'test.sqlite');
const now = () => Date.parse('2026-12-07T12:00:00.000Z');
let db = openDatabase(database);
try {
  db.exec("INSERT INTO users VALUES ('a', 'a@example.test', 'test-only', 0, 0); CREATE TABLE test_d_effects (event_id TEXT);");
  const settings = createSettingsService(db, { hasCurrentPlan: () => false, isApprovedGoalCode: () => true });
  settings.putGoal('a', { goalCode: 'test-compiled-goal', baseRevision: 0 });
  settings.putPreferences('a', { baseRevision: 0, timezone: 'UTC', reminderLimit: 0, quietHours: null,
    availableSlots: [{ weekdays: [1], start: '00:00', end: '23:59' }] });
  const instance = { id: 'test-instance', planId: 'test-plan', planVersion: 1,
    action: { actionId: 'test-action', actionVersion: 1, title: 'Test action', durationMinutes: 10,
      source: { title: 'Test source', url: 'https://example.invalid/test' }, reviewedAt: '2026-12-01T00:00:00.000Z' },
    scheduledAt: '2026-12-07T08:00:00.000Z', dueAt: '2026-12-07T08:10:00.000Z' };
  const plans = { getInstance: () => ({ ownerUserId: 'a', dataGeneration: 0, retired: false, instance }),
    getCurrentPlan() { throw new Error('not used'); }, listInstances() { throw new Error('not used'); }, validateAndPostpone() { throw new Error('not used'); } };
  createRecordService(db, plans, now).sync('a', { operationId: randomUUID(), instanceId: instance.id, baseRevision: 0,
    dataGeneration: 0, status: 'completed', reasonCode: null, postponedTo: null, recordedAt: new Date(now()).toISOString() });
  db.close();
  const moduleUrl = new URL('../dist/modules/records/outbox.js', import.meta.url).href;
  const databaseUrl = new URL('../dist/db/database.js', import.meta.url).href;
  const script = `import {openDatabase} from ${JSON.stringify(databaseUrl)};
    import {createRecordEventDispatcher} from ${JSON.stringify(moduleUrl)};
    const db=openDatabase(process.env.C04_DATABASE);
    createRecordEventDispatcher(db,{consume(tx,event){tx.prepare('INSERT INTO test_d_effects VALUES (?)').run(event.id);
      if(process.env.C04_CRASH==='yes')process.exit(73);}},()=>Number(process.env.C04_NOW)).drain();db.close();`;
  const child = crash => spawnSync(process.execPath, ['--input-type=module', '-e', script], { windowsHide: true,
    env: { ...process.env, C04_DATABASE: database, C04_NOW: String(now()), C04_CRASH: crash ? 'yes' : 'no' }, encoding: 'utf8' });
  assert.equal(child(true).status, 73);
  db = openDatabase(database);
  assert.equal(db.prepare('SELECT count(*) AS n FROM test_d_effects').get().n, 0);
  assert.equal(db.prepare('SELECT state FROM record_outbox').get().state, 'pending'); db.close();
  const recovered = child(false); assert.equal(recovered.status, 0, recovered.stderr); assert.equal(child(false).status, 0);
  db = openDatabase(database);
  assert.equal(db.prepare('SELECT count(*) AS n FROM test_d_effects').get().n, 1);
  const stamp = captureEvidenceStamp(db, 'a');
  withTransaction(db, tx => invalidateEvidence(tx, 'a', { changeId: randomUUID(), dataGeneration: 0, cause: 'barrier_corrected' }));
  assert.throws(() => assertEvidenceCurrent(db, 'a', stamp), { code: 'EVIDENCE_STALE' });
  const feedback = createFeedbackStatsService(db, { readFeedback: () => ({ feedbackRevision: 1, presentations: [{
    id: 'test-presentation', ownerUserId: 'a', dataGeneration: 0, shownAt: '2026-12-07T07:00:00.000Z',
    responses: [{ id: 'test-acceptance', kind: 'accepted', occurredAt: '2026-12-07T07:10:00.000Z', relatedAcceptanceId: null }],
    followUps: [{ acceptanceId: 'test-acceptance', instanceId: instance.id }],
  }] }) }, plans, now).getFeedback('a');
  assert.equal(feedback.shownCount, 1); assert.equal(feedback.followUpDueCount, 1); assert.equal(feedback.followUpCompletedCount, 1);
  console.log('C04 compiled crash/restart/idempotent consumption/evidence/feedback: passed (test D adapters)');
} finally {
  if (db.isOpen) db.close();
  assert.equal(resolve(dirname(directory)), root); assert.ok(basename(directory).startsWith('.c04-compiled-'));
  rmSync(directory, { recursive: true, force: true });
}
