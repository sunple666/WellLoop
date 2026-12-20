# B 部分检查与代码打包（manage）

本文件夹打包《WellLoop 项目开发分工说明》第 4 章 B 部分（计划管理与 Agent 交互界面）的
交付代码，以及本次检查/修复的记录。生成日期：2026-12-19。

## 1. 检查结论

检查对象：`D:/作业/大三上学期/SAD/WellLoop`（真实项目目录；`WellLoop_copy` 是空的重置壳）。

发现项目当前处于“团队交接基线 + B 新增文件”的混合状态：

| 项目 | 检查前状态 | 处理 |
|---|---|---|
| `mobile/src/app/settings.tsx` / `draft.tsx` / `autonomy.tsx` / `change.tsx` | 完整实现已存在 | 保留 |
| `mobile/src/features/b/**`（api/fixtures/rules/session/theme/viewmodels/components） | 完整实现已存在 | 保留 |
| `mobile/test/rules.test.ts` | 完整实现已存在 | 保留 |
| `packages/contracts/src/{common,content,plans,settings,stats}.ts` | 完整实现已存在 | 保留 |
| `mobile/src/app/{health,review,profile}.tsx` | **仍是 2 行占位页** | 已从会话记录恢复完整实现 |
| `mobile/src/app/_layout.tsx` | **未注册 B 的 4 个栈内页面** | 已恢复：settings/draft/autonomy/change 以 `href: null` 注册 |
| `packages/contracts/src/index.ts` | **只有 5 行，未导出 B 的共享类型** | 已恢复：导出 Goal/Preferences/Content/Plan/Stats 等类型与枚举 |
| `mobile/tsconfig.json` | 未排除 `test` | 已恢复：`exclude: ["node_modules", "test"]` |
| `mobile/package.json` | 无 `test` 脚本 | 已补：Node 原生 strip-types 单测脚本 |
| `mobile/.env.example` | 无演示模式说明 | 已补：`EXPO_PUBLIC_DEMO` 注释（默认关闭） |
| `mobile/README.md` | 无 B 模块入口 | 已补：B 实现说明与演示模式提示 |

另修复环境问题：`node_modules/@wellloop/*` 符号链接原指向已清空的 `WellLoop_copy`，
通过 `npm install` 重新指向 `WellLoop`，使三个 workspace 的类型检查恢复正常。
该操作同时改写了 `package-lock.json` 的 `libc` 字段（npm 版本差异），已 `git checkout` 还原，
不属于 B 的交付变更。

## 2. 打包内容

```
manage/
├── README.md                     本说明（检查结论、验证、未完成项）
└── code/                         B 部分完整代码（保持原项目相对路径）
    ├── mobile/
    │   ├── src/app/              7 个业务页面 + _layout.tsx
    │   ├── src/features/b/       API 层、演示数据、规则、视图模型、UI 组件、实现说明
    │   ├── test/rules.test.ts
    │   ├── package.json / tsconfig.json / .env.example / README.md
    └── packages/contracts/src/   M1 共享类型（6 个文件）
```

`code/` 下的文件与原项目对应文件逐字节一致，可直接复制回项目使用。

## 3. 页面与分工映射

| 页面 | 任务 | 关键行为 |
|---|---|---|
| `settings.tsx` | B1 | 单一目标、可用时段、提醒上限、免打扰、时区；校验失败保留输入；自主权独立入口 |
| `draft.tsx` | B2 | 草案预览、未生效标识、来源版本与理由；确认携带 draftId/requestId；失败保留草案；结果未知按编号查询 |
| `review.tsx` | B3/B4 | 事实/假设/建议分层；0 条无数据、1–2 条仅观察、≥3 条可纠正；纠正结构化原因；至少两个选项与风险；稍后非阻塞；问责与周复盘合并 |
| `autonomy.tsx` | B4/B5 | 三级自主权，单项开关按级别上限收窄 |
| `change.tsx` | B5 | 自动维护前后差异、原因、服务端撤销期限、固定撤销入口 |
| `health.tsx` | B5 | 主题筛选、审核内容列表、来源/版本/审核日期、非医疗定位、无来源不生成 |
| `profile.tsx` | B5 | 数据查看、目标/必要偏好/整体清除、账户删除的确认与身份复核 |

## 4. 验证结果（2026-12-19 实际执行）

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查（3 workspace） | `npm run typecheck` | 通过 |
| 移动端 lint | `npm run lint` | 通过，0 error / 0 warning |
| B 规则单测 | `npm run test -w @wellloop/mobile` | 7/7 通过 |
| 后端测试 | `npm test` | 1/1 通过 |
| 后端构建 | `npm run build:server` | 通过 |
| Android bundle | `cd mobile && npx expo export --platform android` | 通过 |

## 5. 未完成 / 待联调（不冒充已实现）

- C 的业务接口（goal/preferences/topics/items/stats/today/data）与 D 的 Agent、计划、
  自主权、变更、问责接口尚未实现；B 已按锁定/临时契约接线，未做真实端到端验收。
- M2/M3 的请求/响应字段需由 D/C 补齐后替换 `features/b/viewmodels.ts` 的临时结构。
- 账户删除后的本地缓存/队列/凭据/通知清理由 A 完成，本页只提示。
- 导出、完整来源详情、完整计划历史、通知快捷操作为后置范围。
- 撤销期限用服务端值展示，客户端不据此决定有效性；稍后不改计划、不重置计数。
- 5 名目标用户任务观察、Android 真机、字体放大与屏幕阅读实测尚未执行。

## 6. 使用方式

1. 将 `code/` 下的文件按相对路径复制回项目根目录（覆盖同名文件）。
2. 在 `mobile/.env` 设置 `EXPO_PUBLIC_API_URL`；后端业务接口未就绪时可临时设置
   `EXPO_PUBLIC_DEMO=1` 查看占位数据（页面持续显示“演示数据 · 非真实提交”）。
3. 从仓库根目录运行 `npm run typecheck && npm run lint && npm run test -w @wellloop/mobile`。
4. 后端接口就绪后关闭演示开关，按 `docs/start-here.md` 走真实依赖验收。
