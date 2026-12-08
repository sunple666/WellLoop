import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError } from '../src/modules/d/errors.ts';
import { createDModule } from '../src/modules/d/module.ts';
import { context, mutableClock, stats, statsProvider } from './d-helpers.ts';

function codeOf(error: unknown): string | null {
  return error instanceof DomainError ? error.code : null;
}

test('initial plan is a rule-labelled draft until an explicit commit', async () => {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const ctx = context();

  const draft = await module.agent.generateInitialPlan('u1', ctx);
  assert.equal(draft.source, 'rule_template');
  assert.ok(draft.templates.length >= 3 && draft.templates.length <= 7);
  assert.equal(module.plans.getCurrentPlan('u1'), null);
  assert.throws(
    () => module.plans.getPlan('u1', 'missing'),
    (error: unknown) => codeOf(error) === 'NOT_FOUND',
  );

  const request = { draftId: draft.id, requestId: 'req-1', dataGeneration: 0 };
  const result = module.plans.commitPlan('u1', request, ctx);
  assert.equal(result.plan.version, 1);
  assert.equal(result.plan.status, 'active');
  assert.deepEqual(module.plans.getCurrentPlan('u1'), result.plan);

  const repeat = module.plans.commitPlan('u1', request, ctx);
  assert.deepEqual(repeat, result);
  assert.equal(module.plans.getCurrentPlan('u1')?.version, 1);

  assert.throws(
    () =>
      module.plans.commitPlan(
        'u1',
        { ...request, dataGeneration: 9 },
        { ...ctx, dataGeneration: 9 },
      ),
    (error: unknown) => codeOf(error) === 'IDEMPOTENCY_CONFLICT',
  );
});

test('expired, stale and version-conflicting drafts are rejected', async () => {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const ctx = context();
  const draft = await module.agent.generateInitialPlan('u1', ctx);
  clock.advance(31 * 60_000);
  assert.equal(module.plans.getDraft('u1', draft.id).status, 'expired');
  assert.throws(
    () =>
      module.plans.commitPlan(
        'u1',
        { draftId: draft.id, requestId: 'req-expired', dataGeneration: 0 },
        ctx,
      ),
    (error: unknown) => codeOf(error) === 'DRAFT_EXPIRED',
  );

  clock.advance(60 * 60_000);
  const fresh = await module.agent.generateInitialPlan('u1', ctx);
  assert.throws(
    () =>
      module.plans.commitPlan(
        'u1',
        { draftId: fresh.id, requestId: 'req-stale', dataGeneration: 0 },
        { ...ctx, goal: { ...ctx.goal, revision: 2 } },
      ),
    (error: unknown) => codeOf(error) === 'DRAFT_STALE',
  );

  const staleBase = module.plans.createDraft('u1', {
    source: 'agent',
    goalId: ctx.goal.id,
    goalRevision: 1,
    preferencesRevision: 1,
    evidenceRevision: 1,
    basePlanVersion: 0,
    dataGeneration: 0,
    templates: fresh.templates,
  });
  module.plans.commitPlan(
    'u1',
    { draftId: fresh.id, requestId: 'req-first', dataGeneration: 0 },
    ctx,
  );
  assert.throws(
    () =>
      module.plans.commitPlan(
        'u1',
        { draftId: staleBase.id, requestId: 'req-old-base', dataGeneration: 0 },
        ctx,
      ),
    (error: unknown) => codeOf(error) === 'DRAFT_STALE',
  );
});

test('instances expand deterministically for seven local days and skip past times', async () => {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const ctx = context();
  const draft = await module.agent.generateInitialPlan('u1', ctx);
  const { plan } = module.plans.commitPlan(
    'u1',
    { draftId: draft.id, requestId: 'req-1', dataGeneration: 0 },
    ctx,
  );

  const first = module.plans.getInstances('u1', plan.id, '2026-12-08', 7);
  const second = module.plans.getInstances('u1', plan.id, '2026-12-08', 7);
  assert.deepEqual(second, first);
  assert.equal(first.length, 28);
  assert.equal(first[0].id.includes('_v1_2026-12-08_'), true);
  assert.equal(new Set(first.map((instance) => instance.id)).size, 28);

  clock.set('2026-12-08T11:00:00.000Z'); // 19:00 local, after most actions
  const later = module.plans.getInstances('u1', plan.id, '2026-12-08', 1);
  assert.ok(later.every((instance) => Date.parse(instance.scheduledAt) >= clock.now().getTime()));

  module.plans.setPaused('u1', plan.id, true);
  assert.deepEqual(module.plans.getInstances('u1', plan.id, '2026-12-08', 7), []);
  module.plans.setPaused('u1', plan.id, false);
  // It is now 19:00 local, so today's four actions are not regenerated as due.
  assert.equal(module.plans.getInstances('u1', plan.id, '2026-12-08', 7).length, 24);
});

test('postpone validation enforces same day, future, slots and non-overlap', async () => {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const ctx = context();
  const draft = await module.agent.generateInitialPlan('u1', ctx);
  const { plan } = module.plans.commitPlan(
    'u1',
    { draftId: draft.id, requestId: 'req-1', dataGeneration: 0 },
    ctx,
  );
  const instance = module.plans.getInstances('u1', plan.id, '2026-12-08', 1)[0];

  const ok = module.plans.validatePostpone(
    'u1',
    instance.id,
    '2026-12-08T11:00:00.000Z',
    ctx,
  );
  assert.equal(ok.instanceId, instance.id);
  assert.equal(ok.dueAt, '2026-12-08T11:02:00.000Z');

  const rejects = [
    '2026-12-09T11:00:00.000Z',
    '2026-12-08T07:00:00.000Z',
    '2026-12-08T13:00:00.000Z',
    '2026-12-08T10:08:00.000Z',
  ];
  for (const target of rejects) {
    assert.throws(
      () => module.plans.validatePostpone('u1', instance.id, target, ctx),
      (error: unknown) => codeOf(error) === 'VALIDATION_ERROR',
    );
  }
  assert.throws(
    () => module.plans.validatePostpone('u2', instance.id, '2026-12-08T11:00:00.000Z', ctx),
    (error: unknown) => codeOf(error) === 'NOT_FOUND',
  );
});
