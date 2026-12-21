export const readCache = (key: string) => localStorage.getItem(key);
export const writeCache = (key: string, value: string) => localStorage.setItem(key, value);
export const removeCache = (key: string) => localStorage.removeItem(key);
