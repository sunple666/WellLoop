import type { ApiResponse, HealthStatus } from '@wellloop/contracts/types';
export async function checkHealth(): Promise<HealthStatus> {
  const baseUrl = process.env.EXPO_PUBLIC_API_URL;
  if (!baseUrl) throw new Error('请配置 mobile/.env 中的 EXPO_PUBLIC_API_URL');
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/health`);
  if (!response.ok) throw new Error(`服务连接失败 (${response.status})`);
  const body: ApiResponse<HealthStatus> = await response.json();
  if (!body.ok) throw new Error(body.error.message);
  return body.data;
}
