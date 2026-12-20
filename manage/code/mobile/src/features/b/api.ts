/**
 * B 的 API 调用层。
 *
 * 说明：
 * - 真实接口字段与路径以 docs/api-contract.md 为准；M1 路径/字段已锁定，M2/M3 仅锁定路径，
 *   请求体在对应负责人补齐契约前按“临时契约”处理，界面标注为待联调。
 * - 演示模式由 EXPO_PUBLIC_DEMO=1 显式开启；默认关闭。演示模式只返回 fixtures 中的占位数据，
 *   界面必须显示“演示数据 · 非真实提交”标识，不能把演示成功写作验收通过。
 * - 本文件不自建登录态：令牌由 A 通过 configureSession 注入；401 触发 A 的清理回调。
 */
import type {
  ApiResponse,
  ConfirmPlanRequest,
  ContentTopic,
  Draft,
  Goal,
  HealthContent,
  Instance,
  Plan,
  Preferences,
  UpdateGoalRequest,
  UpdatePreferencesRequest,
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
import { createClientId, getSessionToken, notifyUnauthorized } from './session';

/** 演示开关：显式 opt-in，默认关闭。 */
export function isDemoMode(): boolean {
  return process.env.EXPO_PUBLIC_DEMO === '1';
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function baseUrl(): string {
  const url = process.env.EXPO_PUBLIC_API_URL;
  if (!url) {
    throw new ApiError(
      'API_URL_MISSING',
      '请配置 mobile/.env 的 EXPO_PUBLIC_API_URL；演示模式需设置 EXPO_PUBLIC_DEMO=1',
      0,
    );
  }
  return url.replace(/\/$/, '');
}

/** 统一请求封装：解析 {ok,data,error} 信封，注入 Bearer，401 交由 A 清理会话。 */
export async function apiRequest<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const token = getSessionToken();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('NETWORK_ERROR', '网络不可用或后端未连接，请检查局域网地址', 0);
  }

  let payload: ApiResponse<T>;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiError('INVALID_RESPONSE', '服务返回格式错误', response.status);
  }

  if (response.status === 401) notifyUnauthorized();
  if (!payload.ok) {
    const error = payload.error;
    throw new ApiError(error.code, error.message, response.status, error.details);
  }
  return payload.data;
}

/** 请求结果未知时按编号查询，避免重复提交产生第二个计划/操作。 */
const pendingRequestIds = new Map<string, string>();

export function getOrCreateRequestId(scope: string): string {
  const existing = pendingRequestIds.get(scope);
  if (existing) return existing;
  const id = createClientId();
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

export async function fetchTopics(): Promise<ContentTopic[]> {
  if (isDemoMode()) return delay(demoTopicItems);
  const data = await apiRequest<{ items: ContentTopic[] }>('/content/topics');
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
  if (isDemoMode()) return delay(demoGoal);
  const data = await apiRequest<{ goal: Goal | null }>('/goal');
  return data.goal;
}

export async function saveGoal(body: UpdateGoalRequest): Promise<Goal> {
  if (isDemoMode()) return delay({ ...demoGoal, goalCode: body.goalCode, revision: demoGoal.revision + 1 });
  const data = await apiRequest<{ goal: Goal }>('/goal', { method: 'PUT', body });
  return data.goal;
}

export async function fetchPreferences(): Promise<Preferences | null> {
  if (isDemoMode()) return delay(demoPreferences);
  const data = await apiRequest<{ preferences: Preferences | null }>('/preferences');
  return data.preferences;
}

export async function savePreferences(body: UpdatePreferencesRequest): Promise<Preferences> {
  if (isDemoMode()) return delay({ ...demoPreferences, ...body, revision: demoPreferences.revision + 1 });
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

export async function confirmPlan(body: ConfirmPlanRequest): Promise<Plan> {
  if (isDemoMode()) return delay({ ...demoPlan, version: demoPlan.version + 1 });
  const data = await apiRequest<{ requestId: string; plan: Plan }>('/plans/confirm', { method: 'POST', body });
  return data.plan;
}

/** 结果未知：GET /requests/:requestId；404 仅表示未找到，不代表旧请求已停止。 */
export async function fetchPlanRequest(requestId: string): Promise<Plan | null> {
  if (isDemoMode()) return delay(demoPlan);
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

export async function fetchWeekStats(weekStart: string): Promise<WeekStats> {
  if (isDemoMode()) return delay(weekStart === demoStats.weekStart ? demoStats : demoEmptyStats);
  return apiRequest<WeekStats>(`/stats/week?weekStart=${encodeURIComponent(weekStart)}`);
}

// ---------------------------------------------------------------------------
// M2/M3：路径已锁定、字段待 D/C 补齐（临时契约，界面标注待联调）
// ---------------------------------------------------------------------------

export async function fetchAutonomy(): Promise<AutonomyView> {
  if (isDemoMode()) return delay(demoAutonomy);
  return apiRequest<AutonomyView>('/autonomy');
}

/** 单项开关只能收窄权限：关闭项不允许被开启回退。 */
export async function saveAutonomy(
  body: Omit<AutonomyView, 'revision'> & { baseRevision: number },
): Promise<AutonomyView> {
  if (isDemoMode()) return delay({ ...demoAutonomy, ...body, revision: demoAutonomy.revision + 1 });
  return apiRequest<AutonomyView>('/autonomy', { method: 'PUT', body });
}

export async function fetchReview(weekStart: string): Promise<ReviewView> {
  if (isDemoMode()) {
    return delay(weekStart === demoReview.stats.weekStart ? demoReview : demoLowSampleReview);
  }
  // 临时契约：统计来自 C，叙述由 D 生成；字段确认后替换此聚合实现。
  const stats = await fetchWeekStats(weekStart);
  try {
    const narrative = await apiRequest<ReviewView>('/agent/weekly-review', {
      method: 'POST',
      body: { weekStart, evidenceRevision: stats.evidenceRevision },
    });
    return narrative;
  } catch (error) {
    // 模型失败仍显示统计（raw_stats 降级），不伪造解释或障碍结论。
    if (error instanceof ApiError && ['GENERATION_UNAVAILABLE', 'NO_APPROVED_ACTIONS'].includes(error.code)) {
      return {
        stats,
        narrative: [
          { id: 'raw', source: 'raw_stats', kind: 'raw_stats', text: '解释暂不可用，以下为原始统计。' },
        ],
        questions: [],
        confirmedSummary: null,
      };
    }
    throw error;
  }
}

export async function confirmBarriers(payload: BarrierConfirmPayload): Promise<ReviewView> {
  if (isDemoMode()) return delay({ ...demoReview, confirmedSummary: payload.note ?? '已确认（演示）' });
  return apiRequest<ReviewView>('/barriers/confirm', { method: 'POST', body: payload });
}

export async function fetchAdjustments(): Promise<AdjustmentOptionView[]> {
  if (isDemoMode()) return delay(demoAdjustments);
  return apiRequest<{ options: AdjustmentOptionView[] }>('/agent/adjustments', { method: 'POST', body: {} })
    .then((data) => data.options);
}

/** 修改方案后需重新预览校验；提交使用 requestId 幂等。 */
export async function submitDecision(body: {
  requestId: string;
  optionId: string;
  decision: 'accept' | 'modify' | 'reject' | 'keep' | 'pause';
  reasonCode: string | null;
  revised?: unknown;
}): Promise<{ plan: Plan; requestId: string }> {
  if (isDemoMode()) return delay({ plan: demoPlan, requestId: body.requestId });
  return apiRequest<{ plan: Plan; requestId: string }>('/plans/decisions', { method: 'POST', body });
}

export async function setPlanPaused(paused: boolean): Promise<Plan> {
  if (isDemoMode()) return delay({ ...demoPlan, status: paused ? 'paused' : 'active' });
  return apiRequest<{ plan: Plan }>(paused ? '/plans/pause' : '/plans/resume', {
    method: 'POST',
    body: {},
  }).then((data) => data.plan);
}

export async function fetchEvents(): Promise<EventView[]> {
  if (isDemoMode()) return delay(demoEvents);
  return apiRequest<{ events: EventView[] }>('/events').then((data) => data.events);
}

/** 稍后：不改计划、不算正式决定、不重置计数。A/B 上报实际展示后才记已提示。 */
export async function deferEvent(id: string): Promise<EventView> {
  if (isDemoMode()) return delay({ ...demoEvents[0], id, status: 'deferred', prompted: true });
  return apiRequest<{ event: EventView }>(`/events/${encodeURIComponent(id)}/defer`, {
    method: 'POST',
    body: {},
  }).then((data) => data.event);
}

export async function resolveEvent(
  id: string,
  body: { decision: 'adjust' | 'pause' | 'keep'; reasonCode: string | null },
): Promise<EventView> {
  if (isDemoMode()) return delay({ ...demoEvents[0], id, status: 'resolved', prompted: true });
  return apiRequest<{ event: EventView }>(`/events/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body,
  }).then((data) => data.event);
}

export async function reportEventFeedback(
  id: string,
  body: { displayed: boolean; response: 'deferred' | 'closed' | 'accepted' | 'dismissed' },
): Promise<void> {
  if (isDemoMode()) return delay(undefined);
  await apiRequest(`/events/${encodeURIComponent(id)}/feedback`, { method: 'POST', body });
}

export async function fetchCurrentChange(): Promise<ChangeView | null> {
  if (isDemoMode()) return delay(demoChange);
  const data = await apiRequest<{ change: ChangeView | null }>('/changes/current');
  return data.change;
}

/** 撤销须联网执行；失败保留真实当前状态并可重试。 */
export async function undoChange(id: string, requestId: string): Promise<Plan> {
  if (isDemoMode()) return delay(demoPlan);
  return apiRequest<{ plan: Plan }>(`/changes/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
    body: { requestId },
  }).then((data) => data.plan);
}

export async function fetchDataSummary(): Promise<DataSummary> {
  if (isDemoMode()) return delay(demoDataSummary);
  return apiRequest<DataSummary>('/data');
}

export async function reauthenticate(password: string): Promise<{ reauthToken: string }> {
  if (isDemoMode()) return delay({ reauthToken: 'demo-reauth-token' });
  return apiRequest<{ reauthToken: string }>('/auth/reauth', {
    method: 'POST',
    body: { password },
  });
}

export async function clearData(body: {
  reauthToken: string;
  scope: 'goal' | 'preferences' | 'all';
}): Promise<{ taskId: string }> {
  if (isDemoMode()) return delay({ taskId: 'demo-clear-task' });
  return apiRequest<{ taskId: string }>('/data/clear', { method: 'POST', body });
}

export async function deleteAccount(body: { reauthToken: string }): Promise<{ taskId: string }> {
  if (isDemoMode()) return delay({ taskId: 'demo-delete-task' });
  return apiRequest<{ taskId: string }>('/account', { method: 'DELETE', body });
}

/** 演示数据标识文案，供界面统一显示。 */
export const demoLabels = {
  banner: '演示数据 · 非真实提交',
  source: DEMO_SOURCE_TITLE,
  url: DEMO_SOURCE_URL,
};
