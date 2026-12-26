import type { EventView, TodayResult } from '@wellloop/contracts/types';
import NetInfo from '@react-native-community/netinfo';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { ScreenState } from '../../components/ui';
import { apiBaseUrl } from '../../lib/api';
import { registerAccountCleanup, request, useSession } from '../../lib/use-session';
import { cancelAccount, listenForReminder, requestPermission, reschedule, supported } from './notifications';
import { createTodayStore, visibleDay } from './offline';
import { localDate } from './schedule';
import { readCache, removeCache, writeCache } from './storage';

type Store = ReturnType<typeof createTodayStore>;
const accountKey = (id: string) => 'wellloop:' + apiBaseUrl + ':' + id;
const stores = new Map<string, Store>();

registerAccountCleanup(async id => {
  const key = accountKey(id);
  stores.get(key)?.dispose();
  stores.delete(key);
  await cancelAccount(key);
  for (const suffix of ['', ':enabled', ':status', ':upcoming']) removeCache(key + suffix);
});

function openStore(key: string) {
  const existing = stores.get(key);
  if (existing) return existing;
  const raw = readCache(key);
  const store = createTodayStore(raw ? JSON.parse(raw) : { queue: [] },
    data => writeCache(key, JSON.stringify(data)), request, randomUUID);
  stores.set(key, store);
  return store;
}

export interface TodayPrompt {
  id: string;
  kind: 'change' | 'review' | 'accountability';
  title: string;
  message: string;
  onShown: () => void;
  onOpen: () => void;
  onLater: () => void;
}

interface TodayContext {
  store: Store;
  enabled: boolean;
  reminderStatus: string;
  toggleReminders: () => Promise<void>;
  clearLocalData: () => Promise<void>;
  prompts: TodayPrompt[];
  setPrompts: (items: TodayPrompt[]) => void;
  foreground: boolean;
}
const Context = createContext<TodayContext | null>(null);
export function useToday() {
  const context = useContext(Context)!;
  const { store } = context;
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return { ...context, state };
}

export function TodayProvider({ children }: PropsWithChildren) {
  const session = useSession();
  const [attempt, retry] = useState(0);
  if (session.status !== 'signedIn') return null;
  const key = accountKey(session.session.user.id);
  let store: Store;
  try {
    store = openStore(key);
  } catch {
    return <ScreenState message="无法打开本机记录，请检查存储空间。" onRetry={() => retry(attempt + 1)} />;
  }
  return <AccountProvider key={key} cacheKey={key} store={store}>{children}</AccountProvider>;
}

function AccountProvider({ cacheKey, store, children }: PropsWithChildren<{ cacheKey: string; store: Store }>) {
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const [enabled, setEnabled] = useState(() => supported && readCache(cacheKey + ':enabled') === '1');
  const [reminderStatus, setStatus] = useState('提醒已关闭');
  const [prompts, setPrompts] = useState<TodayPrompt[]>([]);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const { today, queue, preferences, running } = state;
  const day = useMemo(() => visibleDay({ today, queue }), [today, queue]);

  useEffect(() => listenForReminder(id => {
    router.navigate({ pathname: '/', params: { reminder: id } });
  }), []);

  useEffect(() => {
    let connected: boolean | undefined;
    const unsubscribe = NetInfo.addEventListener(info => {
      const online = info.isConnected !== false && info.isInternetReachable !== false;
      if (connected !== online) store.setOnline(online);
      connected = online;
    });
    const subscription = AppState.addEventListener('change', value => {
      setForeground(value === 'active');
      if (value === 'active') void store.sync(true);
    });
    let date = '';
    const timer = setInterval(() => {
      const cached = store.getState().today;
      if (!cached) return;
      const current = localDate(new Date(), cached.timezone);
      if (cached.date !== current && current !== date) {
        date = current;
        void store.sync(true);
      }
    }, 30000);
    return () => {
      unsubscribe();
      subscription.remove();
      clearInterval(timer);
    };
  }, [store]);

  useEffect(() => {
    if (!foreground) return;
    let active = true;
    void request<{ events: EventView[] }>('/events').then(data => {
      if (!active) return;
      const unseen = (data.events ?? []).filter(event => event.status === 'pending' && !event.prompted);
      if (!unseen.length) return;
      setPrompts(previous => {
        const existing = new Set(previous.map(item => item.id));
        return [
          ...previous,
          ...unseen.filter(event => !existing.has(event.id)).map(event => ({
            id: event.id,
            kind: 'accountability' as const,
            title: event.title,
            message: event.detail,
            onShown: () => {
              void request(`/events/${encodeURIComponent(event.id)}/feedback`, {
                method: 'POST', body: { displayed: true },
              }).catch(() => {});
            },
            onOpen: () => router.navigate('/review'),
            onLater: () => {},
          })),
        ];
      });
    }).catch(() => {});
    return () => { active = false; };
  }, [foreground, state.syncedAt, cacheKey]);

  useEffect(() => {
    if (!supported || running) return;
    let active = true;
    async function schedule() {
      const days = day ? [day] : [];
      let partial = false;
      const upcomingKey = cacheKey + ':upcoming';
      if (enabled && day?.plan?.status === 'active' && preferences) {
        const start = Date.parse(day.date + 'T00:00:00Z');
        const cache: { syncedAt?: string; days: TodayResult[] } =
          JSON.parse(readCache(upcomingKey) ?? '{"days":[]}');
        const matches = (item: TodayResult) => item.dataGeneration === day.dataGeneration &&
          item.timezone === day.timezone && item.plan?.id === day.plan?.id && item.plan?.version === day.plan?.version;
        const saved = cache.days.filter(matches);
        const fetchFuture = !state.error && cache.syncedAt !== state.syncedAt;
        const future = await Promise.all(Array.from({ length: 6 }, async (_, index) => {
          const date = new Date(start + (index + 1) * 86400000).toISOString().slice(0, 10);
          if (fetchFuture) {
            try {
              const result = await request<TodayResult>(`/today?date=${date}`);
              return result.date === date && matches(result) ? result : undefined;
            } catch {
              partial = true;
            }
          }
          return saved.find(item => item.date === date);
        }));
        if (!active || stores.get(cacheKey) !== store) return;
        for (const result of future) {
          if (result) days.push(result);
          else partial = true;
        }
        writeCache(upcomingKey, JSON.stringify({ syncedAt: state.syncedAt, days: days.slice(1) }));
      } else {
        removeCache(upcomingKey);
      }
      if (!active || stores.get(cacheKey) !== store) return;
      const status = await reschedule(cacheKey, enabled, days, preferences);
      if (active) setStatus(status + (partial ? '，部分日期暂时不可用' : ''));
    }
    void schedule().catch(() => { if (active) setStatus('系统未能更新提醒，请检查通知设置后重试。'); });
    return () => { active = false; };
  }, [cacheKey, day, enabled, preferences, running, state.error, state.syncedAt, store]);

  async function toggleReminders() {
    try {
      if (!enabled && !(await requestPermission())) {
        setStatus('未获通知权限。可在系统设置中开启，记录功能不受影响。');
        return;
      }
      if (stores.get(cacheKey) !== store) return;
      writeCache(cacheKey + ':enabled', enabled ? '0' : '1');
      setEnabled(!enabled);
    } catch { setStatus('无法更改提醒，请检查系统通知设置。'); }
  }

  async function clearLocalData() {
    store.clearData();
    setPrompts([]);
    await cancelAccount(cacheKey);
    removeCache(cacheKey + ':status');
    removeCache(cacheKey + ':upcoming');
  }

  return <Context.Provider value={{ store, enabled, reminderStatus, toggleReminders, clearLocalData, prompts, setPrompts, foreground }}>
    {children}
  </Context.Provider>;
}
