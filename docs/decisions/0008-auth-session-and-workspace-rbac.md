# ADR-0008: 短期 JWT、轮换 Refresh Cookie 与 Workspace RBAC

- 日期：2026-11-23
- 状态：阶段 1B 待人工验收

## 背景

0C 的 User/Workspace/WorkspaceMember 模型支持用户邮箱、工作空间归属和 `owner/editor/viewer` 三种成员角色，但没有密码凭据或可撤销会话。后续平台资源必须先建立数据库持久的身份认证、会话撤销和服务端 workspace 授权边界。

## 决策

- API 使用 Argon2id 保存密码哈希。0C 已存在用户的 `passwordHash` 为空，保持这些账号不能以密码登录，避免假设/生成用户密码；注册与 Seed 兼容。
- Access Token 为 HS256 JWT，默认 15 分钟，由服务端 `AUTH_JWT_SECRET` 签发和校验；仅保存在浏览器内存。JWT 带 `sub` 用户与 `sid` 会话族，受保护请求检查该会话族仍含有效凭据，因而登出/重放撤销可立即使 Access Token 失效。
- Refresh Token 为 256-bit 随机不透明值，经 HttpOnly、SameSite=Strict、Path 限制的 Cookie 传输；数据库仅存 SHA-256 摘要。RefreshSession 每次轮换创建新凭据记录，旧凭据标记已用并撤销；旧凭据重放会撤销整个会话族。单个令牌 30 天、会话族最长 90 天。
- 所有有副作用的 HTTP 请求执行严格 Origin allowlist 校验；Cookie 不允许跨站发送。API CORS 仅允许配置的 `WEB_ORIGIN`。生产 Cookie 设置 Secure；本地开发依赖同站 Vite 代理。
- 注册与登录使用 `@nestjs/throttler` 按客户端 IP 限流。该版本的内存存储适用于当前单 API 实例；多实例部署前应改为共享限流存储。
- 保留 0C 的角色字段和 enum：`owner/editor/viewer`。`owner` 管理 workspace 和成员，`editor` 可写业务内容但不能管理成员，`viewer` 只读。共享权限矩阵由前端提示和服务端 guard 共用；前端展示不构成授权。
- 注册事务同时创建 User、默认 Workspace、OWNER membership 和首个刷新凭据，保证账号初始工作空间关系完整。
- 工作空间成员管理在 PostgreSQL 事务中锁定 Workspace 行，并保护最后一名 OWNER 不被移除或降级。

## 后果

- 需要新增可空密码哈希列和独立轮换刷新凭据表；通过正式增量 migration 实施，不修改 0C 已执行的初始 migration。
- 0C Seed 的演示用户继续用于既有数据库兼容性检查，但没有密码哈希，不能以默认密码登录。人工验收应注册新用户，不在日志或文档中记录密码。
- 内存速率存储不跨进程共享；API 横向扩展前必须切换到 Redis storage 或受信网关限流。
- 单页内的并发 401 刷新由共享 Promise 合并；多个浏览器标签并发刷新同一 Cookie 仍可能触发重放撤销，应在后续部署验证中评估跨标签协调。

## 验证

1B 以隔离的 `agentflow_test` PostgreSQL 真实 HTTP 集成验证注册、登录、刷新轮换、注销、过期/非法 Token、工作空间授权、角色修改和最后 OWNER 保护；Web 用 Vitest 验证内存认证、刷新恢复、路由 guard 与工作空间切换。
