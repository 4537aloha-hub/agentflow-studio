# AgentFlow Studio 6B-M 补充阶段报告：模型管理（/models）与成本定价联动

**状态：实施完成、自动化测试及真实浏览器端到端验收均已通过，待用户人工验收确认。** 阶段 6B 人工验收通过的状态依据用户于 2026-12-14 选择方案 A 推进的确认指令记录；验收通过后将进入 **阶段 6D（工具与 MCP 真实集成）**。

## 1. 实施范围

补齐控制台左侧导航栏的 **“模型管理（/models）”** 真实业务能力（消除原 1A 预留占位灰态）：支持工作空间级模型供应商 Profile CRUD、服务端 AES-256-GCM 密钥加密存储（绝不回显明文）、Base URL 公网 HTTPS 校验与 SSRF 防护、一键服务端连通性测试、Worker 运行时环境变量兜底配置只读展示，并与阶段 6C 运行分析的真实成本核算联动。未提前实施阶段 6D（MCP）。

## 2. 数据库、Migration 与安全机制

- **新增正式 Prisma Migration**：`packages/database/prisma/migrations/20261214010000_model_profiles/migration.sql`（已在隔离库 `agentflow_5b_test` 成功应用）：
  - 新增枚举 `ModelProviderType`（`mock` / `openai_compatible`）；
  - 新增表 `ModelProfile`（`workspaceId` + `profileKey` 唯一键，保存 `name`、`provider`、`model`、`baseUrl`、`apiKeyEncrypted`、`apiKeyMasked`、`temperatureMode`、`tokenParameter`、`timeoutMs`、`toolCallingSupported`、`inputPricePerMillionUsd`、`outputPricePerMillionUsd`、`isDefault`、`enabled`、`lastTestedAt`、`lastTestStatus`、`lastTestMessage`）。
- **加密与防 SSRF 工具**（`apps/api/src/modules/model-profiles/model-profiles.crypto.ts`）：
  - `encryptModelApiKey` / `decryptModelApiKey`：使用 `AES-256-GCM` + 12 字节随机 IV（格式 `v1:<ivHex>:<tagHex>:<cipherHex>`），密钥由服务端 `AUTH_JWT_SECRET` 通过 SHA-256 派生；
  - `maskModelApiKey`：脱敏掩码仅保留前 3 位与末 4 位（如 `sk-••••7766`）；
  - `validateModelBaseUrl`：强制 `https:` 协议，拒绝内嵌凭据、拒绝 `localhost` / `127.0.0.1` / `169.254.169.254` / `10.*` / `172.16-31.*` / `192.168.*` / `::1` 等回环与私网地址，防止把模型 Base URL 作为 SSRF 跳板。
- **与 6C 运行分析成本联动**（`apps/api/src/modules/analytics/analytics.service.ts`）：
  - 聚合分析自动读取当前工作空间下配置了输入/输出单价的 `openai_compatible` 模型 Profile 并合并进单价表；`mock` 与未定价模型依旧诚实显示“成本不可计算”。

## 3. 服务端 API 与前端页面

- **服务端 API**（`apps/api/src/modules/model-profiles/`，受 `WorkspaceRolesGuard` 保护）：
  - `GET /api/workspaces/:workspaceId/model-profiles`（Member 只读）：返回脱敏模型列表 + Worker 运行时环境变量默认配置只读摘要（绝不含 `apiKeyEncrypted` 或环境变量密钥）；
  - `POST /`、`PATCH /:profileId`、`DELETE /:profileId`（Owner/Editor）：完整 CRUD 与默认模型排他切换；
  - `POST /:profileId/test`（Owner/Editor）：服务端发起连通性测试（`mock` 返回本地受控就绪状态；`openai_compatible` 服务端解密后请求 `${baseUrl}/models`，禁重定向 + 超时保护 + 不泄露密钥），持久化最近测试时间与结果。
- **前端页面与导航**：
  - 激活 `AppSidebar.vue` 的“模型管理”并注册 `/models` 路由（`router/index.ts`）；
  - 实现 `apps/web/src/features/model-profiles/pages/ModelProfilesPage.vue` 与 `apps/web/src/api/model-profiles.ts`，支持只读运行时配置卡、创建/编辑表单、一键连通性测试、掩码展示及 Viewer 只读权限控制。

## 4. 主要修改与新增文件列表

- 数据库与契约：`packages/database/prisma/schema.prisma`、`packages/database/prisma/migrations/20261214010000_model_profiles/migration.sql`、`packages/shared-types/src/index.ts`
- 后端模块与联动：`apps/api/src/modules/model-profiles/model-profiles.crypto.ts`、`apps/api/src/modules/model-profiles/model-profiles.dto.ts`、`apps/api/src/modules/model-profiles/model-profiles.service.ts`、`apps/api/src/modules/model-profiles/model-profiles.controller.ts`、`apps/api/src/modules/model-profiles/model-profiles.module.ts`、`apps/api/src/app.module.ts`、`apps/api/src/modules/analytics/analytics.service.ts`、`apps/api/tests/model-profiles.crypto.test.ts`、`apps/api/tests/integration/runs.integration.test.ts`
- 前端页面与测试：`apps/web/src/api/model-profiles.ts`、`apps/web/src/features/model-profiles/pages/ModelProfilesPage.vue`、`apps/web/src/features/model-profiles/pages/ModelProfilesPage.test.ts`、`apps/web/src/components/layout/AppSidebar.vue`、`apps/web/src/router/index.ts`、`apps/web/src/layouts/AppLayout.test.ts`

## 5. 实际测试与浏览器验收结果（2026-12-14）

- `pnpm format:check`：**PASS**
- `pnpm lint`：**PASS**（0 errors, 0 warnings）
- `pnpm typecheck`（全仓 12 个工作区 `build` + `typecheck`）：**PASS**
- `pnpm -r --if-present run test`：**PASS**（总计 **431** 项单元测试全部通过，含新增 `model-profiles.crypto.test.ts` 3/3 与 `ModelProfilesPage.test.ts` 2/2）
- 真实数据库集成测试（隔离库 `agentflow_5b_test`，已应用 Migration `20261214010000_model_profiles`）：
  - `pnpm --filter @agentflow/api test:integration -- tests/integration/runs.integration.test.ts -t "Model Profiles management"`：**PASS**（验证 SSRF 内网地址返回 422、数据库 `apiKeyEncrypted` 密文格式 `v1:...` 落盘且接口零明文回显、Mock 连通性测试 200 ok、Viewer 只读/写拒绝 403、跨 Workspace 403、DELETE 204）
- **真实浏览器端到端验收**（隔离环境 `http://127.0.0.1:5183` → API `3303`，验收后已关闭临时服务进程）：
  1. Owner 点击侧边栏已激活的“模型管理”进入 `/models`，顶部展示只读 `Worker 运行时环境变量默认配置`（`default` / `mock` / `mock-model`）；
  2. 提交内网 SSRF 地址 `https://127.0.0.1:8080/v1` 被服务端拦截返回 HTTP 422 并展示明确 SSRF 报错；
  3. 改为合法公网地址 `https://api.openai.com/v1` 并填单价 `0.15 / 0.6` 与测试密钥保存成功（HTTP 201），页面仅展示 `已加密 · sk-••••7766`，整页文本、HTML 与网络响应均不含明文密钥；
  4. 创建 `本地受控 Mock 模型` 并点击“测试连通”，返回 HTTP 200 状态变为 `通过`；
  5. 切换 Viewer 访问 `/models`，确认可只读查看脱敏列表，页面上无“新建模型配置”、“测试连通”、“编辑”或“删除”按钮。

## 6. 手工验收步骤

1. 执行 `pnpm db:migrate` 应用最新 Migration `20261214010000_model_profiles`，启动 API 与 Web。
2. 以 Owner 登录，点击左侧导航栏“模型管理”进入 `/models`。
3. 尝试新建一个 Base URL 为 `https://127.0.0.1:8080/v1` 的配置，确认返回 422 SSRF 拦截提示；改为公网 HTTPS 地址并填入测试密钥保存，核验列表仅展示脱敏掩码。
4. 新建一个 Mock 模型配置并点击“测试连通”，确认测试状态更新为“通过”。
5. 切换 Viewer 账号访问 `/models`，确认仅具备只读浏览权限且无写操作入口。

## 7. 已知限制与后续前置

- Worker 执行 LLM 节点当前仍优先使用服务端环境变量配置的运行 Profile（保证无额外网络查询与确定性恢复）；工作空间级 `ModelProfile` 已完成服务端加密托管、连通性测试及 6C 成本定价联动，后续如需在 Worker 执行期直接按 `workspaceId + profileKey` 动态解密调用，可在 Worker 增加对应的 `ModelProfile` 读取分支。
- 待用户确认本模块人工验收通过后，进入 **阶段 6D（工具与 MCP 真实集成与审批）**，届时左侧导航栏“运行与配置”将 100% 全部激活、零“待开发”灰态。
