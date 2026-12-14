# AgentFlow Studio 架构与技术调研

> 阶段：0A 架构调研与需求冻结  
> 日期：2026-11-23  
> 状态：设计基线；用户已确认 0A 完成。本文件描述目标，不代表尚未实施阶段的代码或服务已经完成。

## 1. 目标、边界与验收路线

AgentFlow Studio 面向开发者与小型企业团队，提供可视化工作流编辑、可校验的 DAG 执行、受控 AI/工具调用、运行追踪、知识检索和应用发布。项目的主要工程难点是把前端编辑模型、共享版本化契约、后端执行快照、持久化运行状态和可恢复事件流保持一致。

最小演示路径：

1. 用户登录并进入工作空间，创建应用和工作流。
2. 在画布上创建 Start → Template → LLM → Condition → End，配置变量并连线。
3. 前端和服务端分别校验，保存带 revision 的草稿。
4. API 为本次运行生成不可变定义快照，创建 WorkflowRun 并将 runId 投递给 Worker。
5. Worker 执行 DAG，记录节点输入、输出、状态和事件；先以明确标注的 MockProvider 联调，再用用户自己的服务端 API Key 验证真实 Provider。
6. 浏览器经授权 SSE 订阅事件；断开后以 seq 游标补读，不会重启任务。
7. 调试页查看运行快照、节点时间线、输入输出和错误；之后发布固定版本并从 WebApp 调用。

四个业务示例：

| 示例           | 主要路径                                                    | 要验证的能力                        |
| -------------- | ----------------------------------------------------------- | ----------------------------------- |
| 客服回复草拟   | Start → Template → LLM → Condition → End                    | 变量、模型 Provider、分支、输出     |
| 工单分类和路由 | Start → LLM/Condition → 多个 End                            | 条件端口、跳过、分支汇合            |
| 受控服务查询   | Start → HTTP Tool/Agent → Human Approval → End              | 工具授权、SSRF 防护、幂等与人工审批 |
| 企业文档问答   | 文件导入 → 切分/Embedding → Knowledge Retrieval → LLM → End | pgvector、引用证据、workspace 隔离  |

## 2. 开源项目调研与可借鉴边界

本阶段只阅读公开仓库和官方文档，没有复制 n8n 或 Dify 源码。

### n8n

- n8n 使用 pnpm monorepo，把共享工作流类型/图工具、执行核心、节点集成包、前端 editor-ui 和后端 API/CLI 分开。仓库架构说明还列出了 Vue 3、TypeScript、Pinia、内部事件总线和上下文式节点执行等做法。[仓库架构说明](https://github.com/n8n-io/n8n/blob/master/AGENTS.md)
- 前端 app shell、router、全局 store 与 feature 模块有边界；节点集成元数据和执行实现放在独立节点包中。[前端目录约定](https://github.com/n8n-io/n8n/blob/master/packages/frontend/AGENTS.md) [节点实现约定](https://github.com/n8n-io/n8n/blob/master/packages/nodes-base/AGENTS.md)
- 工作流类型包含连接、输入/输出端口索引和节点类型版本；执行器维护待执行栈、运行数据、等待/恢复、取消和终态逻辑，而不是把画布组件当成运行协议。[共享接口](https://github.com/n8n-io/n8n/blob/master/packages/workflow/src/interfaces.ts) [执行引擎](https://github.com/n8n-io/n8n/blob/master/packages/core/src/execution-engine/workflow-execute.ts)
- 对本项目的启发：共享类型和图算法独立成包；节点声明、画布渲染和 Worker 执行器分层；运行上下文、取消和恢复是执行协议的一部分。只借鉴边界和原则，不照搬其复杂执行语义或源码。

### Dify

- Dify 工作流编辑器前端以节点配置类型和变量选择器描述节点输入；变量引用能追踪节点和输出字段，节点配置变更时会分析受影响的下游引用。[LLM 节点类型](https://github.com/langgenius/dify/blob/main/web/app/components/workflow/nodes/llm/types.ts) [变量依赖处理](https://github.com/langgenius/dify/blob/main/web/app/components/workflow/hooks/use-workflow.ts) [知识检索变量选择器](https://github.com/langgenius/dify/blob/main/web/app/components/workflow/nodes/knowledge-retrieval/panel.tsx)
- 后端 WorkflowEntry 将图交给独立 Graph Engine，使用 runtime state、command channel、execution limits、engine layers 和 event filters；入口将 EngineEvent 转成调用方要消费的流式事件。这说明节点执行、暂停控制、事件适配和应用响应需要清楚的边界。[WorkflowEntry 与事件适配](https://github.com/langgenius/dify/blob/main/api/core/workflow/workflow_entry.py)
- 对本项目的启发：变量系统应知道节点输出类型与图可达性；Agent/HITL 应有显式 checkpoint；流事件是协议而不是 UI 临时状态。Dify 与本项目的前端框架不同，本项目不引入其 React 组件，也不依赖其内部 Python 类型。

## 3. 系统边界与职责

采用 pnpm workspace 的模块化单仓库。部署时只有 Web 静态前端、NestJS API 和独立 Node Worker 三个应用进程；数据库、队列和外部 Provider 是基础设施/依赖，不把每个业务模块拆成微服务。

| 模块                     | 职责                                                                                                               | 不负责                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| apps/web                 | Vue 页面、工作流画布、节点面板、变量选择、运行检查器、WebApp                                                       | 不执行工作流；不保存 Provider 原始密钥；不承担最终权限判定 |
| apps/api                 | NestJS 模块化单体；认证、workspace 授权、CRUD、共享契约校验、快照、运行控制、SSE/历史查询、凭据接口                | 不在 HTTP 请求内长期执行 DAG 或模型调用                    |
| apps/worker              | BullMQ 消费者；加载固定运行快照、纯执行核心驱动、节点 Executor、Provider/工具/RAG 适配、NodeRun 与 RunEvent 持久化 | 不接受浏览器任意脚本；不从可编辑草稿临时读取运行图         |
| packages/workflow-schema | versioned WorkflowDefinition、节点实例/边/变量/JSON Schema、schema migration 类型                                  | 不依赖 Vue、Nest、ORM                                      |
| packages/node-contracts  | NodeDefinition、端口类型、配置运行时验证、节点注册契约                                                             | 不装载 Vue 组件或任意执行代码                              |
| packages/workflow-core   | 无 IO 的图校验、拓扑规划、变量引用解析、分支与 join 规则、纯执行状态机                                             | 不访问数据库、Redis、网络或模型                            |
| packages/event-protocol  | RunEvent discriminated union、版本、游标和终态类型                                                                 | 不使用 Nest SSE 或浏览器 DOM API                           |
| packages/database        | Prisma 7 Client/pg adapter 工厂、参数化向量查询、版本化 SQL migration 和本地 Seed                                  | 不依赖 Nest 模块；不承担领域 CRUD 或通用 Repository 抽象   |
| packages/stream-client   | Fetch/ReadableStream SSE parser、断线续读、seq 去重和取消                                                          | 不决定服务端权限或任务生命周期                             |
| packages/shared-utils    | 经多包确有复用后才放置的小型纯工具                                                                                 | 不成为无边界的杂项包                                       |
| PostgreSQL               | 用户、workspace、草稿、快照、runs、node runs、事件、审批和 RAG 元数据的持久来源                                    | 不由客户端直接访问                                         |
| Redis + BullMQ           | 工作任务分发、Worker lease/retry/并发控制                                                                          | 不代替 DAG 引擎；不作为事件历史唯一来源                    |

### 建议的仓库布局

按阶段创建实际需要的目录，不预先堆砌空模块。0B 之前仅有阶段文档。

```text
agentflow-studio/
├── apps/
│   ├── web/src/{app,layouts,features,components,router,stores,api,styles}/
│   ├── api/src/{modules,common,database}/
│   └── worker/src/{queues,workflow,executors,agent,events,ingestion}/
├── packages/
│   ├── workflow-schema/
│   ├── node-contracts/
│   ├── workflow-core/
│   ├── event-protocol/
│   ├── stream-client/
│   └── shared-utils/
├── infrastructure/{docker,nginx,monitoring}/
├── tests/{integration,e2e,performance}/
├── docs/{architecture,decisions,progress,api,testing,delivery}/
├── AGENTS.md
├── pnpm-workspace.yaml
└── package.json
```

### API 模块边界

API 是一个按领域拆分的 NestJS 应用：Auth、Workspaces/Memberships、Applications、Workflows/Drafts、Runs/Events、Credentials/Models、Tools/Approvals、Datasets/Documents、Publishing/WebApps、Analytics、Health。数据库访问集中在模块仓储/服务中，所有资源查询从已授权的 workspace context 开始。

Worker 复用 packages 中的 schema/图算法/协议，但不依赖 apps/api 的模块。Worker 使用专属数据库入口和队列消费者，启动时只注册本阶段已实现的 Executor。

## 4. 核心契约草案

以下 TypeScript 是设计草图，不是已经提交的包或实现。线上 JSON 必须经过 schemaVersion 校验和显式迁移。

### WorkflowDefinition 与编辑器草稿

执行定义是独立于 Vue Flow 的稳定业务契约。Vue Flow 的 node/edge 对象、选择态、viewport、面板展开态都不是执行协议。草稿可以保存画布位置，但运行快照只取规范化定义。

```ts
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

interface WorkflowDefinition {
  schemaVersion: '1.0';
  workflowId: string;
  inputs: JsonSchema;
  outputs: JsonSchema;
  nodes: WorkflowNodeInstance[];
  edges: WorkflowEdge[];
  settings: {
    timeoutMs: number;
    maxSteps: number;
  };
}

interface WorkflowNodeInstance {
  id: string;
  type: string;
  definitionVersion: number;
  config: JsonValue;
}

interface WorkflowEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
}

interface WorkflowDraftDocument {
  workflowId: string;
  revision: number;
  definition: WorkflowDefinition;
  layout: Record<string, { x: number; y: number }>;
  viewport?: { x: number; y: number; zoom: number };
  updatedAt: string;
  updatedBy: string;
}
```

草稿保存通过 revision 或 ETag 乐观并发控制。保存冲突返回冲突版本信息，不允许静默的后写覆盖。画布位置可以随草稿保存但不参与 definitionHash。保存和运行时服务端重复校验。

### NodeDefinition 与注册器

NodeDefinition 是节点类型/版本的静态元数据，不是画布上的节点实例。definition schema 和端口元数据可以被 Web 与 API 读取；Executor 实现只注册在 Worker。

```ts
interface NodeDefinition {
  type: string;
  version: number;
  title: string;
  category: string;
  configSchemaVersion: number;
  configSchema: JsonSchema;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
  capabilities: Array<'llm' | 'http' | 'knowledge' | 'approval'>;
  defaultConfig: JsonValue;
}

interface PortDefinition {
  id: string;
  direction: 'input' | 'output';
  valueSchema: JsonSchema;
  required: boolean;
}

interface VariableRef {
  nodeId: string;
  outputPort: string;
  path: string[];
}
```

Web 本地 UI registry 将 NodeDefinition type/version 对应到本地 Vue SFC。Worker registry 将同一 type/version 对应到受控 Executor。未知节点、Executor 缺失、schema 版本不兼容均明确报错。密钥字段不是 Node config；节点只引用服务端的 modelProfileId/credentialRef。

### WorkflowRun、NodeRun、RunEvent

WorkflowRun 在提交时固化 WorkflowDefinition JSON 快照、schemaVersion、revision 和内容 hash；因此后续修改草稿不影响这次运行，也不要求 6A 的发布版本模块已经存在。

```ts
type WorkflowRunStatus =
  'queued' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'canceled';

type NodeRunStatus =
  'pending' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'skipped' | 'canceled';

interface WorkflowRun {
  id: string;
  workspaceId: string;
  workflowId: string;
  createdBy: string;
  status: WorkflowRunStatus;
  snapshotSchemaVersion: string;
  snapshotRevision: number;
  snapshotHash: string;
  definitionSnapshot: WorkflowDefinition;
  input: JsonValue;
  output?: JsonValue;
  nextEventSeq: number;
  idempotencyKey: string;
  startedAt?: string;
  finishedAt?: string;
}

interface NodeRun {
  id: string;
  workspaceId: string;
  runId: string;
  nodeId: string;
  attempt: number;
  status: NodeRunStatus;
  input?: JsonValue;
  output?: JsonValue;
  errorCode?: string;
  safeErrorMessage?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  usage?: { inputTokens?: number; outputTokens?: number; cost?: number; currency?: string };
}

interface RunEvent<TType extends string = string, TPayload = JsonValue> {
  protocolVersion: 1;
  runId: string;
  seq: number;
  type: TType;
  timestamp: string;
  nodeId?: string;
  payload: TPayload;
}
```

RunEvent type union includes run.queued, run.started, node.started, node.delta, node.completed, node.failed, node.skipped, approval.required, run.completed, run.failed and run.canceled. UTC timestamps and monotonically increasing seq are assigned by the server. The unique key is (runId, seq). Event payloads must be size-limited and redacted. High-frequency node.delta events are coalesced before persistence.

The first schema uses typed JSON/JSONB for definition and snapshots. Sensitive node values need per-role access controls, retention limits and redaction; they must not be duplicated into events by default. Provider usage/cost is recorded only when returned by the provider; unknown price stays unknown.

## 5. 执行模型和状态语义

1. Save: API checks workspace role, If-Match revision, WorkflowDefinition schema, NodeDefinition versions/configs, graph handles, variable refs and size limits. The browser performs the same user-facing checks for responsiveness.
2. Run create: API takes a transaction-scoped snapshot, hashes canonical JSON, validates it again, inserts WorkflowRun and a unique BullMQ job keyed by run ID. It returns runId promptly.
3. Execute: Worker loads that run's snapshot, compiles it into an ExecutionPlan with workflow-core, and dispatches ready nodes to registered executors. BullMQ schedules whole run jobs; workflow-core determines DAG dependency order and branch semantics.
4. Node state: before and after each executor, Worker persists NodeRun status and the corresponding RunEvent. A node attempt key is unique by runId/nodeId/attempt. Retrying a side-effect tool requires provider idempotency support or an explicit safe retry policy.
5. Condition/join: Condition has named true/false output ports. Inactive branch nodes become skipped. A join waits only for activated predecessor paths according to the declared rule; it must not deadlock waiting for an unselected branch. Fail-fast is the initial default; recovery/continue-on-error is explicit configuration in a later stage.
6. Cancel: authenticated cancel API marks the run canceled and forwards an AbortSignal/worker control. Completed external side effects cannot be rolled back. SSE disconnect only ends a subscriber.
7. Approval: later 4C stores a durable checkpoint and changes the run to waiting_approval, then releases the Worker. Approval resumes the same snapshot and checkpoint with an idempotent decision record.

Exactly-once execution of arbitrary external side effects cannot be promised. The design uses durable state, deterministic idempotency keys when supported, limited retry, and a visible unknown-outcome error when a crash makes the external result uncertain.

## 6. API 草案与事件传输

API contracts are proposals for later stages, not implemented endpoints.

| Endpoint                            | Method    | Contract goal                                         |
| ----------------------------------- | --------- | ----------------------------------------------------- |
| /api/workflows                      | GET/POST  | workspace-scoped workflow list/create                 |
| /api/workflows/:id/draft            | GET/PUT   | load/save draft with revision/ETag                    |
| /api/workflows/:id/validate         | POST      | server validation result with code/nodeId/path        |
| /api/workflows/:id/runs             | POST      | create immutable run snapshot; accept Idempotency-Key |
| /api/runs/:runId                    | GET       | authorized run state and snapshot metadata            |
| /api/runs/:runId/events             | GET (SSE) | live events and replay from Last-Event-ID or afterSeq |
| /api/runs/:runId/cancel             | POST      | request server-side cancellation                      |
| /api/approvals/:approvalId/decision | POST      | later HITL approve/reject checkpoint                  |

API checks both identity and workspace membership for every resource. Use HTTP-only secure session cookie or an explicit secure session design; apply CSRF protection if cookie auth is selected. SSE uses the same session authorization or short-lived scoped token; token choice is decided in 1B.

Durable RunEvent rows are the source of truth. SSE reads them after the requested seq, emits event id runId:seq, sends heartbeat comments, and ends after a terminal event. A client reconnect replays from its last seq and deduplicates (runId, seq). The initial implementation can poll the database for new rows; Redis pub/sub or PostgreSQL notifications may later wake readers but never replace replay from persistence. This avoids treating a transient pub/sub message as durable history.

## 7. 系统逻辑架构图

```mermaid
flowchart LR
  U[Developer / WebApp caller] --> WEB[apps/web<br/>Vue 3 + Vue Flow + Pinia]
  WEB -->|HTTPS REST / SSE| API[apps/api<br/>NestJS modular monolith]
  API --> AUTH[Auth + Workspace policy]
  API --> WF[Workflow / Draft / Version services]
  API --> RUN[Run / Event / Approval services]
  API --> DB[(PostgreSQL 18<br/>source of truth)]
  API --> Q[BullMQ queue producer]
  Q <--> REDIS[(Redis 6.2+)]
  REDIS --> WORKER[apps/worker<br/>Node.js consumer]
  WORKER --> CORE[workflow-core<br/>pure DAG planning]
  WORKER --> REG[Node executor registry]
  WORKER --> DB
  REG --> AI[Server-side ModelProvider]
  REG --> TOOLS[Allow-listed tools]
  REG --> RAG[Retrieval adapter]
  AI --> EXT[External model API]
  TOOLS --> EXT
  RAG --> PGV[PostgreSQL + pgvector]
  DB -->|durable events replay| API
  API -->|authorized SSE| WEB
```

## 8. 核心数据流图

```mermaid
flowchart TD
  A[Vue Flow canvas] --> B[Editor document + revision]
  B --> C[Client validation from shared contracts]
  C -->|save with If-Match| D[Nest API authorize + validate]
  D --> E[(WorkflowDraft in PostgreSQL)]
  E --> F[Create run request + idempotency key]
  F --> G[Canonical immutable definition snapshot + hash]
  G --> H[(WorkflowRun)]
  G --> I[BullMQ run job]
  I --> J[Worker loads snapshot]
  J --> K[workflow-core validates and builds ExecutionPlan]
  K --> L[registered node executor]
  L --> M[(NodeRun + append-only RunEvent)]
  M --> N[API checks scope and replays seq cursor]
  N --> O[SSE stream client deduplicates and updates inspector]
  M --> P[Trace view: inputs, outputs, timing, errors]
```

## 9. 工作流执行时序图

```mermaid
sequenceDiagram
  actor User
  participant Web as Vue Web
  participant API as NestJS API
  participant DB as PostgreSQL
  participant Q as BullMQ / Redis
  participant Worker as Node Worker
  participant Engine as workflow-core
  participant Provider as Model / Tool Provider

  User->>Web: Run workflow
  Web->>API: POST /workflows/:id/runs + Idempotency-Key
  API->>DB: authorize, validate, snapshot draft, insert run + run.queued
  API->>Q: enqueue job(runId)
  API-->>Web: 202 {runId, snapshotHash}
  Web->>API: GET /runs/:runId/events (SSE, authorized)
  Q-->>Worker: deliver job (at least once)
  Worker->>DB: load immutable snapshot
  Worker->>Engine: validate snapshot + compile plan
  Engine-->>Worker: next executable node
  Worker->>DB: persist node.started and event(seq)
  Worker->>Provider: invoke registered adapter
  Provider-->>Worker: result / usage / error
  Worker->>DB: persist node output/status and event(seq)
  Worker->>Engine: provide output; resolve branches/join
  DB-->>API: durable events after cursor
  API-->>Web: SSE event id runId:seq
  Web-->>User: update node state and trace
  Worker->>DB: persist terminal run state + terminal event
  API-->>Web: replay final event; close stream
```

## 10. 功能范围与优先级

| 优先级        | 包含项                                                                                                                                                                                                                         | 退出条件                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| P0 核心可演示 | 0A–3E：工程骨架、登录/workspace、Workflow CRUD、Vue Flow 编辑器、节点 registry/表单、变量与图校验、保存/撤销、纯 DAG 引擎、BullMQ Worker、Mock 与一个 OpenAI-compatible Provider、持久化 Run/NodeRun/RunEvent、SSE、调试和取消 | 完成真实 Start → Template → LLM → End；草稿变更不改运行快照；重连不丢事件；节点输入输出可追踪 |
| P1 产品线     | 4A–5C、6A–6C、7A–7D：安全 HTTP 工具、Agent 工具循环、审批、聊天工作台、文档上传/解析/向量检索/引用、不可变发布版本、WebApp、真实分析、性能测试、安全加固和部署交付                                                             | 文档问答可核验来源；工具调用可控；发布快照可调用；数据指标来自真实 runs                       |
| P2 可延期     | 6D MCP server 管理；更多集成/触发器；高级分析和更大规模部署                                                                                                                                                                    | 只有经过真实 MCP server 集成及负向权限/重试验证后才宣称支持 MCP                               |
| 明确不做      | 任意脚本/系统命令执行、未经隔离的终端、未确认生产部署、多租户计费平台、早期多人实时协作、完整 n8n/Dify 复刻                                                                                                                    | 如需求变化须另行评估安全、成本、架构和路线图                                                  |

## 11. 高风险问题与验证策略

| 风险                                | 设计控制                                                                                    | 必须留下的验证证据                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 编辑模型和运行协议耦合              | workflow-schema 与画布 layout 分离；运行只接受规范 definition                               | 保存/刷新/运行快照 round-trip；VueFlow 字段不进入执行器              |
| 图校验遗漏坏端口、环或分支 join     | workflow-core 纯算法；服务端运行前重新验证；明确 true/false/skip/join                       | 至少 15 组拓扑/端口/变量负向用例，后续增加执行分支用例               |
| 草稿被并发覆盖或运行读到新草稿      | revision/ETag；事务快照与 hash；Run 不动态加载 draft                                        | 两标签冲突；运行中改 draft，旧 run hash 和输出保持一致               |
| Worker at-least-once 导致副作用重复 | run/node attempt 唯一键、有限重试、工具幂等键；副作用默认不自动重试                         | 模拟 Worker 在调用前/调用后崩溃；验证 uncertain outcome 可见         |
| SSE 断线丢事件或错误重启            | event seq、DB durable log、Last-Event-ID、客户端去重                                        | 任意 UTF-8 chunk 切分、重复 seq、断线/恢复、历史缺口测试             |
| workspace IDOR                      | 所有 DB access 从授权 workspace context 过滤；服务端 RBAC                                   | 两 workspace 双账号集成用例覆盖 draft/run/event/file/credential      |
| API key/Prompt 泄漏                 | 密钥只在 API/Worker；密文或 secret manager；event/error/log 输出 allowlist 脱敏             | 伪造密钥 canary 的日志、异常、SSE 和 DB 投影检查                     |
| HTTP SSRF/重定向/DNS rebinding      | HTTPS allowlist、解析并拒绝私网/IP literal/metadata、每次 redirect 重新验证、超时和响应上限 | localhost、IPv6 loopback、私网、metadata、重定向和 DNS 变化负向用例  |
| pgvector 维度与 provider 变更       | 把 provider/model/dimension/version 纳入 embedding 索引定义；重建走新索引版本               | PG18 + 选定 pgvector image 迁移、相似度、重试不重复 chunk            |
| 大图和事件流阻塞 UI/Worker          | 测量后引入 shallowRef、不变量更新、事件批量刷新、日志分页                                   | 固定 100 nodes/150 edges、1000 events 数据集；保留设备和实测原始数据 |

测试按包与风险分层：workflow-schema/node-contracts 单测；workflow-core 图算法/变量/分支状态机单测；stream-client 分帧/恢复单测；API/Worker + PostgreSQL/Redis 集成测试；Playwright 主路径 E2E；性能和安全负向测试。阶段 0A 不执行测试或安装依赖。

## 12. 当前技术兼容核验（截至 2026-11-23）

以下结论来自当日可访问的官方项目文档/仓库。它们是选型依据，不是本机集成测试结果。

| 技术           | 官方信息与结论                                                                                                                                                                                                                                                                                                                                                  | 对本机/本项目的决定                                                                                                                                                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vue Flow       | 官方 Quick Start 当前使用 @xyflow/vue；每个节点必须唯一 ID，nodes/edges 建议 shallowRef；该库只支持 Vue 3。仓库要求 Node 20+、pnpm 9+，官网展示 2.0.0。[Quick Start](https://vueflow.dev/learn) [官方仓库](https://github.com/bcakmakoglu/vue-flow)                                                                                                             | 固定 Vue 3 + TypeScript + @xyflow/vue；本机 Node 24.18.0、pnpm 10.30.3 达到其基础要求。0B 实际安装/peer 依赖时确认 Vue 与插件矩阵。                                                                                                                                                              |
| NestJS         | 官方 v12 应用兼容表列出 Node 20.19+ 或 Node 22.12+（22.x）；v12 CLI generator 则要求 22.22.3+、24.15+ 或 26+。应用兼容表没有单独列出 Node 24；模块生态插件仍需各自核对 peerDependencies。[版本兼容表](https://docs.nestjs.com/faq/versions) [v12 Migration Guide](https://docs.nestjs.com/migration-guide)                                                      | 0B 固定 NestJS 12.6.0 核心包并在 Node 24.18.0 实测编译、NestFactory bootstrap、自动 HTTP 测试和 GET /api/health HTTP 200；因此本项目当前开发基线锁定 Node 24.18.x。实测范围是当前核心包与 API 骨架，不外推到后续插件或生产平台；默认端口 3000 被其他本机服务占用，手工 HTTP 请求使用 PORT=3100。 |
| BullMQ         | 官方当前默认 Redis backend 要求 Redis 6.2+；官方也支持 PostgreSQL 13+ backend。Redis 模式生产建议持久化、noeviction、优雅关闭和可观测告警。[BullMQ](https://docs.bullmq.io/) [生产指南](https://docs.bullmq.io/guide/going-to-production)                                                                                                                       | 按既定设计使用 Redis 6.2+ 和 BullMQ；Redis 仅调度作业，DAG 语义属于 workflow-core。Docker/Redis 当前不可用，0C/3B 必须实测 Worker 重启、重试和持久化。                                                                                                                                           |
| Prisma ORM     | 官方 release status 将 ORM 8 标为 release candidate，且 API/功能仍在变化；ORM 7 仍受支持。ORM 7 官方 system requirements 为 Node 20.19、22.12 或 24.0+，TypeScript 5.4+。[Release status](https://www.prisma.io/docs/orm/release-status) [ORM 7 extensions](https://www.prisma.io/docs/orm/v7/prisma-schema/postgresql-extensions)                              | 基线用 GA Prisma ORM 7；Node 24.18 满足 ORM 7 要求，且 Nest 12.6.0 与 Node 24.18 的本项目基础 API 实测通过。ORM 8 GA 后再单独评估迁移，不在 0B 引入数据库依赖。                                                                                                                                  |
| PostgreSQL     | PostgreSQL 官方版本政策每个 major 支持 5 年。截至 2026-11-23，18 受支持至 2030-11-14；19 于 2026-11-19 首发，仅发布数日。[版本支持政策](https://www.postgresql.org/support/versioning/)                                                                                                                                                                         | 选 PostgreSQL 18 作为开发/CI 主版本；19 太新，待 ORM/pgvector 镜像验证后再考虑。                                                                                                                                                                                                                 |
| pgvector       | pgvector 官方仓库当前版本为 0.8.7，文档支持 PostgreSQL 13+，提供精确与近似近邻搜索；其官方镜像列表包含 pg18。Prisma ORM 7 需自定义 migration 启用 extension，VECTOR 这类自定义类型走 Unsupported 与 SQL。[pgvector](https://github.com/pgvector/pgvector) [Prisma ORM 7 extension guide](https://www.prisma.io/docs/orm/v7/prisma-schema/postgresql-extensions) | PostgreSQL 18 + pgvector 0.8.7 候选；5B 用迁移 + repository 封装的参数化 SQL 验证。TypedSQL 在 Prisma 7 仍为 Preview，先不将它作为基线。                                                                                                                                                         |
| pnpm workspace | pnpm 官方 workspace 可用于单仓库包依赖链接；本机 pnpm 10.30.3 可执行。[Workspace docs](https://pnpm.io/workspaces)                                                                                                                                                                                                                                              | 0B 使用 pnpm workspace，不启用多仓库/微服务构建系统。Node 包版本、pnpm 版本与 lockfile 在 0B 固定。                                                                                                                                                                                              |

## 13. 阶段 0A/0B/0C 环境核验更新

- 当前工作目录没有 Git 仓库标记、业务 package.json、AGENTS.md、已验收报告或工程目录，只有阶段手册。Git status 返回 128（not a git repository）。
- 本机可用：Node.js v24.18.0、pnpm 10.30.3、npm 11.16.0、Git 2.53.0.windows.1。
- 未检测到 Docker CLI、docker-compose、psql、redis-cli 或 redis-server；Docker service 也未检测到。因此没有执行数据库、Redis、容器或运行时兼容测试。
- 以上“无 Git/无工程文件/未安装依赖/未运行构建”的描述是 0A 当时状态。0B 已在目标目录初始化本地 Git、创建 pnpm workspace，并完成安装、lint/typecheck/test/build 和 Web/API/Worker 最小运行验证；逐项证据见 docs/progress/0B.md。
- 0C 再次检查未发现 Docker CLI、Docker Desktop 可执行文件、PostgreSQL/Redis 服务或默认端口监听；因此写入了 compose、schema、迁移及集成用例，但没有声称容器/数据库/Redis 集成通过。0C 报告记录逐条阻塞项。
- 0C 增加 `packages/database` 作为 API 与未来 Worker 共用的 Prisma 访问边界。数据库迁移启用 vector 扩展，并以唯一约束 `(runId, seq)`、WorkflowVersion 不可变 trigger 和 RunEvent 追加写入 trigger 保证运行历史语义；必须在 Docker/PostgreSQL 实际启动后验收。

## 14. 官方资料索引

- n8n：[Architecture/AGENTS](https://github.com/n8n-io/n8n/blob/master/AGENTS.md)、[frontend boundaries](https://github.com/n8n-io/n8n/blob/master/packages/frontend/AGENTS.md)、[node contract](https://github.com/n8n-io/n8n/blob/master/packages/nodes-base/AGENTS.md)、[workflow interfaces](https://github.com/n8n-io/n8n/blob/master/packages/workflow/src/interfaces.ts)、[execution engine](https://github.com/n8n-io/n8n/blob/master/packages/core/src/execution-engine/workflow-execute.ts)
- Dify：[workflow entry and event adapter](https://github.com/langgenius/dify/blob/main/api/core/workflow/workflow_entry.py)、[LLM node config types](https://github.com/langgenius/dify/blob/main/web/app/components/workflow/nodes/llm/types.ts)、[workflow variable dependencies](https://github.com/langgenius/dify/blob/main/web/app/components/workflow/hooks/use-workflow.ts)
- Vue Flow：[Quick Start](https://vueflow.dev/learn)
- NestJS：[version compatibility](https://docs.nestjs.com/faq/versions)、[migration guide](https://docs.nestjs.com/migration-guide)
- BullMQ：[current requirements and backend overview](https://docs.bullmq.io/)、[production guidance](https://docs.bullmq.io/guide/going-to-production)
- Prisma：[release status](https://www.prisma.io/docs/orm/release-status)、[ORM 7 PostgreSQL extensions](https://www.prisma.io/docs/orm/v7/prisma-schema/postgresql-extensions)
- PostgreSQL：[version support policy](https://www.postgresql.org/support/versioning/)
- pgvector：[upstream README and release notes](https://github.com/pgvector/pgvector)
