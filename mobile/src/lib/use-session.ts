import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { isPreview } from './api';
import { createSessionStore, isSession } from './session';

const key = isPreview ? 'wellloop.preview.session' : 'wellloop.session';

const store = createSessionStore({
  async read() {
    const raw = Platform.OS === 'web' ? sessionStorage.getItem(key) : await SecureStore.getItemAsync(key);
    if (raw === null) return null;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      // Unusable credentials must not survive startup.
    }
    if (isSession(value)) return value;
    if (Platform.OS === 'web') sessionStorage.removeItem(key);
    else await SecureStore.deleteItemAsync(key);
    return null;
  },
  async write(session) {
    if (Platform.OS === 'web') sessionStorage.setItem(key, JSON.stringify(session));
    else await SecureStore.setItemAsync(key, JSON.stringify(session));
  },
  async remove() {
    if (Platform.OS === 'web') sessionStorage.removeItem(key);
    else await SecureStore.deleteItemAsync(key);
  },
});

export const { request, setSession, clearSession, registerAccountCleanup } = store;

export function useSession() {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

export function retrySessionRestore() {
  void store.restore().catch(() => {
    // The layout displays the store's cleanup error and offers a retry.
  });
}

export function useSessionLifecycle() {
  const state = useSession();
  useEffect(retrySessionRestore, []);
  const expiresAt = state.status === 'signedIn' ? state.session.expiresAt : null;

  useEffect(() => {
    if (!expiresAt) return;
    let timer: ReturnType<typeof setTimeout>;
    function scheduleExpiry(deadline: string) {
      clearTimeout(timer);
      const remaining = Date.parse(deadline) - Date.now();
      if (remaining <= 0) {
        void store.expireSession().catch(() => {});
        return;
      }
      timer = setTimeout(() => scheduleExpiry(deadline), Math.min(remaining, 2_147_483_647));
    }
    scheduleExpiry(expiresAt);
    const subscription = AppState.addEventListener('change', appState => {
      if (appState === 'active') scheduleExpiry(expiresAt);
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [expiresAt]);

  return state;
}
