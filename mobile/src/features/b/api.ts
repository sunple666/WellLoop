import { buildReview, comparable, checkedEvents, eventReceipt } from './review';
import type {
  PlanDecisionInput, PlanDecisionResponse, AdjustmentOptionsResponse,
  CleanupProof, CleanupStatus, CleanupScope, PersonalData,
  EventResolveInput, EventFeedbackInput,
  PlanCommitRequest,
  ReviewInsights, DecisionReason, ReasonDetail,
  Topic,
  Draft,
  Goal,
  HealthContent,
  Instance,
  Plan,
  Preferences,
  PutGoalRequest,
  PutPreferencesRequest,
  WeekStats,
} from '@wellloop/contracts/types';
import type {
  AdjustmentOptionView,
  AutonomyView,
  BarrierConfirmPayload,
  ChangeView,
  DataSummary,
  EventView,
  HealthCatalogView,
  ReviewView,
} from './viewmodels';
import {
  DEMO_SOURCE_TITLE,
  DEMO_SOURCE_URL,
  demoAdjustments,
  demoAutonomy,
  demoChange,
  demoContentItems,
  demoDataSummary,
  demoDraft,
  demoEmptyStats,
  demoEvents,
  demoGoal,
  demoHealthCatalog,
  demoLowSampleReview,
  demoPlan,
  demoPreferences,
  demoReview,
  demoStats,
  demoTodayInstances,
  demoTopicItems,
} from './fixtures';
import { randomUUID } from 'expo-crypto';
import { ApiError, apiRequest as publicRequest } from '../../lib/api';
import { registerAccountCleanup, request as apiRequest } from '../../lib/use-session';

export { ApiError };
export function isDemoMode() {
  return __DEV__ && process.env.EXPO_PUBLIC_DEMO === '1';
}

const pendingRequestIds = new Map<string, string>();
function freshDemo() {
  return {
    goal: demoGoal, preferences: demoPreferences, autonomy: demoAutonomy,
    change: demoChange as ChangeView | null, events: demoEvents, review: demoReview,
    confirmations: new Map<string, Plan>(),
  };
}
let demo = freshDemo();
registerAccountCleanup(async () => {
  pendingRequestIds.clear();
  demo = freshDemo();
});

export function getOrCreateRequestId(scope: string): string {
  const existing = pendingRequestIds.get(scope);
  if (existing) return existing;
  const id = randomUUID();
  pendingRequestIds.set(scope, id);
  return id;
}

export function clearRequestId(scope: string): void {
  pendingRequestIds.delete(scope);
}

function delay<T>(value: T, ms = 120): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

// ---------------------------------------------------------------------------
// M1：字段已锁定
// ---------------------------------------------------------------------------

export async function fetchTopics(): Promise<Topic[]> {
  if (isDemoMode()) return delay(demoTopicItems);
  const data = await apiRequest<{ items: Topic[] }>('/content/topics');
  return data.items;
}

export async function fetchContentItems(topic?: string): Promise<HealthContent[]> {
  if (isDemoMode()) {
    return delay(topic ? demoContentItems.filter((item) => item.topicCode === topic) : demoContentItems);
  }
  const query = topic ? `?topic=${encodeURIComponent(topic)}` : '';
  const data = await apiRequest<{ items: HealthContent[] }>(`/content/items${query}`);
  return data.items;
}

export async function fetchHealthCatalog(): Promise<HealthCatalogView> {
  // 聚合调用，保持与真实接口的一一对应。
  const [topics, items] = await Promise.all([fetchTopics(), fetchContentItems()]);
  if (isDemoMode()) return { ...demoHealthCatalog, topics, items };
  return { topics, items };
}

export async function fetchGoal(): Promise<Goal | null> {
  if (isDemoMode()) return delay(demo.goal);
  const data = await apiRequest<{ goal: Goal | null }>('/goal');
  return data.goal;
}

export async function saveGoal(body: PutGoalRequest): Promise<Goal> {
  if (isDemoMode()) return delay(demo.goal = { ...demo.goal, goalCode: body.goalCode, revision: demo.goal.revision + 1 });
  const data = await apiRequest<{ goal: Goal }>('/goal', { method: 'PUT', body });
  return data.goal;
}

export async function fetchPreferences(): Promise<Preferences | null> {
  if (isDemoMode()) return delay(demo.preferences);
  const data = await apiRequest<{ preferences: Preferences | null }>('/preferences');
  return data.preferences;
}

export async function savePreferences(body: PutPreferencesRequest): Promise<Preferences> {
  if (isDemoMode()) return delay(demo.preferences = { ...demo.preferences, ...body, revision: demo.preferences.revision + 1 });
  const data = await apiRequest<{ preferences: Preferences }>('/preferences', { method: 'PUT', body });
  return data.preferences;
}

export async function generateInitialPlan(): Promise<Draft> {
  if (isDemoMode()) return delay(demoDraft);
  const data = await apiRequest<{ draft: Draft }>('/agent/initial-plan', { method: 'POST', body: {} });
  return data.draft;
}

export async function fetchDraft(id: string): Promise<Draft> {
  if (isDemoMode()) return delay(demoDraft);
  const data = await apiRequest<{ draft: Draft }>(`/drafts/${encodeURIComponent(id)}`);
  return data.draft;
}

export async function confirmPlan(body: PlanCommitRequest): Promise<Plan> {
  if (isDemoMode()) {
    const plan = demo.confirmations.get(body.requestId) ?? { ...demoPlan, version: demoPlan.version + 1 };
    demo.confirmations.set(body.requestId, plan);
    return delay(plan);
  }
  const data = await apiRequest<{ requestId: string; plan: Plan }>('/plans/confirm', { method: 'POST', body });
  return data.plan;
}

/** 结果未知：GET /requests/:requestId；404 仅表示未找到，不代表旧请求已停止。 */
export async function fetchPlanRequest(requestId: string): Promise<Plan | null> {
  if (isDemoMode()) return delay(demo.confirmations.get(requestId) ?? null);
  try {
    const data = await apiRequest<{ requestId: string; plan: Plan }>(
      `/requests/${encodeURIComponent(requestId)}`,
    );
    return data.plan;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'REQUEST_NOT_FOUND') return null;
    throw error;
  }
}

export async function fetchCurrentPlan(): Promise<Plan | null> {
  if (isDemoMode()) return delay(demoPlan);
  const data = await apiRequest<{ plan: Plan | null }>('/plans/current');
  return data.plan;
}

export async function fetchToday(date?: string): Promise<Instance[]> {
  if (isDemoMode()) return delay(demoTodayInstances);
  const query = date ? `?date=${encodeURIComponent(date)}` : '';
  const data = await apiRequest<{ instances: Instance[] }>(`/today${query}`);
  return data.instances;
}

export async function fetchWeekStats(weekStart?: string): Promise<WeekStats> {
  if (isDemoMode()) return delay(weekStart === demoStats.weekStart ? demoStats : demoEmptyStats);
  return apiRequest<WeekStats>(weekStart ? `/stats/week?weekStart=${encodeURIComponent(weekStart)}` : '/stats/week');
}

// ---------------------------------------------------------------------------
// M2/M3：路径已锁定、字段待 D/C 补齐（临时契约，界面标注待联调）
// ---------------------------------------------------------------------------

export async function fetchAutonomy(): Promise<AutonomyView> {
  if (isDemoMode()) return delay(demo.autonomy);
  return apiRequest<AutonomyView>('/autonomy');
}

/** 单项开关只能收窄权限：关闭项不允许被开启回退。 */
export async function saveAutonomy(
  body: Omit<AutonomyView, 'revision'> & { baseRevision: number },
): Promise<AutonomyView> {
  if (isDemoMode()) return delay(demo.autonomy = { ...demo.autonomy, ...body, revision: demo.autonomy.revision + 1 });
  return apiRequest<AutonomyView>('/autonomy', { method: 'PUT', body });
}

export async function fetchReview(weekStart?: string): Promise<ReviewView> {
  if (isDemoMode()) {
    return delay(!weekStart || weekStart === demoReview.stats.weekStart ? demo.review : demoLowSampleReview);
  }
  const stats = await fetchWeekStats(weekStart);
  return buildReview(stats, () => apiRequest<ReviewView>('/agent/weekly-review', {
    method: 'POST', body: { weekStart: stats.weekStart },
  }));
}

export async function confirmBarriers(payload: BarrierConfirmPayload): Promise<ReviewView> {
  if (isDemoMode()) return delay(demo.review = { ...demo.review, confirmedSummary: payload.note ?? '已确认（演示）' });
  return apiRequest<ReviewView>('/barriers/confirm', { method: 'POST', body: payload });
}

export async function fetchAdjustments(): Promise<AdjustmentOptionView[]> {
  if (isDemoMode()) return delay(demoAdjustments);
  const result = await apiRequest<AdjustmentOptionsResponse>('/agent/adjustments', { method: 'POST', body: {} });
  return comparable(result.options);
}

/** 修改方案后需重新预览校验；提交使用 requestId 幂等。 */
export function previewAdjustment(optionId: string, revised: Plan['templates']) {
  return apiRequest<AdjustmentOptionView>('/plans/adjustment-preview', { method: 'POST', body: {optionId, revised} });
}

export async function submitDecision(body: PlanDecisionInput): Promise<PlanDecisionResponse> {
  if (isDemoMode()) return delay({ plan: demoPlan, requestId: body.requestId });
  const result = await apiRequest<PlanDecisionResponse>('/plans/decisions', { method: 'POST', body });
  if (result?.requestId !== body.requestId || !result.plan?.id) throw new Error('回执不匹配，请重试查询。');
  return result;
}

export async function setPlanPaused(paused: boolean): Promise<Plan> {
  if (isDemoMode()) return delay({ ...demoPlan, status: paused ? 'paused' : 'active' });
  return apiRequest<{ plan: Plan }>(paused ? '/plans/pause' : '/plans/resume', {
    method: 'POST',
    body: {},
  }).then((data) => data.plan);
}

export async function fetchEvents(): Promise<EventView[]> {
  if (isDemoMode()) return delay(demo.events);
  return apiRequest<{ events: EventView[] }>('/events').then((data) => checkedEvents(data.events));
}

/** 稍后：不改计划、不算正式决定、不重置计数。A/B 上报实际展示后才记已提示。 */
function demoEvent(id: string, status: 'deferred' | 'resolved') {
  const original = demo.events.find(item => item.id === id);
  if (!original) throw new Error('待办不存在');
  const updated = { ...original, status, prompted: true };
  demo.events = demo.events.map(item => item.id === id ? updated : item);
  return delay(updated);
}

export async function deferEvent(id: string): Promise<EventView> {
  if (isDemoMode()) return demoEvent(id, 'deferred');
  return apiRequest<{ event: EventView }>(`/events/${encodeURIComponent(id)}/defer`, {
    method: 'POST',
    body: {},
  }).then((data) => eventReceipt(data.event, id, 'deferred'));
}

export async function resolveEvent(
  id: string,
  body: EventResolveInput,
): Promise<EventView> {
  if (isDemoMode()) return demoEvent(id, 'resolved');
  return apiRequest<{ event: EventView }>(`/events/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body,
  }).then((data) => eventReceipt(data.event, id, 'resolved'));
}

export async function reportEventFeedback(
  id: string,
  body: EventFeedbackInput,
): Promise<void> {
  if (isDemoMode()) return delay(undefined);
  await apiRequest(`/events/${encodeURIComponent(id)}/feedback`, { method: 'POST', body });
}

export async function fetchCurrentChange(): Promise<ChangeView | null> {
  if (isDemoMode()) return delay(demo.change);
  const data = await apiRequest<{ change: ChangeView | null }>('/changes/current');
  return data.change;
}

/** 撤销须联网执行；失败保留真实当前状态并可重试。 */
export async function undoChange(id: string, requestId: string): Promise<Plan> {
  if (isDemoMode()) {
    demo.change = null;
    return delay(demoPlan);
  }
  return apiRequest<{ plan: Plan }>(`/changes/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
    body: { requestId },
  }).then((data) => data.plan);
}

export async function fetchDataSummary(): Promise<DataSummary> {
  if (isDemoMode()) {
    const p = demo.preferences;
    return delay({ ...demoDataSummary, goalCode: demo.goal.goalCode, preferences: {
      timezone: p.timezone, availableSlotsCount: p.availableSlots.length,
      reminderLimit: p.reminderLimit, quietHours: !!p.quietHours,
    } });
  }
  const data = await apiRequest<PersonalData>('/data');
  const prefs = data.preferences;
  return {
    dataGeneration: data.dataGeneration, goalCode: data.goal?.goalCode ?? null,
    recordCount: data.recordCount, planVersion: data.plan?.version ?? null,
    preferences: prefs && { timezone: prefs.timezone, availableSlotsCount: prefs.availableSlots.length,
      reminderLimit: prefs.reminderLimit, quietHours: !!prefs.quietHours },
  };
}

export function reauthenticate(password: string, scope: CleanupScope, dataGeneration: number) {
  return apiRequest<CleanupProof>('/auth/reauth', { method: 'POST', body: { password, scope, dataGeneration } });
}

export function submitCleanup(proof: CleanupProof) {
  const { requestId, cleanupToken, dataGeneration, scope } = proof;
  const deleting = scope === 'account';
  return apiRequest<CleanupStatus>(deleting ? '/account' : '/data/clear', {
    method: deleting ? 'DELETE' : 'POST', body: { requestId, cleanupToken, dataGeneration, scope, confirm: true },
  });
}

export function cleanupStatus(proof: CleanupProof) {
  return publicRequest<CleanupStatus>(`/data/clear/${encodeURIComponent(proof.requestId)}`, {}, proof.cleanupToken, 'Cleanup');
}

/** 演示数据标识文案，供界面统一显示。 */
export const demoLabels = {
  banner: '演示数据 · 非真实提交',
  source: DEMO_SOURCE_TITLE,
  url: DEMO_SOURCE_URL,
};

export function fetchInsights(){
  return apiRequest<ReviewInsights>('/review/insights');
}
export function editFeedback(id:string,body: ReasonDetail & {action:'remove'|'correct';reasonCode?:DecisionReason|null}){
  return apiRequest<ReviewInsights>(`/review/feedback/${encodeURIComponent(id)}`,{method:'POST',body});
}
