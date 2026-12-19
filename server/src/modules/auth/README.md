# auth

负责人：C。C01 已本地实现，待 PR 审查合入及 A/D 联调；证据见 [C01](../../../../evaluation/C01.md)。

公开路由：POST /auth/register、/auth/login、/auth/logout。前两项仅接受 email/password；返回共享 Session。logout 要求 Bearer 会话，返回 loggedOut=true。POST /auth/reauth 使用当前会话和密码，见 [C05](../data-delete/README.md)。

D 在同一进程中复用以下接口，不直接写 users/sessions：

```typescript
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthService } from './service.ts';
import { requireAuth, getAuthContext, assertOwnedBy } from './http.ts';

// 示例：相对 import 路径在 D 模块中按实际目录调整。
// readOwnedResource 由 D 实现；不可将本示例作为已实现的资源接口。
export function createProtectedRouter(db: DatabaseSync) {
  const router = Router();
  const auth = createAuthService(db);
  router.use(requireAuth(auth));
  router.get('/:id', (req, res) => {
    const context = getAuthContext(res);
    // 查询必须限制 user_id，或在读取内容/写入前 assertOwnedBy(ownerId, context)。
    // 身份只来自 context.user.id，不接受客户端 userId 作为身份。
    res.status(501).json({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: '仅接入示例' } });
  });
  return router;
}
```

生产接入时由 C 在 createApp 中把 D 的 router 注册在最终 404 与 onError 之前。getAuthContext(res) 返回 user{id,email}、dataGeneration、expiresAt，不含令牌或密码。

assertOwnedBy(ownerUserId, context) 对不存在或不属于当前账户的资源统一抛出 404 NOT_FOUND；只加 requireAuth 不等于已经做完资源归属校验。跨账户读写测试使用仅在测试中创建的资源表，不新增计划/设置的占位成功接口。

数据库只保存 scrypt 密码哈希和会话 SHA-256 摘要，退出删除当前会话；新登录替换旧会话。过期以服务端时间为准，默认 7 天。注册、登录和身份复核的共享限流在 SQLite 中跨重启保留；部署代理配置待 C06。

实现文件：service.ts（认证服务）、password.ts（异步 scrypt）、http.ts（路由及认证/归属中间件）。当前实现不自动创建测试或管理员账号。
