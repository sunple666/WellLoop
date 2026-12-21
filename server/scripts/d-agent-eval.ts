import { randomUUID } from 'node:crypto';
import type { CommitContext } from '@wellloop/contracts/types';
import { createDeepSeekModelFromEnv } from '../src/modules/d/agent/deepseek.ts';
import { createDModule } from '../src/modules/d/module.ts';
import type { WeekStats } from '../src/modules/d/stats.ts';

const modelName = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat';
const usage = { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 };
const model = createDeepSeekModelFromEnv(process.env, fetch, (item) => {
  usage.calls += 1;
  usage.promptTokens += item.promptTokens;
  usage.completionTokens += item.completionTokens;
  usage.totalTokens += item.totalTokens;
});
const runsRaw = Number(process.env.AGENT_EVAL_RUNS ?? 1);
const runs = Number.isInteger(runsRaw) && runsRaw >= 1 && runsRaw <= 20 ? runsRaw : 1;

const stats: WeekStats = {
  weekStart: '2026-12-07',
  timezone: 'Asia/Shanghai',
  dueCount: 7,
  completedCount: 4,
  completionRate: 4 / 7,
  validRecordCount: 5,
  reasonCounts: [
    { reasonCode: 'time_conflict', count: 3 },
    { reasonCode: 'too_tired', count: 1 },
  ],
  evidenceRevision: 1,
};
const now = () => new Date('2026-12-08T08:00:00.000Z');
const module = createDModule({
  stats: { getWeekStats: () => stats },
  clock: now,
  model,
  deadlineMs: 10_000,
});
const context: CommitContext = {
  goal: { id: 'goal_eval', goalCode: 'reduce_sedentary', status: 'active', revision: 1 },
  preferences: {
    revision: 1,
    timezone: 'Asia/Shanghai',
    availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '18:00', end: '20:00' }],
    reminderLimit: 3,
    quietHours: null,
  },
  evidenceRevision: 1,
  dataGeneration: 0,
  autonomy: {
    level: 'balanced',
    allowTimeShift: true,
    allowReminderConflictFix: true,
    allowEquivalentSubstitution: false,
  },
};

async function timed<T>(task: string, work: () => Promise<T> | T) {
  const started = Date.now();
  try {
    const result = await work();
    return { task, ms: Date.now() - started, ok: true, result };
  } catch (error) {
    return {
      task,
      ms: Date.now() - started,
      ok: false,
      error: error instanceof Error ? error.message : 'failed',
    };
  }
}

const results: Array<Record<string, unknown>> = [];
for (let run = 1; run <= runs; run += 1) {
  const userId = `eval-user-${run}`;
  const initial = await timed('initial_plan', async () => {
    const draft = await module.agent.generateInitialPlan(userId, context);
    const committed = module.plans.commitPlan(
      userId,
      { draftId: draft.id, requestId: randomUUID(), dataGeneration: 0 },
      context,
    );
    return {
      source: draft.source,
      templates: draft.templates.length,
      planVersion: committed.plan.version,
    };
  });
  results.push({ run, ...initial });

  const barriers = await timed('barriers', async () => {
    const analysis = await module.agent.analyzeBarriers(userId, context, [
      { reasonCode: 'time_conflict', count: 3, confirmed: true },
    ]);
    return {
      source: analysis.source,
      sampleCount: analysis.sampleCount,
      hypotheses: analysis.hypotheses.length,
      questions: analysis.questions.length,
    };
  });
  results.push({ run, ...barriers });

  const weekly = await timed('weekly_review', async () => {
    const review = await module.agent.weeklyReview(userId, context);
    return { source: review.source, evidenceLines: review.evidence.length };
  });
  results.push({ run, ...weekly });

  const adjustments = await timed('adjustments', async () => {
    const options = await module.agent.suggestAdjustments(userId, context);
    return { options: options.length, risks: options.map((option) => option.risk) };
  });
  results.push({ run, ...adjustments });
}

const perTask = ['initial_plan', 'barriers', 'weekly_review', 'adjustments'].map((task) => {
  const rows = results.filter((item) => item.task === task);
  const ms = rows.map((item) => Number(item.ms)).sort((a, b) => a - b);
  const avg = ms.length ? Math.round(ms.reduce((sum, value) => sum + value, 0) / ms.length) : 0;
  return {
    task,
    runs: rows.length,
    ok: rows.every((item) => item.ok === true),
    avgMs: avg,
    maxMs: ms.length ? ms[ms.length - 1] : 0,
    latencyMs: ms,
    sources: [...new Set(rows.map((item) => (item.result as { source?: string } | undefined)?.source ?? 'n/a'))],
  };
});

console.log(
  JSON.stringify(
    {
      provider: model ? 'deepseek' : 'rule_fallback',
      model: model ? modelName : null,
      node: process.version,
      runs,
      usage,
      summary: perTask,
      results,
    },
    null,
    2,
  ),
);
if (results.some((item) => item.ok !== true)) process.exitCode = 1;
