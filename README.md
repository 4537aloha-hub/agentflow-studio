<div align="center">

# AgentFlow Studio

**把智能体流程画成可控的工程系统**

面向开发者与小型团队的可视化 AI 工作流编排与 Agent 平台，基于 **Vue 3 + TypeScript + NestJS + 独立 Node Worker** 构建。

![Vue 3](https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vuedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-BullMQ-DC382D?logo=redis&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-10.30-F69220?logo=pnpm&logoColor=white)

</div>

---

![AgentFlow Studio Landing](docs/images/landing.png)

## 核心特性

- **可视化 DAG 工作流编排**：基于 `@xyflow/vue` 的交互式编排画布，内置 `Start`、`End`、`LLM`、`Agent`、`Condition`、`HTTP Request`、`Template`、`Knowledge Retrieval` 等核心积木节点；支持变量引用静态类型校验、图拓扑校验、撤销/重做、本地草稿恢复与多版本管理。
- **不可变快照与可恢复执行引擎**：运行前由 API 生成不可变工作流快照，经 Redis + BullMQ 投递至独立 Node Worker 执行；执行事件持久化至 PostgreSQL，浏览器通过授权 SSE 订阅实时进度，断线后可按 `seq` 游标无损续读。
- **多模型供应商与受控工具 / MCP**：内置 OpenAI、DeepSeek、Anthropic、Gemini、GLM、Moonshot、Qwen、Ollama 及自定义 OpenAI 兼容协议预设，API Key 全程服务端加密保管；支持 MCP 工具接入、HTTP 请求 SSRF 防护与高风险动作人工审批（Human-in-the-Loop）闸口。
- **知识库与 RAG 检索**：支持文档上传、切分、向量化索引与基于 `pgvector` 的语义检索，返回带引用证据的上下文，并在多工作空间间严格数据隔离。
- **多工作空间、调试与发布**：内置工作空间 RBAC 权限模型与成员邀请机制；支持在线试运行调试、节点级输入/输出与耗时追踪、ECharts 效果分析，以及将固定版本工作流一键发布为独立 WebApp。

---

## 运行截图

### 可视化工作流编辑器

支持节点拖拽编排、连线、实时校验、版本管理、在线试运行与一键发布，左下角提供缩略小地图与缩放控制。

![Workflow Editor](docs/images/workflow-editor.png)

### 工作室与模板起点

登录后可直接从空白画布或内置场景模板（单轮问答 Agent、知识库问答等）快速启动工作流，支持全局搜索（`Ctrl + K`）与多工作空间切换。

![Studio Workspace](docs/images/studio.png)

### 模型供应商与工具接入

统一管理多个 LLM 供应商配置、协议兼容参数与 MCP 受控工具，凭证统一在服务端安全存储。

![Model Providers](docs/images/model-providers.png)

---

## 系统架构

采用 **pnpm workspace 模块化单仓库**，运行时由 **Web 前端**、**NestJS API** 与 **独立 Node Worker** 三个进程组成，核心契约与纯逻辑通过共享包复用：

```text
+-----------------------------------+
|  apps/web                         |
|  Vue 3 + Vue Flow + Pinia         |
+-----------------+-----------------+
                  | HTTP / SSE
                  v
+-----------------------------------+        +-----------------------------------+
|  apps/api                         |        |  PostgreSQL + pgvector            |
|  NestJS 模块化单体                |------->|  持久化快照 / 运行事件 / 向量检索 |
+-----------------+-----------------+        +-----------------+-----------------+
                  | 投递 Run 任务                               ^
                  v                                             | 读写状态 & 向量检索
+-----------------------------------+        +------------------+----------------+
|  Redis + BullMQ                   |------->|  apps/worker                      |
|  任务队列与租约控制               | 消费   |  独立 Node Worker (DAG / RAG)     |
+-----------------------------------+        +------------------+----------------+
                                                                | 模型 / HTTP / MCP 调用
                                                                v
                                             +-----------------------------------+
                                             |  LLM Providers / External Tools   |
                                             +-----------------------------------+
```

### 目录结构

```text
agentflow-studio/
├── apps/
│   ├── web/                     # Vue 3 + Vite 前端应用（画布、工作室、知识库、调试与发布页）
│   ├── api/                     # NestJS 后端服务（认证、RBAC、CRUD、快照、SSE、安全防护）
│   └── worker/                  # 独立 Node Worker（BullMQ 消费、DAG 执行器、RAG 索引）
├── packages/
│   ├── workflow-schema/         # 版本化工作流定义 Schema 与迁移契约
│   ├── node-contracts/          # 节点注册表、端口定义与配置运行时校验
│   ├── workflow-core/           # 无 IO 的图校验、拓扑规划、变量解析与纯执行状态机
│   ├── event-protocol/          # RunEvent 事件协议、游标与终态类型
│   ├── stream-client/           # SSE 流解析器、断线续读与 seq 去重
│   ├── database/                # Prisma Client、pgvector 查询、SQL 迁移与本地 Seed
│   ├── document-indexing/       # 文档解析、切分与索引流水线
│   ├── run-queue/               # BullMQ 任务队列封装与租约控制
│   └── shared-types/            # 跨端共享类型定义
├── infrastructure/
│   └── docker/                  # 本地 PostgreSQL (pgvector) & Redis Compose 配置
├── tests/                       # 集成测试、浏览器 E2E 测试与性能基准脚本
└── docs/                        # 架构设计、ADR 架构决策记录与安全威胁模型
```

---

## 快速开始

### 环境要求

- **Node.js**：`24.18.x`（参见 [`.nvmrc`](.nvmrc)）
- **pnpm**：`10.30.3`
- **Docker Desktop**（用于运行本地 PostgreSQL + pgvector 与 Redis）

### 1. 克隆项目并安装依赖

```bash
git clone https://github.com/4537aloha-hub/agentflow-studio.git
cd agentflow-studio
pnpm install
```

### 2. 配置环境变量

复制环境变量模板并按需修改本地开发密码与密钥（请勿将真实密钥提交到 Git）：

```bash
cp .env.example .env
```

### 3. 启动基础服务并初始化数据库

```bash
# 启动本地 PostgreSQL (pgvector) 与 Redis（仅绑定 127.0.0.1）
pnpm infra:up
pnpm infra:status

# 生成 Prisma Client、执行迁移并写入演示数据
pnpm db:generate
pnpm db:migrate
pnpm db:seed
```

> 停止基础服务请使用 `pnpm infra:down`（保留数据卷，避免使用 `down -v`）。

### 4. 启动前后端开发服务

在三个终端窗口分别启动 API、Worker 与 Web 前端：

```bash
pnpm dev:api      # API 服务，默认 http://127.0.0.1:3000（健康检查 /api/health）
pnpm dev:worker   # 独立任务执行 Worker
pnpm dev:web      # 前端开发服务器，默认 http://127.0.0.1:5173
```

浏览器访问 `http://127.0.0.1:5173` 即可进入 Landing 页并注册/登录体验工作室。

---

## 常用工程命令

| 命令                    | 说明                                                  |
| :---------------------- | :---------------------------------------------------- |
| `pnpm build`            | 构建全部 workspace 包与应用                           |
| `pnpm lint`             | 运行 ESLint 全仓代码规范检查                          |
| `pnpm format:check`     | 运行 Prettier 格式校验                                |
| `pnpm typecheck`        | 执行全仓 TypeScript 与 Vue 类型检查                   |
| `pnpm test:unit`        | 运行各包与应用的 Vitest 单元测试                      |
| `pnpm test:integration` | 运行数据库、Worker 与 API 集成测试（使用独立测试库）  |
| `pnpm test:e2e`         | 运行全栈核心生命周期 E2E 测试                         |
| `pnpm ci:verify`        | 本地一键执行 CI 等效检查（格式 + Lint + 类型 + 单测） |

---

## 设计与安全文档

- [系统架构与边界设计](docs/architecture/architecture.md)
- [架构决策记录 (ADR 0001–0023)](docs/decisions/)
- [安全威胁模型](docs/security/threat-model.md)
- [Worker 可靠性与容错设计](docs/security/worker-reliability.md)
