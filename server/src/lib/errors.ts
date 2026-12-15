import type { ErrorRequestHandler } from 'express';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly retryAfter?: number;
  constructor(status: number, code: string, message: string, details?: unknown, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}
export const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ApiError) {
    if (error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
    res.status(error.status).json({ ok: false, error: {
      code: error.code, message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    } });
    return;
  }
  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({ ok: false, error: { code: 'INVALID_JSON', message: '请求格式错误' } });
    return;
  }
  if (error?.type === 'entity.too.large') {
    res.status(413).json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: '请求过大' } });
    return;
  }
  // Never log request bodies, credentials, SQL parameters or raw error messages.
  console.error('Unhandled request error');
  res.status(500).json({ ok: false, error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用' } });
};
