import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AccountabilityService,
  InMemoryAccountabilityStore,
} from '../src/modules/d/events.ts';
import { mutableClock } from './d-helpers.ts';

function signal(clock: ReturnType<typeof mutableClock>, operationId: string, status: 'completed' | 'skipped' | 'postponed') {
  return {
    userId: 'u1',
    goalId: 'goal_1',
    operationId,
    status,
    at: clock.now(),
  };
}

test('three consecutive skips create one deduplicated event and completion resets the streak', () => {
  const clock = mutableClock();
  const service = new AccountabilityService(new InMemoryAccountabilityStore(), clock.clock);
  service.registerGoal('u1', 'goal_1', clock.now());

  assert.equal(service.onRecord(signal(clock, 'op-1', 'skipped')), null);
  assert.equal(service.onRecord(signal(clock, 'op-2', 'skipped')), null);
  const event = service.onRecord(signal(clock, 'op-3', 'skipped'));
  assert.ok(event);
  assert.deepEqual(event.triggers, ['skip_threshold']);
  assert.equal(service.onRecord(signal(clock, 'op-3', 'skipped')), null);
  assert.equal(service.listEvents('u1').length, 1);

  service.feedback('u1', event.id, 'shown');
  service.resolve('u1', event.id, 'adjust', 'shift time');
  assert.equal(service.onRecord(signal(clock, 'op-4', 'completed')), null);
  assert.equal(service.onRecord(signal(clock, 'op-5', 'skipped')), null);
  assert.equal(service.listEvents('u1').length, 1);
});

test('two formal rejects create an event and accept/modify reset the sequence', () => {
  const clock = mutableClock();
  const service = new AccountabilityService(new InMemoryAccountabilityStore(), clock.clock);
  service.registerGoal('u1', 'goal_1', clock.now());
  const reject = (id: string, confirmed = true) => ({
    userId: 'u1',
    goalId: 'goal_1',
    operationId: id,
    decision: 'reject' as const,
    confirmed,
    at: clock.now(),
  });
  assert.equal(service.onDecision(reject('d-1')), null);
  const event = service.onDecision(reject('d-2'));
  assert.ok(event);
  assert.deepEqual(event.triggers, ['reject_threshold']);
  const same = service.onDecision(reject('d-3'));
  assert.equal(same?.id, event.id);
  assert.deepEqual(same?.triggers, ['reject_threshold']);

  service.resolve('u1', event.id, 'keep', 'user chose to keep');
  assert.equal(
    service.onDecision({
      userId: 'u1',
      goalId: 'goal_1',
      operationId: 'd-4',
      decision: 'accept',
      confirmed: true,
      at: clock.now(),
    }),
    null,
  );
  assert.equal(service.onDecision(reject('d-5')), null);
  assert.equal(service.listEvents('u1').length, 1);
});

test('no-record trigger waits seven active days and pause time is excluded', () => {
  const clock = mutableClock('2026-12-01T00:00:00.000Z');
  const service = new AccountabilityService(new InMemoryAccountabilityStore(), clock.clock);
  service.registerGoal('u1', 'goal_1', clock.now());
  clock.advance(6 * 24 * 60 * 60 * 1000);
  assert.equal(service.check('u1', 'goal_1'), null);
  clock.advance(24 * 60 * 60 * 1000 + 60_000);
  const event = service.check('u1', 'goal_1');
  assert.ok(event);
  assert.deepEqual(event.triggers, ['no_record_7d']);

  clock.set('2026-12-01T00:00:00.000Z');
  const paused = new AccountabilityService(new InMemoryAccountabilityStore(), clock.clock);
  paused.registerGoal('u2', 'goal_1', clock.now());
  paused.onPause('u2', 'goal_1', true, clock.now());
  clock.advance(10 * 24 * 60 * 60 * 1000);
  assert.equal(paused.check('u2', 'goal_1'), null);
  paused.onPause('u2', 'goal_1', false, clock.now());
  assert.equal(paused.check('u2', 'goal_1'), null);
  clock.advance(7 * 24 * 60 * 60 * 1000 + 60_000);
  assert.ok(paused.check('u2', 'goal_1'));
});

test('multiple thresholds merge and proactive prompting happens at most once', () => {
  const clock = mutableClock();
  const service = new AccountabilityService(new InMemoryAccountabilityStore(), clock.clock);
  service.registerGoal('u1', 'goal_1', clock.now());
  for (let index = 0; index < 3; index += 1) {
    service.onRecord(signal(clock, `op-${index}`, 'skipped'));
  }
  const event = service.listEvents('u1')[0];
  service.onDecision({
    userId: 'u1',
    goalId: 'goal_1',
    operationId: 'reject-1',
    decision: 'reject',
    confirmed: true,
    at: clock.now(),
  });
  service.onDecision({
    userId: 'u1',
    goalId: 'goal_1',
    operationId: 'reject-2',
    decision: 'reject',
    confirmed: true,
    at: clock.now(),
  });
  assert.deepEqual(service.listEvents('u1')[0].triggers, ['skip_threshold', 'reject_threshold']);
  assert.equal(service.listEvents('u1')[0].id, event.id);
  assert.equal(service.duePrompt('u1')?.id, event.id);
  service.feedback('u1', event.id, 'shown');
  assert.equal(service.duePrompt('u1'), null);
  assert.equal(service.listEvents('u1')[0].promptedAt !== null, true);

  service.feedback('u1', event.id, 'deferred');
  assert.equal(service.listEvents('u1')[0].status, 'deferred');
  assert.equal(service.duePrompt('u1'), null);
  service.feedback('u1', event.id, 'dismissed');
  assert.equal(service.listEvents('u1')[0].status, 'deferred');
});
