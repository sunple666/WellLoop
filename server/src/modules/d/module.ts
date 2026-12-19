import type { AgentModel } from './agent/service.ts';
import { AgentService } from './agent/service.ts';
import { PlanChangeService } from './changes.ts';
import { ContentLibrary } from './content.ts';
import type { EvidenceInvalidator } from './hooks.ts';
import {
  AccountabilityService,
  InMemoryAccountabilityStore,
  type AccountabilityStore,
} from './events.ts';
import { InMemoryPlanStore, type PlanStore } from './plans/store.ts';
import { PlanService } from './plans/service.ts';
import { SEED_ACTIONS, SEED_HEALTH_CONTENT, SEED_TOPICS } from './seed.ts';
import type { StatsProvider } from './stats.ts';
import { systemClock, type Clock } from './time.ts';

export interface DModuleOptions {
  stats: StatsProvider;
  clock?: Clock;
  model?: AgentModel | null;
  deadlineMs?: number;
  planStore?: PlanStore;
  accountabilityStore?: AccountabilityStore;
  content?: ContentLibrary;
  onEvidenceInvalidated?: EvidenceInvalidator;
}

export interface DModule {
  content: ContentLibrary;
  plans: PlanService;
  agent: AgentService;
  changes: PlanChangeService;
  events: AccountabilityService;
  planStore: PlanStore;
  accountabilityStore: AccountabilityStore;
}

export function createSeededContent(clock: Clock = systemClock): ContentLibrary {
  const content = new ContentLibrary(clock);
  content.seedTopics(SEED_TOPICS);
  content.seedActions(SEED_ACTIONS);
  content.seedHealthContent(SEED_HEALTH_CONTENT);
  return content;
}

/** Wires D-owned services; router and C-provided auth/context are separate. */
export function createDModule(options: DModuleOptions): DModule {
  const clock = options.clock ?? systemClock;
  const content = options.content ?? createSeededContent(clock);
  const planStore = options.planStore ?? new InMemoryPlanStore();
  const accountabilityStore =
    options.accountabilityStore ?? new InMemoryAccountabilityStore();
  const plans = new PlanService(planStore, content, clock, {
    onEvidenceInvalidated: options.onEvidenceInvalidated,
  });
  const agent = new AgentService(plans, content, options.stats, {
    model: options.model ?? null,
    deadlineMs: options.deadlineMs,
  });
  const changes = new PlanChangeService(
    plans,
    planStore,
    content,
    clock,
    options.onEvidenceInvalidated,
  );
  const events = new AccountabilityService(accountabilityStore, clock);
  return { content, plans, agent, changes, events, planStore, accountabilityStore };
}
