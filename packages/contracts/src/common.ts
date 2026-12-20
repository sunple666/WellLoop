// 公共响应包装。字段定义来自 docs/api-contract.md 第 1 节。
export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

export interface HealthStatus {
  service: 'wellloop-server';
  status: 'ok';
}
