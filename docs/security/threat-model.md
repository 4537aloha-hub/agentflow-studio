# AgentFlow Studio 威胁模型与安全审计基线（阶段 7C）

- **审计日期**：2026-12-15
- **审计范围**：`apps/web`、`apps/api`、`apps/worker`、`packages/*` 与依赖锁文件 `pnpm-lock.yaml`
- **自动化验证证据**：
  - 跨工作空间 IDOR 与安全头负向集成测试：`apps/api/tests/integration/security-idor.integration.test.ts`
  - 认证/Origin/RBAC 守卫单元测试：`apps/api/tests/permissions.guard.test.ts`
  - 日志注入清洗与凭据脱敏单元测试：`apps/api/tests/log-sanitizer.test.ts`
  - 依赖扫描前后原始 JSON：`docs/testing/audit-7c-raw.json` → `docs/testing/audit-7c-after.json`

---

## 1. 系统信任边界与资产识别

1. **核心高敏资产**：
   - 用户凭据与会话（Argon2id 密码哈希、JWT Access Token、Refresh Cookie 家族）；
   - 工作空间业务数据（Workflow 草稿/不可变版本、知识库原始文档与向量分块、运行 I/O 与审计日志）；
   - 第三方凭据（Model Profile API Key 密文、MCP Server 认证头密文、PublishedApp 一次性 API Token 哈希）；
   - 执行环境边界（API 服务器内网访问权、Worker 出站 HTTP 通道、PostgreSQL 与 Redis）。
2. **信任边界**：
   - `Browser / 外部 API 调用方` ⇄ `NestJS API`（不信任任何客户端字段、角色声明、工作流图结构或来源 Origin）；
   - `NestJS API` ⇄ `PostgreSQL / Redis`（严格按 `workspaceId` 作用域过滤，敏感凭据服务端加密落盘，队列仅传最小引用 ID）；
   - `Worker` ⇄ `外部模型 / HTTP / MCP 端点`（受控白名单、DNS Pinning + Socket IP 校验、超时与输出上限、禁止任意脚本或终端执行）。

---

## 2. STRIDE 威胁分析与 10 项高风险安全控制核查矩阵

| 风险类别                              | 典型威胁                                                                                     | 既有与 7C 加固控制措施                                                                                                                                                                                                                                                                                                                                                       | 代码位置与验证证据                                                                                                                                                              |
| ------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. 认证与会话（S）**                | 撞库、Token 伪造、Refresh 重放                                                               | Argon2id 哈希；`AccessTokenGuard` 全局默认校验；登录/注册/刷新接入 `ThrottlerGuard` 限流；Refresh Cookie 强制 `HttpOnly` + `SameSite=Strict` + `Path=/api/auth`；登出与刷新轮换立即吊销旧会话家族                                                                                                                                                                            | `apps/api/src/common/access-token.guard.ts`、`apps/api/src/modules/auth/`、`auth-workspaces.integration.test.ts`、`permissions.guard.test.ts`                                   |
| **2. Workspace IDOR 与 RBAC（I/E）**  | 普通用户访问/篡改他人工作空间；参数混淆（自有 `workspaceId` + 被害者资源 ID）；`viewer` 提权 | 全部工作空间路由统一挂载 `WorkspaceRolesGuard` + `@WorkspaceRoles(...)`；服务层查询强制 `where: { id, workspaceId }`；防移除末位 `owner`（`LAST_OWNER_REQUIRED`）；SSE 成员撤销实时断流                                                                                                                                                                                      | `apps/api/src/modules/workspaces/workspace-roles.guard.ts`、`security-idor.integration.test.ts`（28 项直接越权 + 12 项参数混淆 + 8 项 Viewer 提权全部拦截）                     |
| **3. 密钥加密与脱敏（I）**            | 模型 Key、MCP 凭据或 API Token 泄露到浏览器、日志、队列或 RunEvent                           | Model Profile 与 MCP 凭据服务端采用 AES-256-GCM 随机 IV 加密存储；API 仅返回掩码后缀，绝不回传明文；PublishedApp Token 仅创建时一次性展示明文，库中仅存 SHA-256 哈希；Run/Node 数据写入前统一经 `redactRunData` 脱敏                                                                                                                                                         | `apps/api/src/modules/model-profiles/model-profiles.crypto.ts`、`published-apps.security.ts`、`packages/shared-types/src/run-data.ts`、`security-idor.integration.test.ts`      |
| **4. 日志注入与异常泄露（T/I）**      | CRLF/ANSI 伪造结构化日志；数据库异常暴露连接串密码或堆栈                                     | `ApiExceptionFilter` 仅输出结构化 JSON 与白名单正则 `errorName`，5xx 响应隐藏内部堆栈；**7C 新增 `sanitizeLogMessage()`** 剥离控制字符/ANSI 并脱敏 `postgresql://`、`redis://`、`Bearer`、`sk-`、`af_app_` 凭据，接入 API 启动异常日志                                                                                                                                       | `apps/api/src/common/api-exception.filter.ts`、`apps/api/src/common/log-sanitizer.ts`、`apps/api/tests/log-sanitizer.test.ts`                                                   |
| **5. XSS 与 Markdown（T）**           | 恶意脚本通过 Agent 回复、节点 I/O 或日志注入浏览器执行                                       | 全前端零 `v-html` / `innerHTML` / `eval` / `new Function`；`SafeMarkdown` 仅解析受限纯文本/代码块/白名单协议链接（`http:`/`https:`/`mailto:`，拒绝 `javascript:` 与带凭据 URL），由 Vue 文本节点转义渲染；`DebugJson` 纯 `<pre>` 转义并限 24,000 字符                                                                                                                        | `apps/web/src/features/agent-workbench/safe-markdown.ts`、`SafeMarkdown.test.ts`、`RunDebugDetail.test.ts`、`DebugJson.test.ts`                                                 |
| **6. HTTP 安全响应头（T/I）**         | MIME 嗅探、点击劫持、敏感响应被代理缓存                                                      | 禁用 `X-Powered-By`；设置 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: strict-origin-when-cross-origin`；**7C 加固新增** `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'`、`Permissions-Policy`、`Cross-Origin-Resource-Policy: same-site`、生产环境 HSTS，以及认证响应默认 `Cache-Control: no-store` | `apps/api/src/app-factory.ts`、`security-idor.integration.test.ts`                                                                                                              |
| **7. CSRF 防护（S/T）**               | 跨站伪造写请求利用 Refresh Cookie 或浏览器会话                                               | 全局 `OriginGuard` 拦截所有非安全方法（`POST`/`PUT`/`PATCH`/`DELETE`）的跨源或缺失 `Origin` 请求（`403 ORIGIN_NOT_ALLOWED`）；仅 `@AllowApiTokenOrigin()` 放行无 `Origin` 且携带 `af_app_` Token 的服务端调用（若带伪造 `Origin` 仍拒）；Refresh Cookie 为 `SameSite=Strict`                                                                                                 | `apps/api/src/common/origin.guard.ts`、`permissions.guard.test.ts`、`security-idor.integration.test.ts`                                                                         |
| **8. 文件上传安全（T/D）**            | 伪造后缀、双扩展名木马、路径穿越、超大文件 DoS、非法编码                                     | 白名单仅限 `.pdf` / `.txt` / `.md`；禁止双扩展名（`.exe`/`.js`/`.svg`/`.html`/`.sh` 等）；拒绝 `/\:` 与控制字符；PDF 强制魔数校验（`file-type` + `%PDF-` + `%%EOF`）；TXT/MD 强制 UTF-8 严格解码并拒控制字符；校验实际字节与大小上限                                                                                                                                         | `apps/api/src/modules/datasets/document-upload.ts`、`datasets.integration.test.ts`                                                                                              |
| **9. HTTP / Model / MCP SSRF（S/I）** | 诱导服务端访问 `127.0.0.1`、私网网段或云元数据 `169.254.169.254`                             | `SafeHttpClient` 执行域名白名单、DNS 解析后校验真实 IP、禁止私网/回环/链路本地地址（DNS Pinning 防重绑定）、禁止未授权重定向；Model Profile `baseUrl` 与 MCP Server 端点均执行严格 SSRF 校验并拦截内网/元数据地址                                                                                                                                                            | `apps/worker/src/http/safe-http-client.ts`、`apps/api/src/modules/mcp/mcp.security.ts`、`safe-http-client.test.ts`、`mcp.security.test.ts`、`security-idor.integration.test.ts` |
| **10. 工具权限与执行边界（E/D）**     | 越权工具调用、无限循环、任意代码执行、高风险无审批副作用                                     | 禁止任意脚本与终端执行；Agent 仅能调用服务端 `ToolRegistry` 白名单工具且受 `maxSteps`/`maxToolCalls`/`timeoutMs`/`tokenBudget` 硬约束；高风险外部调用（HTTP/MCP）必须经持久化审批 Checkpoint 批准后恢复；输出强制字节截断                                                                                                                                                    | `apps/worker/src/agent/tool-registry.ts`、`apps/worker/src/agent/executor.ts`、`apps/api/src/modules/mcp/mcp.service.ts`、`runs.integration.test.ts`                            |

---

## 3. 依赖漏洞扫描与处置记录

- **扫描命令**：`pnpm audit --registry=https://registry.npmjs.org --json`（规避镜像源无 audit 端点问题，直连 npm 官方安全库）。
- **处置前后真实对比**：

| 严重级别 | 处置前（`audit-7c-raw.json`） | 处置后（`audit-7c-after.json`） | 处置措施与说明                                                                                                    |
| -------- | ----------------------------: | ------------------------------: | ----------------------------------------------------------------------------------------------------------------- |
| Critical |                             1 |                           **0** | `cross-spawn`（`.>eslint>cross-spawn`）通过 `pnpm.overrides` 锁定至 `>=7.1.1` 清零                                |
| High     |                             3 |                           **1** | 2 项 `cross-spawn` 已清零；剩余 1 项为 `effect`（`packages/database>prisma>@prisma/config>effect`，ID `1248071`） |
| Moderate |                             4 |                           **0** | `glob >=14.0.6` 与 `minimatch >=11.0.10` 通过 `pnpm.overrides` 全部清零                                           |
| Low      |                             1 |                           **0** | `minimatch >=11.0.10` 清零                                                                                        |
| **合计** |                         **9** |                           **1** | **8/9 条实测清零，所有运行时依赖 0 漏洞**                                                                         |

### 剩余 1 项 High 风险评估与处置方案（`effect` ID `1248071`）

- **漏洞路径**：`packages/database > prisma@7.10.1 > @prisma/config > effect`（`ReDoS in Schema.TemplateLiteral compiled regex`）。
- **实测兼容性验证**：7C 阶段曾实测将 `effect` 强行覆写至 `>=3.22.1`，触发 `prisma@7.10.1` 加载 `prisma.config.ts` 时报错 `TypeError: Cannot read properties of undefined (reading 'right')`（`@prisma/config` 依赖 `effect@3.18` 内部 `Either` API），因此不可强行跨小版本覆写。
- **可利用性与暴露面评估**：`prisma` CLI 仅在开发/构建/迁移期运行，读取仓库内静态 `prisma.config.ts`，**完全不进入 API、Worker 或 Web 生产运行时代码，也不处理任何外部用户输入**，当前线上不可利用。
- **长期跟进**：在后续升级 `prisma` 至官方兼容 `effect >= 3.22.1` 的版本后一并消除。

---

## 4. 安全验收复现命令

```powershell
# 1. 认证/Origin/RBAC/日志脱敏/SSRF/加密 单元测试
pnpm --filter @agentflow/api exec vitest run tests/permissions.guard.test.ts tests/log-sanitizer.test.ts tests/mcp.security.test.ts tests/model-profiles.crypto.test.ts tests/published-apps.security.test.ts

# 2. 跨工作空间 IDOR、参数混淆、Viewer 提权、安全头与 CSRF 负向集成测试
pnpm --filter @agentflow/api test:integration -- tests/integration/security-idor.integration.test.ts

# 3. 依赖安全审计
pnpm audit --registry=https://registry.npmjs.org
```
