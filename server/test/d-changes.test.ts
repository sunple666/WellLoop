import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError } from '../src/modules/d/errors.ts';
import { createDModule } from '../src/modules/d/module.ts';
import {
  context,
  mutableClock,
  shiftStartTimes,
  stats,
  statsProvider,
} from './d-helpers.ts';

function codeOf(error: unknown): string | null {
  return error instanceof DomainError ? error.code : null;
}

async function setup(clock: ReturnType<typeof mutableClock>, allowTimeShift = false) {
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const ctx = context({
    autonomy: {
      level: allowTimeShift ? 'balanced' : 'conservative',
      allowTimeShift,
      allowReminderConflictFix: allowTimeShift,
      allowEquivalentSubstitution: false,
    },
  });
  const draft = await module.agent.generateInitialPlan('u1', ctx);
  const { plan } = module.plans.commitPlan(
    'u1',
    { draftId: draft.id, requestId: 'commit-1', dataGeneration: 0 },
    ctx,
  );
  return { module, ctx, plan };
}

test('manual changes open a single 24h undo window and can be undone', async () => {
  const clock = mutableClock();
  const { module, ctx, plan } = await setup(clock);
  const after = shiftStartTimes(plan.templates, 15);
  const applied = module.changes.applyCurrentPlanChange('u1', plan.id, after, ctx, 'manual');
  assert.equal(applied.plan.version, 2);
  assert.equal(applied.undoWindow.status, 'open');
  assert.equal(applied.change.risk, 'low');
  assert.equal(applied.change.planVersion, 2);
  assert.equal(
    Date.parse(applied.undoWindow.deadline) - clock.now().getTime(),
    24 * 60 * 60 * 1000,
  );
  assert.throws(
    () => module.changes.applyCurrentPlanChange('u1', plan.id, plan.templates, ctx, 'manual'),
    (error: unknown) => codeOf(error) === 'UNDO_WINDOW_OPEN',
  );

  const undone = module.changes.undo('u1', applied.change.changeId, 'undo-1', ctx);
  assert.equal(undone.plan.version, 3);
  assert.deepEqual(undone.plan.templates, plan.templates);
  const repeat = module.changes.undo('u1', applied.change.changeId, 'undo-1', ctx);
  assert.deepEqual(repeat, undone);
  assert.throws(
    () => module.changes.undo('u1', applied.change.changeId, 'undo-2', ctx),
    (error: unknown) => codeOf(error) === 'UNDO_EXPIRED',
  );
});

test('automatic changes require the corresponding autonomy switch', async () => {
  const clock = mutableClock();
  const conservative = await setup(clock);
  assert.throws(
    () =>
      conservative.module.changes.applyCurrentPlanChange(
        'u1',
        conservative.plan.id,
        shiftStartTimes(conservative.plan.templates, 15),
        conservative.ctx,
        'auto',
      ),
    (error: unknown) => codeOf(error) === 'PLAN_CHANGE_REQUIRED',
  );

  const activeClock = mutableClock();
  const active = await setup(activeClock, true);
  const applied = active.module.changes.applyCurrentPlanChange(
    'u1',
    active.plan.id,
    shiftStartTimes(active.plan.templates, 15),
    active.ctx,
    'auto',
  );
  assert.equal(applied.plan.version, 2);
  assert.equal(applied.change.risk, 'low');
});

test('undo refuses an expired window and retired content', async () => {
  const clock = mutableClock();
  const { module, ctx, plan } = await setup(clock);
  const applied = module.changes.applyCurrentPlanChange(
    'u1',
    plan.id,
    shiftStartTimes(plan.templates, 15),
    ctx,
    'manual',
  );
  clock.advance(24 * 60 * 60 * 1000 + 1000);
  assert.throws(
    () => module.changes.undo('u1', applied.change.changeId, 'undo-late', ctx),
    (error: unknown) => codeOf(error) === 'UNDO_EXPIRED',
  );

  const secondClock = mutableClock();
  const second = await setup(secondClock);
  const secondApplied = second.module.changes.applyCurrentPlanChange(
    'u1',
    second.plan.id,
    shiftStartTimes(second.plan.templates, 15),
    second.ctx,
    'manual',
  );
  second.module.content.disableAction(second.plan.templates[0].actionId);
  assert.throws(
    () =>
      second.module.changes.undo('u1', secondApplied.change.changeId, 'undo-retired', second.ctx),
    (error: unknown) => codeOf(error) === 'CONTENT_NOT_APPROVED',
  );
});

test('change requests are idempotent by requestId', async () => {
  const clock = mutableClock();
  const { module, ctx, plan } = await setup(clock);
  const after = shiftStartTimes(plan.templates, 15);
  const first = module.changes.applyCurrentPlanChange(
    'u1',
    plan.id,
    after,
    ctx,
    'manual',
    'change-req-1',
  );
  const repeat = module.changes.applyCurrentPlanChange(
    'u1',
    plan.id,
    after,
    ctx,
    'manual',
    'change-req-1',
  );
  assert.deepEqual(repeat, first);
  assert.equal(module.plans.getCurrentPlan('u1')?.version, 2);
  assert.throws(
    () =>
      module.changes.applyCurrentPlanChange(
        'u1',
        plan.id,
        shiftStartTimes(plan.templates, 20),
        ctx,
        'manual',
        'change-req-1',
      ),
    (error: unknown) => codeOf(error) === 'IDEMPOTENCY_CONFLICT',
  );
});

test('plan writes notify C inside the same transaction boundary', async () => {
  const clock = mutableClock();
  const events: string[] = [];
  const module = createDModule({
    stats: statsProvider(stats()),
    clock: clock.clock,
    onEvidenceInvalidated: (event) => events.push(`${event.reason}:v${event.planVersion}`),
  });
  const ctx = context();
  const draft = await module.agent.generateInitialPlan('u1', ctx);
  const { plan } = module.plans.commitPlan(
    'u1',
    { draftId: draft.id, requestId: 'commit-1', dataGeneration: 0 },
    ctx,
  );
  module.plans.setPaused('u1', plan.id, true);
  module.plans.setPaused('u1', plan.id, false);
  const applied = module.changes.applyCurrentPlanChange(
    'u1',
    plan.id,
    shiftStartTimes(plan.templates, 15),
    ctx,
    'manual',
  );
  module.changes.undo('u1', applied.change.changeId, 'undo-1', ctx);
  assert.deepEqual(events, [
    'plan_committed:v1',
    'plan_paused:v2',
    'plan_resumed:v3',
    'manual_change:v4',
    'change_undone:v5',
  ]);
});

test('change history keeps before/after values and an audit trail', async () => {
  const clock = mutableClock();
  const { module, ctx, plan } = await setup(clock);
  const applied = module.changes.applyCurrentPlanChange(
    'u1',
    plan.id,
    shiftStartTimes(plan.templates, 15),
    ctx,
    'manual',
  );
  assert.deepEqual(applied.change.before, plan.templates);
  assert.deepEqual(applied.change.after, shiftStartTimes(plan.templates, 15));
  const audits = module.plans.listAudits('u1');
  assert.ok(audits.some((audit) => audit.action === 'plan.change.manual'));
  assert.ok(audits.some((audit) => audit.action === 'plan.committed'));
});
