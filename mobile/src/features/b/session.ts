/**
 * 会话桥接：B 不自建安全凭据存储或登录态（A01 负责，见 docs/start-here.md 第 4 节）。
 * 这里只暴露可注入的令牌读取器与 401 回调，由 A 在公共会话模块中注册。
 * 未注入时请求按未认证处理，界面显示明确的“请先登录”状态，不伪造登录成功。
 */
let tokenProvider: () => string | null = () => null;
let unauthorizedHandlers: (() => void)[] = [];

export function configureSession(options: {
  getToken?: () => string | null;
  onUnauthorized?: () => void;
}): void {
  if (options.getToken) tokenProvider = options.getToken;
  if (options.onUnauthorized) unauthorizedHandlers.push(options.onUnauthorized);
}

export function getSessionToken(): string | null {
  return tokenProvider();
}

export function notifyUnauthorized(): void {
  unauthorizedHandlers.forEach((handler) => handler());
}

/** 仅用于测试与页面卸载时清理，不影响 A 的会话实现。 */
export function resetSessionBridge(): void {
  tokenProvider = () => null;
  unauthorizedHandlers = [];
}

/** 生成客户端 UUID 风格的 operationId / requestId。重发必须沿用原编号。 */
export function createClientId(): string {
  const rand = Math.random().toString(16).slice(2);
  const time = Date.now().toString(16);
  return `${time}-${rand}`.slice(0, 36);
}
