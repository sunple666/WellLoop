import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentModel } from '../src/modules/d/agent/service.ts';
import { AgentToolbox } from '../src/modules/d/agent/toolbox.ts';
import { DomainError } from '../src/modules/d/errors.ts';
import { createDModule, createSeededContent } from '../src/modules/d/module.ts';
import {
  context,
  mutableClock,
  rawTemplates,
  stats,
  statsProvider,
} from './d-helpers.ts';

const ALLOWED_TOOLS = [
  'getPreferences',
  'searchApprovedActions',
  'getStats',
  'validateDraft',
  'saveDraft',
];

function codeOf(error: unknown): string | null {
  return error instanceof DomainError ? error.code : null;
}

test('model output is normalized from approved content and labelled agent', async () => {
  let captured = '';
  const model: AgentModel = {
    async run(request) {
      captured = JSON.stringify(request.input);
      return {
        templates: rawTemplates().map((template) => ({
          ...template,
          title: 'model-invented title',
          durationMinutes: 99,
        })),
      };
    },
  };
  const module = createDModule({
    stats: statsProvider(stats()),
    clock: mutableClock().clock,
    model,
  });
  const draft = await module.agent.generateInitialPlan('user-secret-id', context());
  assert.equal(draft.source, 'agent');
  assert.equal(draft.templates[0].title, '桌边站立一会儿');
  assert.equal(draft.templates[0].durationMinutes, 2);
  assert.equal(captured.includes('user-secret-id'), false);
  assert.equal(captured.includes('@'), false);
  assert.equal(captured.includes('record'), false);
});

test('model weekday subset is expanded to the full available slot weekdays', async () => {
  const model: AgentModel = {
    async run() {
      return {
        templates: rawTemplates().map((template) => ({
          ...template,
          weekdays: [1, 2, 3, 4, 5],
        })),
      };
    },
  };
  const module = createDModule({
    stats: statsProvider(stats()),
    clock: mutableClock().clock,
    model,
  });
  const draft = await module.agent.generateInitialPlan('u1', context());
  assert.equal(draft.source, 'agent');
  for (const template of draft.templates) {
    assert.deepEqual(template.weekdays, [1, 2, 3, 4, 5, 6, 7]);
  }
});

test('invalid model output retries once and then falls back to rules', async () => {
  let calls = 0;
  const model: AgentModel = {
    async run() {
      calls += 1;
      return { templates: rawTemplates().slice(0, 2) };
    },
  };
  const module = createDModule({
    stats: statsProvider(stats()),
    clock: mutableClock().clock,
    model,
  });
  const draft = await module.agent.generateInitialPlan('u1', context());
  assert.equal(calls, 2);
  assert.equal(draft.source, 'rule_template');
  assert.ok(draft.templates.length >= 3);
});

test('a slow model is cut off by the shared deadline and rule fallback still works', async () => {
  const model: AgentModel = {
    run() {
      return new Promise(() => {
        // Never resolves.
      });
    },
  };
  const module = createDModule({
    stats: statsProvider(stats()),
    clock: mutableClock().clock,
    model,
    deadlineMs: 30,
  });
  const started = Date.now();
  const draft = await module.agent.generateInitialPlan('u1', context());
  assert.equal(draft.source, 'rule_template');
  assert.ok(Date.now() - started < 1000);
});

test('the toolbox exposes exactly five tools and cannot touch active plans', async () => {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const toolbox = new AgentToolbox(
    'u1',
    {
      goalId: 'goal_1',
      goalCode: 'reduce_sedentary',
      goalRevision: 1,
      preferencesRevision: 1,
      evidenceRevision: 1,
      basePlanVersion: 0,
      dataGeneration: 0,
    },
    context().preferences,
    module.content,
    module.plans,
    statsProvider(stats()),
  );
  assert.deepEqual(toolbox.definitions.map((tool) => tool.name), ALLOWED_TOOLS);
  const prefs = (await toolbox.call('getPreferences', {})) as { timezone: string };
  assert.equal(prefs.timezone, 'Asia/Shanghai');
  const search = (await toolbox.call('searchApprovedActions', {})) as {
    items: Array<{ actionId: string }>;
  };
  assert.ok(search.items.length >= 3);
  const validation = (await toolbox.call('validateDraft', { templates: rawTemplates() })) as {
    valid: boolean;
  };
  assert.equal(validation.valid, true);

  const saved = (await toolbox.call('saveDraft', { templates: rawTemplates() })) as {
    draftId: string;
    source: string;
  };
  assert.equal(saved.source, 'agent');
  assert.equal(module.plans.getCurrentPlan('u1'), null);
  await assert.rejects(
    () => toolbox.call('dropTables', {}),
    (error: unknown) => codeOf(error) === 'VALIDATION_ERROR',
  );
});

test('no approved content and insufficient slots fail explicitly instead of inventing actions', async () => {
  const empty = createDModule({
    stats: statsProvider(stats()),
    clock: mutableClock().clock,
    content: createSeededContent(),
  });
  // Remove every approved action by retiring each version.
  for (const action of empty.content.listApprovedActions()) {
    empty.content.disableAction(action.actionId);
  }
  await assert.rejects(
    () => empty.agent.generateInitialPlan('u1', context()),
    (error: unknown) => codeOf(error) === 'NO_APPROVED_ACTIONS',
  );

  const tight = createDModule({ stats: statsProvider(stats()), clock: mutableClock().clock });
  await assert.rejects(
    () =>
      tight.agent.generateInitialPlan(
        'u1',
        context({
          preferences: {
            ...context().preferences,
            availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '18:00', end: '18:05' }],
          },
        }),
      ),
    (error: unknown) => codeOf(error) === 'VALIDATION_ERROR',
  );
});

test('a model cannot inject an unapproved action and falls back to rules', async () => {
  let calls = 0;
  const model: AgentModel = {
    async run() {
      calls += 1;
      return {
        templates: rawTemplates().map((template) => ({
          ...template,
          actionId: 'invented_medical_action',
          actionVersion: 1,
        })),
      };
    },
  };
  const module = createDModule({
    stats: statsProvider(stats()),
    clock: mutableClock().clock,
    model,
  });
  const draft = await module.agent.generateInitialPlan('u1', context());
  assert.equal(calls, 2);
  assert.equal(draft.source, 'rule_template');
  assert.ok(draft.templates.every((template) => template.actionId !== 'invented_medical_action'));
});

test('barriers and reviews refuse conclusions below three valid records', async () => {
  const clock = mutableClock();
  const module = createDModule({
    stats: statsProvider(
      stats({ validRecordCount: 1, dueCount: 2, reasonCounts: [{ reasonCode: 'forgot', count: 1 }] }),
    ),
    clock: clock.clock,
  });
  const analysis = await module.agent.analyzeBarriers('u1', context());
  assert.equal(analysis.source, 'rule_template');
  assert.equal(analysis.sampleCount, 1);
  assert.deepEqual(analysis.hypotheses, []);
  assert.ok(analysis.questions.length <= 2);
  const review = await module.agent.weeklyReview('u1', context());
  assert.equal(review.source, 'rule_template');
  assert.ok(review.narrative.includes('样本较少'));
});

test('barrier hypotheses are capped and weekly review cites aggregate evidence', async () => {
  const module = createDModule({
    stats: statsProvider(
      stats({
        validRecordCount: 6,
        dueCount: 7,
        completedCount: 4,
        completionRate: 4 / 7,
        reasonCounts: [
          { reasonCode: 'time_conflict', count: 3 },
          { reasonCode: 'too_tired', count: 2 },
        ],
      }),
    ),
    clock: mutableClock().clock,
  });
  const analysis = await module.agent.analyzeBarriers('u1', context());
  assert.equal(analysis.hypotheses.length, 2);
  assert.equal(analysis.questions.length, 1);
  const review = await module.agent.weeklyReview('u1', context());
  assert.ok(review.narrative.includes('57%'));
  assert.ok(review.evidence.some((line) => line.includes('到期行动 7 个')));
});

test('adjustment suggestions always offer at least two validated candidates', async () => {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const ctx = context({
    autonomy: {
      level: 'balanced',
      allowTimeShift: true,
      allowReminderConflictFix: true,
      allowEquivalentSubstitution: true,
    },
  });
  const draft = await module.agent.generateInitialPlan('u1', ctx);
  const { plan } = module.plans.commitPlan(
    'u1',
    { draftId: draft.id, requestId: 'req-1', dataGeneration: 0 },
    ctx,
  );
  const options = await module.agent.suggestAdjustments('u1', ctx);
  assert.ok(options.length >= 2);
  for (const option of options) {
    assert.ok(option.templates.length >= 3 && option.templates.length <= 7);
    module.plans.validateTemplates(option.templates, ctx.preferences, ctx.goal.goalCode);
  }
  assert.ok(options.some((option) => option.risk === 'low'));
  assert.equal(module.plans.getPlan('u1', plan.id).version, 1);
});
