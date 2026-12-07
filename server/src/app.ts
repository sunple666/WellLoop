import express from 'express';
import type { ErrorRequestHandler } from 'express';
import type { ApiResponse, HealthStatus } from '@wellloop/contracts/types';

export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.get('/health', (_req, res) => {
  const response: ApiResponse<HealthStatus> = {
    ok: true, data: { service: 'wellloop-server', status: 'ok' },
  };
  res.json(response);
});
// Business routes are intentionally not registered until implemented.
app.use((_req, res) => {
  res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } });
});
const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({ ok: false, error: { code: 'INVALID_JSON', message: '请求格式错误' } });
    return;
  }
  if (error?.type === 'entity.too.large') {
    res.status(413).json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: '请求过大' } });
    return;
  }
  console.error('Unhandled request error');
  res.status(500).json({ ok: false, error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用' } });
};
app.use(onError);
