import { ApiError, apiRequest, type ApiOptions } from './api.ts';

/** C01 session response defined in docs/api-contract.md. */
export interface Session {
  sessionToken: string;
  expiresAt: string;
  user: { id: string; email: string };
  dataGeneration: number;
}

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut'; reason?: 'expired' }
  | { status: 'signedIn'; session: Session }
  | { status: 'error'; during: 'restore' | 'cleanup'; message: string };

interface SessionStorage {
  read(): Promise<Session | null>;
  write(session: Session): Promise<void>;
  remove(): Promise<void>;
}

export function isSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<Session>;
  return typeof session.sessionToken === 'string' && session.sessionToken.length > 0 &&
    typeof session.expiresAt === 'string' && Number.isFinite(Date.parse(session.expiresAt)) &&
    typeof session.user?.id === 'string' && session.user.id.length > 0 &&
    typeof session.user.email === 'string' &&
    typeof session.dataGeneration === 'number' &&
    Number.isSafeInteger(session.dataGeneration) && session.dataGeneration >= 0;
}

export function createSessionStore(storage: SessionStorage) {
  let state: SessionState = { status: 'loading' };
  let pending = Promise.resolve();
  let cleanupUserId: string | undefined;
  const listeners = new Set<() => void>();
  const cleanups = new Set<(userId: string) => Promise<void>>();

  function publish(next: SessionState) {
    state = next;
    listeners.forEach(listener => listener());
  }

  // Serialize storage changes so late responses or overlapping logout calls cannot erase a new session.
  function enqueue(operation: () => Promise<void>) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  function currentSession() {
    return state.status === 'signedIn' ? state.session : null;
  }

  async function removeSession(userId?: string, reason?: 'expired') {
    cleanupUserId = userId;
    publish({ status: 'loading' });
    try {
      await storage.remove();
      if (userId) {
        const results = await Promise.allSettled(Array.from(cleanups, cleanup =>
          Promise.resolve().then(() => cleanup(userId)),
        ));
        if (results.some(result => result.status === 'rejected')) {
          throw new Error('Account cleanup failed');
        }
      }
      cleanupUserId = undefined;
      publish({ status: 'signedOut', reason });
    } catch {
      publish({ status: 'error', during: 'cleanup', message: '无法清理本机会话，请重试' });
      throw new ApiError('SESSION_CLEANUP_FAILED', '无法清理本机会话，请重试');
    }
  }

  function restore() {
    return enqueue(async () => {
      const previous = state;
      if (previous.status === 'signedIn' || previous.status === 'signedOut') return;
      if (previous.status === 'error' && previous.during === 'cleanup') {
        await removeSession(cleanupUserId);
        return;
      }
      publish({ status: 'loading' });
      let session: Session | null;
      try {
        session = await storage.read();
      } catch {
        publish({ status: 'error', during: 'restore', message: '无法读取本机会话，请重试' });
        return;
      }
      if (session && Date.parse(session.expiresAt) <= Date.now()) {
        await removeSession(session.user.id, 'expired');
      } else {
        publish(session ? { status: 'signedIn', session } : { status: 'signedOut' });
      }
    });
  }

  function setSession(session: Session) {
    return enqueue(async () => {
      if (!isSession(session) || Date.parse(session.expiresAt) <= Date.now()) {
        throw new ApiError('INVALID_SESSION', '服务返回的会话已失效或格式错误');
      }
      if (state.status !== 'signedOut') {
        throw new ApiError('SESSION_NOT_READY', '请先退出当前账户后再登录');
      }
      try {
        await storage.write(session);
      } catch {
        // A failed write may have partially replaced the stored value.
        await removeSession(session.user.id);
        throw new ApiError('SESSION_STORAGE_FAILED', '无法保存登录状态，请重试');
      }
      publish({ status: 'signedIn', session });
    });
  }

  function invalidate(session: Session, reason?: 'expired') {
    return enqueue(async () => {
      if (currentSession() === session) await removeSession(session.user.id, reason);
    });
  }

  async function request<T>(path: `/${string}`, options: ApiOptions = {}): Promise<T> {
    if (options.auth === 'none') return apiRequest<T>(path, options);
    const session = currentSession();
    if (session && Date.parse(session.expiresAt) <= Date.now()) await invalidate(session, 'expired');
    if (!session || currentSession() !== session) {
      throw new ApiError('UNAUTHENTICATED', '请先登录', 401);
    }
    try {
      const data = await apiRequest<T>(path, options, session.sessionToken);
      if (currentSession() !== session) {
        throw new ApiError('SESSION_CHANGED', '登录状态已变更，请重新打开页面');
      }
      return data;
    } catch (error) {
      if (currentSession() !== session) {
        throw new ApiError('SESSION_CHANGED', '登录状态已变更，请重新打开页面');
      }
      if (error instanceof ApiError && error.status === 401) await invalidate(session, 'expired');
      throw error;
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    restore,
    setSession,
    clearSession: () => {
      const session = currentSession();
      return session ? invalidate(session) : Promise.resolve();
    },
    expireSession: () => {
      const session = currentSession();
      return session && Date.parse(session.expiresAt) <= Date.now()
        ? invalidate(session, 'expired') : Promise.resolve();
    },
    registerAccountCleanup(cleanup: (userId: string) => Promise<void>) {
      cleanups.add(cleanup);
      return () => { cleanups.delete(cleanup); };
    },
    request,
  };
}
