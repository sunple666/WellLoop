import type { ApiResponse, HealthStatus } from '@wellloop/contracts/types';

export class ApiError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status?: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: object;
  signal?: AbortSignal;
  auth?: 'required' | 'none';
}

const previewUrl = typeof __DEV__ !== 'undefined' && __DEV__
  ? process.env.EXPO_PUBLIC_PREVIEW_API_URL?.trim()
  : undefined;
export const isPreview = Boolean(previewUrl);
export const apiBaseUrl = (previewUrl || process.env.EXPO_PUBLIC_API_URL?.trim())?.replace(/\/+$/, '');

export async function apiRequest<T>(
  path: `/${string}`,
  { method = 'GET', body, signal }: ApiOptions = {},
  token?: string,
  scheme: 'Bearer' | 'Cleanup' = 'Bearer',
): Promise<T> {
  if (!apiBaseUrl) {
    throw new ApiError('API_NOT_CONFIGURED', '请配置 mobile/.env 中的 EXPO_PUBLIC_API_URL');
  }
  // Only send the session to the configured API, even when a caller supplies a malformed path.
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    throw new ApiError('INVALID_API_PATH', '接口路径无效');
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `${scheme} ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  // Weekly review runs two sequential model tasks with 10 s deadlines.
  const timeout = setTimeout(abort, path === '/agent/weekly-review' ? 25000 : 15000);
  let payload: ApiResponse<T> | undefined;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    try {
      payload = await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw error;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('NETWORK_ERROR', '无法连接服务，请检查网络后重试');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
  if (payload?.ok === false && typeof payload.error?.code === 'string' &&
      typeof payload.error.message === 'string') {
    throw new ApiError(payload.error.code, payload.error.message, response.status, payload.error.details);
  }
  if (!response.ok) {
    throw new ApiError('HTTP_ERROR', `服务请求失败（${response.status}）`, response.status);
  }
  if (payload?.ok === true && Object.hasOwn(payload, 'data')) return payload.data;
  throw new ApiError('INVALID_RESPONSE', '服务返回格式错误', response.status);
}

export function checkHealth(): Promise<HealthStatus> {
  return apiRequest<HealthStatus>('/health');
}
