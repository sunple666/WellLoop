import type {
  GoalResult, Instance, Preferences, PreferencesResult, RecordState, RecordSyncRequest,
  RecordSyncResult, TodayResult,
} from '@wellloop/contracts/types';
import { ApiError, type ApiOptions } from '../../lib/api.ts';
import { localDate } from './schedule.ts';

type Request = <T>(path: `/${string}`, options?: ApiOptions) => Promise<T>;
export interface Entry {
  operation: RecordSyncRequest;
  title: string;
  attempted: boolean;
  issue?: { message: string; current?: Instance; canRetry: boolean };
}
export interface Cache {
  today?: TodayResult;
  preferences?: Preferences;
  goalTitle?: string;
  queue: Entry[];
  syncedAt?: string;
}
interface State extends Cache {
  running: boolean;
  error: string;
  message: string;
  needsSettings: boolean;
}
export function visibleDay(cache: Cache, now = Date.now()) {
  const day = cache.today;
  if (!day || day.date !== localDate(new Date(now), day.timezone)) return;
  const instances = day.instances.map(instance => {
    let current = instance;
    for (const entry of cache.queue) {
      const op = entry.operation;
      if (op.instanceId !== instance.id) continue;
      if (entry.issue) break;
      const scheduledAt = op.postponedTo ?? current.scheduledAt;
      const dueAt = op.postponedTo
        ? new Date(Date.parse(scheduledAt) + current.action.durationMinutes * 60000).toISOString()
        : current.dueAt;
      current = { ...current, scheduledAt, dueAt, record: op, recordRevision: op.baseRevision + 1 };
    }
    return current;
  });
  return { ...day, instances };
}

function updateInstance(day: TodayResult | undefined, instance?: Instance) {
  if (!day || !instance) return day;
  return { ...day, instances: day.instances.map(item =>
    item.id === instance.id && item.recordRevision <= instance.recordRevision ? instance : item) };
}

export function createTodayStore(cache: Cache, save: (data: Cache) => void, request: Request, uuid: () => string) {
  let state: State = { ...cache, running: false, error: '', message: '', needsSettings: false };
  const listeners = new Set<() => void>();
  let disposed = false;
  let online = true;
  let refreshRequested = false;
  let epoch = 0;

  function publish(change: Partial<State>) {
    if (disposed) return;
    state = { ...state, ...change };
    listeners.forEach(listener => listener());
  }

  function persist(change: Partial<State>) {
    if (disposed) return;
    const { today, preferences, goalTitle, queue, syncedAt } = { ...state, ...change };
    try {
      save({ today, preferences, goalTitle, queue, syncedAt });
    } catch {
      throw new Error('本机保存失败，请检查存储空间后重试。');
    }
    publish(change);
  }

  function clearData() {
    epoch++;
    persist({ today: undefined, preferences: undefined, goalTitle: undefined, queue: [],
      syncedAt: undefined, message: '数据已清除，旧记录不会重新提交。', error: '' });
  }

  async function refreshDay(version: number) {
    const day = await request<TodayResult>('/today');
    if (disposed || version !== epoch) return;
    const previous = state.today;
    const generation = previous?.dataGeneration ?? state.queue[0]?.operation.dataGeneration;
    const reset = generation !== undefined && generation !== day.dataGeneration;
    const samePlan = !reset && previous?.plan?.goalId === day.plan?.goalId;
    const sameZone = !reset && previous?.timezone === day.timezone;
    persist({
      today: day, queue: reset ? [] : state.queue, needsSettings: false,
      preferences: sameZone ? state.preferences : undefined, goalTitle: samePlan ? state.goalTitle : undefined,
      syncedAt: new Date().toISOString(),
      message: reset ? '数据已清除，旧记录不会重新提交。' : state.message,
    });
    const [prefs, goal, topics] = await Promise.allSettled([
      request<PreferencesResult>('/preferences'),
      day.plan ? request<GoalResult>('/goal') : null,
      day.plan ? request<{ items: { code: string; title: string }[] }>('/content/topics') : null,
    ]);
    if (disposed || version !== epoch) return;
    const change: Partial<State> = {};
    if (prefs.status === 'fulfilled') change.preferences = prefs.value.preferences ?? undefined;
    else change.error = '时间偏好更新失败，请稍后刷新。';
    if (goal.status === 'fulfilled' && topics.status === 'fulfilled' && topics.value &&
        day.plan && goal.value?.goal?.id === day.plan.goalId) {
      const code = goal.value.goal.goalCode;
      change.goalTitle = topics.value.items.find(topic => topic.code === code)?.title;
    }
    persist(change);
  }

  async function send(entry: Entry, version: number) {
    const operation = entry.operation;
    let result: RecordSyncResult | undefined;
    if (entry.attempted) {
      try {
        result = await request<RecordSyncResult>(`/operations/${operation.operationId}`);
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'OPERATION_NOT_FOUND')) throw error;
      }
      if (disposed || version !== epoch) return;
      if (result && result.instance.id !== operation.instanceId) {
        throw new ApiError('IDEMPOTENCY_CONFLICT', '操作编号与服务端记录不符，请核对后处理。', 409);
      }
    } else {
      // A crash after the request leaves an uncertain outcome. Look it up before replay.
      persist({ queue: state.queue.map(item => item === entry ? { ...item, attempted: true } : item) });
    }
    result ??= await request<RecordSyncResult>('/records/sync', { method: 'POST', body: operation });
    if (disposed || version !== epoch) return;
    const confirmed = result;
    if (confirmed.dataGeneration !== operation.dataGeneration) {
      clearData();
      refreshRequested = true;
      return;
    }
    persist({ today: updateInstance(state.today, confirmed.instance),
      queue: state.queue.filter(item => item.operation.operationId !== operation.operationId),
      message: '行动记录已同步。' });
  }

  async function sync(refresh = false) {
    if (disposed) return;
    refreshRequested ||= refresh;
    if (state.running) return;
    if (!online) {
      publish({ error: '当前离线，联网后将自动同步。' });
      return;
    }
    publish({ running: true, error: '' });
    const version = epoch;
    try {
      while (!disposed && online && version === epoch) {
        if (refreshRequested) {
          refreshRequested = false;
          await refreshDay(version);
          continue;
        }
        const blocked = new Set(state.queue.filter(item => item.issue).map(item => item.operation.instanceId));
        const entry = state.queue.find(item => !blocked.has(item.operation.instanceId));
        if (!entry) break;
        try {
          await send(entry, version);
        } catch (error) {
          if (disposed || version !== epoch) return;
          if (!(error instanceof ApiError)) throw error;
          if (error.code === 'DATA_GENERATION_MISMATCH') {
            clearData();
            refreshRequested = true;
            break;
          }
          if (![400, 404, 409].includes(error.status ?? 0) || error.code === 'SETTINGS_REQUIRED') throw error;
          const current = (error.details as { currentInstance?: Instance } | undefined)?.currentInstance;
          const last = state.queue.filter(item => item.operation.instanceId === entry.operation.instanceId).at(-1)!;
          const canRetry = Boolean(current && (!current.record || current.record.status === 'postponed') &&
            (error.code === 'REVISION_CONFLICT' || (error.code === 'POSTPONE_EXPIRED' && !last.operation.postponedTo)));
          const issue = { message: error.message, current, canRetry };
          persist({ today: updateInstance(state.today, current), queue: state.queue.map(item =>
            item.operation.operationId === entry.operation.operationId ? { ...item, issue } : item) });
        }
      }
    } catch (error) {
      if (disposed || version !== epoch) return;
      if (error instanceof ApiError && error.code === 'SETTINGS_REQUIRED') {
        persist({ today: undefined, preferences: undefined, goalTitle: undefined, needsSettings: true, error: '' });
      } else {
        publish({ error: error instanceof Error ? error.message : '同步失败，请重试。' });
      }
    } finally {
      publish({ running: false });
      if (refreshRequested && online && !disposed) void sync();
    }
  }

  function edit(change: Partial<State>) {
    try {
      persist({ ...change, message: '已保存在本机，等待同步。' });
      void sync();
    } catch (error) {
      publish({ error: String(error) });
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getState: () => state,
    setOnline(value: boolean) {
      const reconnected = !online && value;
      online = value;
      if (!online) publish({ error: '当前离线，联网后将自动同步。' });
      else if (reconnected || (!state.running && !state.syncedAt && !state.needsSettings)) void sync(true);
    },
    sync, clearData,
    dispose() { disposed = true; listeners.clear(); },
    record(instance: Instance, input: Omit<RecordState, 'recordedAt'>) {
      const day = visibleDay(state);
      const latest = day?.instances.find(item => item.id === instance.id);
      if (!day || day.plan?.status !== 'active' || !latest || latest.recordRevision !== instance.recordRevision ||
          (latest.record && latest.record.status !== 'postponed') ||
          state.queue.some(item => item.issue && item.operation.instanceId === instance.id)) return;
      const operation = { ...input, operationId: uuid(), instanceId: instance.id, baseRevision: instance.recordRevision,
        dataGeneration: day.dataGeneration, recordedAt: new Date().toISOString() };
      edit({ queue: [...state.queue, { operation, attempted: false, title: instance.action.title }] });
    },
    resolve(entry: Entry, retry: boolean) {
      if (!entry.issue || !state.queue.includes(entry)) return;
      const id = entry.operation.instanceId;
      const related = state.queue.filter(item => item.operation.instanceId === id);
      const remaining = state.queue.filter(item => item.operation.instanceId !== id);
      if (!retry) {
        try {
          persist({ queue: remaining, message: '已放弃该行动的本机修改。' });
          void sync(true);
        } catch (error) { publish({ error: String(error) }); }
        return;
      }
      const current = entry.issue.current;
      if (!current || !entry.issue.canRetry) return;
      const last = related[related.length - 1];
      if (last.operation.postponedTo && Date.parse(last.operation.postponedTo) <= Date.now()) {
        publish({ error: '推迟时间已过，请放弃本机修改后重新选时间。' });
        return;
      }
      edit({ queue: [...remaining, { title: last.title, attempted: false,
        operation: { ...last.operation, operationId: uuid(), baseRevision: current.recordRevision } }] });
    },
  };
}
