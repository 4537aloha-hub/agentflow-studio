# AgentFlow Studio — Codex 32 阶段实施手册

> 版本：2026-11-23 · 用途：交给 Codex 分阶段实施（单人、Vue3 + TypeScript 前端重度）
>
> 原则：**每次只执行一个阶段，写报告，人工验收，通过后才进行下一阶段。** 这是一份目标规划，不代表功能已完成。

## 0. 项目定位与验收目标

AgentFlow Studio 是一套面向开发者的 AI Agent 可视化工作流平台，提供工作流编排、变量系统、运行引擎、Agent 工具调用、RAG、调试回放、应用发布、分析监控。核心竞争力是前端复杂工程：画布交互、类型驱动节点、历史命令、流式事件同步和运行可观测性。

**必须可演示的端到端业务链路**：创建工作流 → 拖拽 Start/Template/LLM/Condition/End 节点 → 变量与连线校验 → 保存草稿 → 真实执行（使用用户自己的 API Key 或受控模拟提供者）→ SSE 观察节点状态 → 查看运行历史与节点输入输出 → 固定版本发布 → WebApp 调用。高级链路：文档上传→解析切分→检索→引用→Agent 工具调用→人工审批。

### 固定技术边界（阶段 0A 仅核验兼容性，不擅自替换）

- 前端：Vue3 + TypeScript + Vite + Pinia + Vue Router + Element Plus + SCSS + `@xyflow/vue`；TanStack Query Vue（按需用于服务端状态）。
- API：NestJS + TypeScript + PostgreSQL + ORM（优先 Prisma，版本及 pgvector 方案需在 0A 查官方文档后确认）。
- 异步：独立 Node.js Worker + BullMQ + Redis（BullMQ 负责作业，不取代工作流 DAG 执行器）。
- AI：服务端模型适配层，至少支持一个 OpenAI-compatible 的真实 provider 与可重复的 Mock provider；模型密钥**不得进入浏览器**。
- RAG：PostgreSQL + pgvector；文件存储先本地开发方案，保留 S3 接口扩展点。
- 工程：pnpm workspace、ESLint、Prettier、TS strict、Vitest、Playwright、Docker Compose、GitHub Actions（最后阶段启用）。
- 不做：全功能 n8n/Dify 复刻、任意脚本执行节点、未经隔离的终端能力、未经确认的生产部署、多租户计费平台、前期多人实时协同。

### 仓库目标布局（按需创建，不一次性生成所有空壳）

```text
agentflow-studio/
├── apps/
│   ├── web/src/{app,layouts,features,components,router,stores,api,styles}/
│   ├── api/src/{modules,common,database}/
│   └── worker/src/{queues,workflow,executors,agent,events,ingestion}/
├── packages/
│   ├── workflow-schema/       # WorkflowDefinition + NodeConfig 的共享类型、版本化 schema
│   ├── workflow-core/         # 无 IO 的图算法、变量解析/校验
│   ├── node-contracts/        # 节点类型元数据、端口、参数约束
│   ├── event-protocol/        # RunEvent discriminated union + 事件协议
│   ├── stream-client/         # 与 Vue 解耦的 SSE 解析和消费 SDK
│   └── shared-utils/
├── infrastructure/{docker,nginx,monitoring}/
├── tests/{integration,e2e,performance}/
├── docs/{architecture,decisions,progress,api,testing,delivery}/
├── AGENTS.md
├── pnpm-workspace.yaml
└── package.json
```

### 决定项目可信度的全局不变量

1. **编辑与执行解耦：** 草稿可变，运行绑定不可变快照；运行中修改草稿不影响当前任务。
2. **类型一致：** 前后端共享版本化 Node/Workflow/Event 类型；真正的权限、工具调用、模型密钥校验在服务端。
3. **图合法性：** 非法环、坏端口、未知节点、缺失变量不能执行；运行时仍重新验证。
4. **事件可追溯：** RunEvent 有 runId、递增 seq、type、timestamp，关键事件持久化；SSE 客户端去重/处理断开，恢复不代表重启运行。
5. **任务可恢复：** Worker 异常不能无条件重复调用外部工具；任务、节点、审批状态应有明确的幂等策略。
6. **数据真实：** 允许 mock 帮助早期联调，但每个 mock 明确标注，发布演示需至少验证一条真实模型调用链路。
7. **安全默认：** 敏感信息脱敏，HTTP/MCP 工具 URL 白名单、超时、速率限制、SSRF 防护、权限检查；不实现自由执行任意代码。
8. **阶段完成凭证：** 代码、最小测试、实测日志、手工步骤、阶段报告；没有证据不得写“通过”。

## 1. 使用 Codex 的固定流程

1. 新建空仓库，打开仓库根目录作为 Codex 工作区。
2. 首先向 Codex 发送下面的【总控提示词】，它只建立协作规范，不授权大规模施工。
3. 按表中顺序复制一个【阶段提示词】给 Codex；一次仅执行一个，不提前跑下一阶段。
4. 执行完成后阅读 `docs/progress/<阶段ID>.md`、检查 Git diff、执行手动验收，反馈“阶段 XX 验收通过/不通过，具体问题...”。
5. 若不通过，继续用当前阶段的纠错提示词，直到通过；不要为了赶进度直接进入下一阶段。
6. 建议每个阶段验收通过后自行 Git commit；Codex 不得擅自 push、reset、清库、删除文件或泄露密钥。

### 可以首先复制给 Codex 的【总控提示词】

```text
你是 AgentFlow Studio 项目的资深前端架构师、Node.js 后端工程师和测试工程师。
这是一个面向前端校招展示的、真正能够执行 AI Agent 工作流的完整产品；请按 docs 中的阶段清单渐进式开发，不要一次性完成全部功能。

固定栈：Vue3 + TypeScript + Vite + Pinia + Element Plus + Vue Flow；NestJS + PostgreSQL + Redis + BullMQ；pnpm Monorepo；Vitest + Playwright；AI provider 服务端适配。

全局执行要求：
1. 每次只完成我明确指定的一个阶段。先检查现有仓库、AGENTS.md、该阶段依赖和已验收的实现；尽量复用已有模块，不要重写已经可用的代码。
2. 保留既有功能、命名和结构；禁止擅自升级主要依赖、迁移数据库、切换框架、删除用户文件、重置数据或修改其他阶段的功能。遇到必要的架构取舍，记录 ADR，选择兼容且可回滚的最小方案。
3. 不凭空编造业务数据、测试输出、模型调用效果、Git 结果或性能指标；没有真实密钥时以明确标注的 MockProvider 完成本阶段可测部分，并给出接入真实模型的方法。
4. 工作流草稿与运行快照隔离；前后端共享类型与协议；校验必须在服务端再执行一次；密钥只存后端；对用户输入严格校验与鉴权。
5. 每个阶段要有可运行的最小垂直切片，不得用 TODO/空函数/纯静态 UI 冒充已完成业务。实现必须包含对应的测试或可复现验收脚本。
6. 实际执行适用的 lint、typecheck、test、build；无法执行必须解释原因，不能把“未运行”写成“已通过”。不允许以忽略 TypeScript 错误、跳过测试等方式交差。
7. 每阶段生成 docs/progress/<阶段ID>.md，至少含：阶段目标、实现清单、主要文件、数据库/API/事件契约变化、实际测试命令和结果、手工验收步骤、已知问题、下阶段依赖。
8. 阶段完成后停止，不允许自动执行下一个阶段。最后在回复中使用“阶段 XX：已实现 / 测试通过情况 / 待我人工验收”，然后等待我的下一条消息。
9. 代码与注释采用有意义的命名；核心算法和协议必须可读、可测；不要为了增加项目体量而创建空模块或过度抽象。
10. 如本阶段受外部服务/密钥/平台限制，请明确列出阻塞点和可本地验证的范围，不得伪称全链路完成。

现在不要开始任何阶段，先回复你理解的执行规则和需要检查的现有项目状态；等我发阶段 0A。
```

## 2. 总览与阶段门槛

| 里程碑    | 阶段  | 核心完成物                                     | 阶段门槛                        |
| --------- | ----- | ---------------------------------------------- | ------------------------------- |
| M0 基础   | 0A–0C | 架构说明、可运行 Monorepo、数据库连接          | 安装/类型检查/服务健康检查通过  |
| M1 平台   | 1A–1C | 控制台、账号与工作空间、工作流 CRUD            | 多账号权限隔离、CRUD 真实持久化 |
| M2 编辑器 | 2A–2F | Vue Flow 画布、节点注册、变量/图校验、历史保存 | 流程刷新后不丢、非法图被拒绝    |
| M3 执行   | 3A–3E | DAG 引擎、队列、真实 LLM、事件流、调试器       | 一条真实工作流可运行并追踪      |
| M4 Agent  | 4A–4D | HTTP 工具、Agent 循环、审批、聊天工作台        | 工具调用可控、审批可靠恢复      |
| M5 RAG    | 5A–5C | 文档导入、向量检索、来源定位                   | 能基于真实上传文档回答且溯源    |
| M6 发布   | 6A–6D | 版本、WebApp 发布、分析、可选 MCP              | 发布版本可运行，指标有来源      |
| M7 交付   | 7A–7D | 性能数据、测试、加固、部署、演示               | 新环境可复现完整演示链路        |

## 3. 每阶段可直接复制的 Codex 提示词

说明：每个阶段包含「阶段范围」「实施要求」「验收标准」；把对应的代码块整段发送给 Codex 即可，公共规则以仓库 `AGENTS.md` 和前述总控提示词为准。

### 阶段 0A：架构调研与需求冻结

**所属里程碑：** M0 / 基础设施

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 0A：架构调研与需求冻结】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 只读检查当前仓库（如为空则按空仓库处理）以及本机 Node、pnpm、Docker 环境，不安装依赖、不开始写业务代码。
2. 根据 n8n 的 Vue 编辑器模块边界、Dify 的工作流分层思想，给出本项目模块边界、用户角色、核心业务流程、MVP 与扩展功能清单。
3. 设计 WorkflowDefinition、NodeDefinition、WorkflowRun、RunEvent、NodeRun、审批等概念及状态图，绘制 Mermaid 逻辑架构与主要事件时序图。
4. 核实拟采用依赖的当前官方文档和兼容矩阵，尤其 Prisma/pgvector、Vue Flow、NestJS、BullMQ；提供 ADR 与风险登记。

本阶段验收标准：
1. 仅提交 docs/architecture/architecture.md、docs/decisions/、docs/roadmap.md、docs/progress/0A.md；没有运行功能时禁止声称通过了运行测试。
2. 列出四个核心业务示例和最小端到端演示路径；明确哪些节点先做、哪些功能延期。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/0A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 仅提交 docs/architecture/architecture.md、docs/decisions/、docs/roadmap.md、docs/progress/0A.md；没有运行功能时禁止声称通过了运行测试。

---

### 阶段 0B：Monorepo 初始化与工程规范

**所属里程碑：** M0 / 基础设施

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 0B：Monorepo 初始化与工程规范】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 按照 0A ADR 初始化 pnpm workspace，创建 apps/web、apps/api、apps/worker 和最小共享包；暂不创建全部业务功能目录。
2. Vue3 + TS + Vite 入口、NestJS 健康检查、Worker 空闲启动入口；根级统一 lint/typecheck/test/build 脚本与严格 TS 配置。
3. 配置 ESLint/Prettier、.editorconfig、.env.example、.gitignore、AGENTS.md（写入总控规范）、Vitest smoke test。
4. 不能虚构已安装工具版本，若端口冲突报告实际情况。

本阶段验收标准：
1. pnpm install、pnpm lint、pnpm typecheck、pnpm test、pnpm build（按项目实际脚本）有真实结果；web 能访问，API /health 返回正常，worker 能干净启动/退出。
2. 写 docs/progress/0B.md 和 README 启动命令，不涉及数据库迁移。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/0B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** pnpm install、pnpm lint、pnpm typecheck、pnpm test、pnpm build（按项目实际脚本）有真实结果；web 能访问，API /health 返回正常，worker 能干净启动/退出。

---

### 阶段 0C：数据库与本地基础设施

**所属里程碑：** M0 / 基础设施

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 0C：数据库与本地基础设施】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 使用 Docker Compose 启动 PostgreSQL、Redis（仅开发环境），完成数据库连接和健康检查；建立迁移流程。
2. 创建 User、Workspace、Membership、Application、Workflow、WorkflowDraft、WorkflowVersion、WorkflowRun、NodeRun、RunEvent 的最小数据模型，后期按阶段扩展字段。
3. 使用 ORM 定义唯一键、外键、索引、时间戳和 workspaceId 隔离字段，测试迁移和种子数据；种子只允许无敏感演示账户。
4. 提供持久化仓储接口与测试；暂不实现队列执行。

本阶段验收标准：
1. 数据库可启动/重启；迁移可从空数据库成功执行；API 健康检查包含 DB/Redis 连接态。
2. 不得重置已有用户数据；写清迁移命令与回滚限制。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/0C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 数据库可启动/重启；迁移可从空数据库成功执行；API 健康检查包含 DB/Redis 连接态。

---

### 阶段 1A：控制台框架与设计系统

**所属里程碑：** M1 / 平台基础

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 1A：控制台框架与设计系统】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 构建登录页占位入口（不虚构已鉴权）、控制台 Dashboard、应用列表、工作流列表、知识库/设置等导航页面的真实路由骨架。
2. 定义统一 CSS token、浅色主题、布局、侧边栏、顶栏、空态/加载/错误组件、统一提示反馈；保证桌面端适配和基本键盘可用性。
3. 前后端请求封装、错误类型和全局错误边界；占位模块必须明确标注“尚未实现”，不能用假统计装作真实。

本阶段验收标准：
1. 路由能正确切换；刷新深层路由无 404；布局在常见桌面宽度正常；前端 TypeScript/build 通过。
2. 截图可作为手工验收材料，写 docs/progress/1A.md。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/1A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 路由能正确切换；刷新深层路由无 404；布局在常见桌面宽度正常；前端 TypeScript/build 通过。

---

### 阶段 1B：认证、工作空间与权限隔离

**所属里程碑：** M1 / 平台基础

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 1B：认证、工作空间与权限隔离】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现注册/登录/退出、会话保持、当前用户接口与用户信息页面；安全地使用 httpOnly Cookie 或经论证的会话机制。
2. 实现 Workspace、Membership 与至少 owner/editor/viewer 三级角色，服务端按资源 workspaceId 验权，禁止只靠隐藏前端按钮。
3. 前端路由守卫、无权限页面、401 处理、会话失效跳转；设计 CSRF、速率限制和密码哈希方案。

本阶段验收标准：
1. 两个测试账号不能互相读写工作流；viewer 不可保存编辑；退出后受保护接口拒绝访问。
2. 单元/集成测试验证越权与无效登录，不记录真实密码或 Token。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/1B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 两个测试账号不能互相读写工作流；viewer 不可保存编辑；退出后受保护接口拒绝访问。

---

### 阶段 1C：应用与工作流 CRUD

**所属里程碑：** M1 / 平台基础

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 1C：应用与工作流 CRUD】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 建立 Application、Workflow 列表与详情 REST API，实现分页、搜索、过滤、创建、重命名、复制、归档/删除。
2. 前端实现应用创建页、工作流列表页及空态、错误态、加载态，配置 API 统一类型与服务端状态缓存策略。
3. 保存最小初始 WorkflowDraft（至少 Start → End）；区分“草稿不存在”与“草稿为空”。

本阶段验收标准：
1. 真实数据库持久化、刷新后记录仍在；跨工作空间无权访问；列表搜索和复制可用。
2. 完成前端至少一条 CRUD E2E 流程。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/1C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 真实数据库持久化、刷新后记录仍在；跨工作空间无权访问；列表搜索和复制可用。

---

### 阶段 2A：Vue Flow 编辑画布基础

**所属里程碑：** M2 / 工作流编辑器

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 2A：Vue Flow 编辑画布基础】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 建立独立编辑器路由和三栏布局：节点面板 / 画布 / 属性区；基于 @xyflow/vue 支持拖拽创建节点、连线、移动、缩放、框选和删除。
2. 节点与边使用正确 TS 类型，规范唯一 ID、sourceHandle、targetHandle；画布数据与 UI 选择态分离。
3. 实现 MiniMap/Controls/Background，检查深层状态响应式与性能；不允许把单页写成数千行组件。

本阶段验收标准：
1. 可拖入节点并创建多条有效连线；缩放/选择/删除稳定，刷新前的编辑数据能够被取出。
2. 此阶段可用本地草稿，真实后端保存留到 2F。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/2A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 可拖入节点并创建多条有效连线；缩放/选择/删除稳定，刷新前的编辑数据能够被取出。

---

### 阶段 2B：可扩展节点注册与基础节点组件

**所属里程碑：** M2 / 工作流编辑器

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 2B：可扩展节点注册与基础节点组件】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 定义 NodeDefinition/NodeRegistry 和节点端口契约，以节点类型驱动 palette、节点卡片、初始配置和能力标识。
2. 实现 Start、Template、LLM、Condition、End 五种自定义节点的视觉结构和 TS 配置，不要在节点内部执行模型。
3. 节点配置与展示组件解耦；未知节点类型提供明确错误展示，不崩溃。

本阶段验收标准：
1. 新增加一个受控示例节点无需修改画布核心；五类节点能创建、选择并展示不同端口。
2. 注册器测试覆盖重复 type、未知 type、缺失默认配置。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/2B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 新增加一个受控示例节点无需修改画布核心；五类节点能创建、选择并展示不同端口。

---

### 阶段 2C：Schema 驱动节点参数面板

**所属里程碑：** M2 / 工作流编辑器

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 2C：Schema 驱动节点参数面板】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 根据共享节点参数 Schema 与 Zod 类型约束，实现节点通用属性表单、类型化字段与校验错误提示。
2. 针对 LLM 实现模型选择、Prompt 模板、温度/Token 上限等配置；Condition 配置表达式规则，Template 配置字符串模板。
3. 统一保存语义：本地编辑、字段校验、恢复默认值、非法参数禁止提交；避免修改 Vue Flow node.data 内部未跟踪的引用。

本阶段验收标准：
1. 所有字段有正确 TS 类型；错误定位到具体字段；切换节点不会丢失未保存的合法配置。
2. 单元测试覆盖必填、枚举、范围、未知字段。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/2C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 所有字段有正确 TS 类型；错误定位到具体字段；切换节点不会丢失未保存的合法配置。

---

### 阶段 2D：变量引用与类型推导系统

**所属里程碑：** M2 / 工作流编辑器

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 2D：变量引用与类型推导系统】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 设计变量引用格式（例如 {{nodeId.output.field}}）、变量作用域、输入输出端口类型及访问上游合法性。
2. 实现节点表单中的变量选择器、搜索、插入、提示与静态检查；禁止引用下游或不存在的输出。
3. 变量解析核心放 workflow-core 纯函数包；前端可预览类型与来源，服务端将来复用相同约束。

本阶段验收标准：
1. 可以将 Start 输入传给 Template/LLM；删除上游节点后显示断裂变量引用。
2. 测试字符串模板、可选字段、数组/对象引用、非法/跨分支引用。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/2D.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 可以将 Start 输入传给 Template/LLM；删除上游节点后显示断裂变量引用。

---

### 阶段 2E：DAG 图校验与条件分支语义

**所属里程碑：** M2 / 工作流编辑器

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 2E：DAG 图校验与条件分支语义】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现建图、DFS 环检测、拓扑排序、可达性和连线合法性校验；给出错误码/节点定位。
2. 明确定义 Condition 的 true/false 分支、跳过节点、分支汇合、多个上游依赖的触发条件及失败传播策略。
3. 建立至少 15 组固定图算法测试（线性、分支、汇合、环、孤立、缺失端口、重复边等）。

本阶段验收标准：
1. 拖线时拒绝非法环，整图校验可定位错误；拓扑顺序满足依赖。
2. 同一份 workflow-core 算法在 Node 环境可运行，避免只在浏览器中验证。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/2E.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 拖线时拒绝非法环，整图校验可定位错误；拓扑顺序满足依赖。

---

### 阶段 2F：命令栈、撤销重做与草稿自动保存

**所属里程碑：** M2 / 工作流编辑器

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 2F：命令栈、撤销重做与草稿自动保存】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现 add/move/delete/connect/update-config 等领域命令和 Undo/Redo；连续拖动合并为单个撤销动作。
2. 建立草稿持久化 API 与前端防抖自动保存；使用 revision/ETag 进行乐观并发控制，处理保存冲突、失败重试与未保存提示。
3. 实现画布初始化恢复、未保存离开确认和轻量本地草稿兜底；区分编辑历史与已发布版本。

本阶段验收标准：
1. 保存后刷新图与配置保持一致；多次撤销/重做正确；模拟网络失败不会静默丢数据。
2. 两个标签并发编辑时产生可解释的冲突反馈，不能后写无提示覆盖。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/2F.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 保存后刷新图与配置保持一致；多次撤销/重做正确；模拟网络失败不会静默丢数据。

---

### 阶段 3A：纯工作流执行核心

**所属里程碑：** M3 / 执行系统

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 3A：纯工作流执行核心】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 在 workflow-core/engine 建立 WorkflowDefinition → ExecutionPlan 转换，复用阶段 2E 图校验。
2. 定义节点执行器接口、运行上下文、变量映射、分支 skip/join/失败语义、取消信号与执行状态机。
3. 先使用纯内存、无 LLM 的 Start/Template/Condition/End 执行器跑通真实数据传递，记录节点输入/输出。

本阶段验收标准：
1. 输入数据经过多个节点输出正确；条件分支只执行选中的路径；坏图不能执行。
2. 至少 10 个执行语义测试覆盖跳过、汇合、失败和取消；不引入外部任务队列。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/3A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 输入数据经过多个节点输出正确；条件分支只执行选中的路径；坏图不能执行。

---

### 阶段 3B：运行 API、BullMQ 和 Worker

**所属里程碑：** M3 / 执行系统

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 3B：运行 API、BullMQ 和 Worker】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 新增 POST /api/workflows/:id/runs、GET /api/runs/:id 等接口；在创建运行时固定 workflow 版本/快照及请求者权限。
2. Worker 接入 BullMQ 处理运行任务、持久化 WorkflowRun/NodeRun；API 和 Worker 分离，状态终结可追溯。
3. 定义 jobId 幂等键、有限重试、状态恢复和 NodeRun 唯一约束；避免队列重试时重复副作用。

本阶段验收标准：
1. 在 API 发起运行后，Worker 实际执行且数据库记录完整；重启 API 不丢正在队列中的运行。
2. 拒绝无权限用户读取运行；不要误把 BullMQ FlowProducer 当作全部 DAG 调度器。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/3B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 在 API 发起运行后，Worker 实际执行且数据库记录完整；重启 API 不丢正在队列中的运行。

---

### 阶段 3C：模型配置与真实 LLM 节点

**所属里程碑：** M3 / 执行系统

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 3C：模型配置与真实 LLM 节点】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现 ModelProvider 接口、MockProvider（可预测）和至少一个 OpenAI-compatible 真正适配器；密钥只在后端加密存储或通过安全环境注入。
2. 实现模型配置页和受控连接测试；LLM 节点支持 Prompt 变量、响应输出、超时、错误分类和模型参数约束。
3. 明确 token/cost 仅统计供应商真实返回的 usage；无法确认成本时标记 unknown，绝不编造。

本阶段验收标准：
1. MockProvider 的端到端测试通过；如有用户提供 API Key，使用实际模型测试 Start→LLM→End。
2. 无密钥时如实报告真模型链路未验收，不得在日志打印密钥。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/3C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** MockProvider 的端到端测试通过；如有用户提供 API Key，使用实际模型测试 Start→LLM→End。

---

### 阶段 3D：SSE 事件协议与 Vue 流式展示

**所属里程碑：** M3 / 执行系统

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 3D：SSE 事件协议与 Vue 流式展示】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 定义 versioned RunEvent：runId、seq、type、timestamp、nodeId?、payload，包含 run.started/node.started/node.delta/node.completed/node.failed/run.completed 等事件。
2. 服务端先持久化关键事件，再向认证用户提供 SSE 增量订阅；明确 Last-Event-ID 或 sinceSeq 恢复策略和历史缺口处理。
3. 建立 packages/stream-client，基于 fetch + ReadableStream 正确解析 UTF-8 跨 chunk、SSE 多行 data、注释行、消息边界、断流及取消；前端批量刷新状态。

本阶段验收标准：
1. 模拟 chunk 任意拆分、重复事件、网络断开和重连，文本与状态不丢不重复。
2. 事件认证与租户隔离通过；运行中的草稿修改不会改变本次 Run。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/3D.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 模拟 chunk 任意拆分、重复事件、网络断开和重连，文本与状态不丢不重复。

---

### 阶段 3E：执行调试中心与取消/恢复

**所属里程碑：** M3 / 执行系统

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 3E：执行调试中心与取消/恢复】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 开发 run-inspector：执行时间线、节点输入输出、错误信息、耗时、事件日志、只读画布状态覆盖。
2. 实现运行取消 API；定义取消是“停止后续副作用”而不是假装可以撤回已发生的外部操作。
3. 实现运行快照查询、事件回放和浏览器刷新后的状态重建；对失败/取消/成功终态做一致性校验。

本阶段验收标准：
1. 同一执行在刷新前后节点状态一致；取消后不继续调度后续节点；失败节点有可定位原因。
2. 测试 SSE 断流不自动重新启动任务，历史运行永远绑定原版本。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/3E.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 同一执行在刷新前后节点状态一致；取消后不继续调度后续节点；失败节点有可定位原因。

---

### 阶段 4A：HTTP 工具与安全节点扩展

**所属里程碑：** M4 / Agent 中心

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 4A：HTTP 工具与安全节点扩展】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 新增 HTTP Request 执行器、受限文本模板能力、可配置超时/重试/响应映射；所有外部请求仅由服务端发起。
2. 实现 HTTP URL 白名单、DNS/IP 重绑定防护策略、私网/本机/云元数据地址禁用、重定向重新验证与响应大小限制。
3. 节点编辑器新增 HTTP 配置、敏感头字段脱敏以及错误输出。

本阶段验收标准：
1. 允许的测试服务请求成功；localhost/127.0.0.1/169.254.169.254 等内部目标被拒绝。
2. 失败或重试不得泄露 Authorization，副作用请求不默认自动重试。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/4A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 允许的测试服务请求成功；localhost/127.0.0.1/169.254.169.254 等内部目标被拒绝。

---

### 阶段 4B：Agent 工具调用循环与节点执行器

**所属里程碑：** M4 / Agent 中心

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 4B：Agent 工具调用循环与节点执行器】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现 Agent 节点执行器：model → tool request → validated tool execution → tool result → model continuation。
2. 定义 ToolRegistry 和显式参数 Schema，首批工具只提供受控计算/HTTP/知识查询等，不允许任意终端或脚本。
3. 限制最大 step、最大工具调用数、超时、token 预算；按节点记录每一步 trace 及失败原因。

本阶段验收标准：
1. 至少一个受控工具被真实调用并将结果带回模型；MockProvider 可重现多轮工具循环。
2. 非法工具、参数 Schema 失败、次数超限和工具异常均可正确终结。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/4B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 至少一个受控工具被真实调用并将结果带回模型；MockProvider 可重现多轮工具循环。

---

### 阶段 4C：Human-in-the-loop 人工审批

**所属里程碑：** M4 / Agent 中心

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 4C：Human-in-the-loop 人工审批】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 当 Agent 请求受保护工具时，先持久化 PendingApproval checkpoint，再将 Run 转为 waiting_approval，Worker 不占用长时间阻塞等待。
2. 前端展示待审批工具参数、风险提示和通过/拒绝动作；服务端验证当前用户角色及审批有效期。
3. 审批结果以原 checkpoint 继续执行，保证重复点击、网络重试不能重复执行同一副作用。

本阶段验收标准：
1. 暂停→同一人批准→恢复运行可用；拒绝和超时路径可用；无权限的人无法审批。
2. 重启服务后审批记录仍在，恢复行为可追溯。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/4C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 暂停→同一人批准→恢复运行可用；拒绝和超时路径可用；无权限的人无法审批。

---

### 阶段 4D：Agent 会话工作台与执行轨迹

**所属里程碑：** M4 / Agent 中心

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 4D：Agent 会话工作台与执行轨迹】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现 Agent 会话页：会话列表、消息流、工具步骤卡片、审批卡片、运行状态和 Markdown 输出。
2. 将聊天消息、工具调用与 WorkflowRun 关联；用户可从聊天跳转到运行画布和节点级 Trace。
3. 约束富文本安全渲染（禁止未清洗 HTML）、长消息虚拟滚动或分页、键盘操作。

本阶段验收标准：
1. 一个用户能够发消息、看到真实 Agent 调用过程并回溯执行记录；刷新仍能查看会话。
2. 工具拒绝、模型异常及会话切换都有明确 UI 状态。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/4D.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 一个用户能够发消息、看到真实 Agent 调用过程并回溯执行记录；刷新仍能查看会话。

---

### 阶段 5A：知识库/文档上传与状态管理

**所属里程碑：** M5 / RAG

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 5A：知识库/文档上传与状态管理】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现 Dataset、Document、FileRecord 数据模型，支持知识库创建、上传 PDF/TXT/Markdown（先聚焦可可靠解析的格式）。
2. 文件上传限制大小与类型，检查文件签名、路径安全和访问权限；建立文件存储抽象，开发环境使用本地磁盘。
3. 前端显示文件上传进度、处理中/成功/失败状态、删除及失败重试，错误必须来自真实任务状态。

本阶段验收标准：
1. 合法文件可以上传和下载，非本工作空间用户不能访问；非法类型/过大文件被拒绝。
2. 文档尚未解析时明确显示 processing，不伪造检索结果。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/5A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 合法文件可以上传和下载，非本工作空间用户不能访问；非法类型/过大文件被拒绝。

---

### 阶段 5B：解析切分、Embedding 与 pgvector

**所属里程碑：** M5 / RAG

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 5B：解析切分、Embedding 与 pgvector】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. Worker 新增文档解析、文本切分（chunk/overlap）、embedding 生成、向量入库和重建索引作业。
2. 在确定 ORM 版本后选择官方支持的 pgvector 路线：兼容扩展或经过测试的 SQL/TypedSQL；记录向量维度和 embedding provider 的约束。
3. 新增切分预览、索引状态和受控检索测试接口；使用固定文档数据做一致性测试。

本阶段验收标准：
1. 输入自有小型文档后，分块数量和检索结果可验证；重复上传/重试不导致无穷重复 chunk。
2. Embedding API 不可用时允许 MockEmbedding 做管线测试，但必须明确区分真实语义效果。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/5B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 输入自有小型文档后，分块数量和检索结果可验证；重复上传/重试不导致无穷重复 chunk。

---

### 阶段 5C：知识检索节点、引用溯源与 RAG Demo

**所属里程碑：** M5 / RAG

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 5C：知识检索节点、引用溯源与 RAG Demo】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 新增 Knowledge Retrieval 节点及变量输出，串联 Start→Knowledge→LLM→End 的真实业务。
2. 定义 Citation {datasetId,documentId,chunkId,page?,excerpt?}，保留检索证据；界面展示来源列表、文档预览及有证据的页码定位。
3. 提供检索评测集与至少 5 个问题，展示匹配证据；禁止模型生成不存在的源文件/页码。

本阶段验收标准：
1. 上传真实文档后能够用答案及来源进行人工核实；越权检索返回禁止访问。
2. 若 PDF 页码来源数据未提供，显示文档/段落而不是虚构页码。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/5C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 上传真实文档后能够用答案及来源进行人工核实；越权检索返回禁止访问。

---

### 阶段 6A：不可变版本、发布快照与回滚

**所属里程碑：** M6 / 平台发布

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 6A：不可变版本、发布快照与回滚】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 实现 WorkflowDraft revision、WorkflowVersion immutable snapshot、发布动作校验与版本历史页面。
2. 在保存/发布时保存 schemaVersion、节点列表、边、配置以及必要的适配信息；运行严格绑定所选发布版本。
3. 比较两个版本在节点/连接/参数上的结构 Diff；回滚只创建新草稿或新版本，不篡改历史。

本阶段验收标准：
1. 运行过程中修改草稿不会改变结果；发布后快照不可变；回滚可验证且不会丢历史。
2. 对旧版本 schema 提供明确的迁移或兼容错误，不静默损坏。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/6A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 运行过程中修改草稿不会改变结果；发布后快照不可变；回滚可验证且不会丢历史。

---

### 阶段 6B：WebApp 发布与调用接口

**所属里程碑：** M6 / 平台发布

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 6B：WebApp 发布与调用接口】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 为已发布应用生成独立 WebApp 页面（聊天/表单两种模式可先做一种），支持配置应用名称、图标和入参。
2. 提供按发布版本运行的受控调用 API；区分公共链接、私有应用和 API token，默认私有，Token 只显示创建时的明文一次。
3. 加入调用限流、输入限制、运行审计和不可用版本提示，前端公布版本信息。

本阶段验收标准：
1. 用户可以从发布页打开 WebApp，完成真实已发布版本调用；未授权访问被拒绝。
2. 发布的应用不能读取其他 workspace 的机密资源。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/6B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 用户可以从发布页打开 WebApp，完成真实已发布版本调用；未授权访问被拒绝。

---

### 阶段 6C：运行分析与可观测性

**所属里程碑：** M6 / 平台发布

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 6C：运行分析与可观测性】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 基于真实 WorkflowRun/NodeRun 数据提供运行次数、成功率、错误类型、耗时分布、Token 使用量与成本指标；支持筛选。
2. 前端分析页用 ECharts 展示趋势和节点热点，区分暂无数据、数据延迟和真实零值。
3. 建立 traceId/runId 关联以及错误脱敏日志；不得生成虚假统计，单价未知时显示“成本不可计算”。

本阶段验收标准：
1. 统计值与测试数据库查询结果一致；筛选时间范围/工作空间正确。
2. 异常任务能定位到日志和节点，不暴露 Prompt 中的敏感信息。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/6C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 统计值与测试数据库查询结果一致；筛选时间范围/工作空间正确。

---

### 阶段 6D：可选扩展：MCP 管理与审批

**所属里程碑：** M6 / 平台发布（P2，可延期）

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 6D：可选扩展：MCP 管理与审批】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 如核心链路和测试均稳定，再接入 MCP 工具目录/服务端连接管理；若时间不足明确跳过此 P2 阶段并更新路线图。
2. 仅后端连接经过用户授权的 MCP server，支持工具能力读取、参数 Schema 映射、受控调用与审计。
3. 结合 4C 审批流程对高风险工具拦截；实现网络白名单、凭据保护、超时和输出大小限制。

本阶段验收标准：
1. 列出/选择工具、调用成功、拒绝无权限连接和失败后重试都可验证。
2. 不能把“支持 MCP”写进简历，除非已经完成真实 server 集成。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/6D.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 列出/选择工具、调用成功、拒绝无权限连接和失败后重试都可验证。

---

### 阶段 7A：画布、消息流和大数据量性能优化

**所属里程碑：** M7 / 交付质量

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 7A：画布、消息流和大数据量性能优化】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 建立基准测试数据：至少 100 节点 + 150 连线、1000 个流式事件、长日志；记录浏览器设备/版本及方法。
2. 基于 Vue Flow 推荐使用 shallowRef 与不可变更新；按需使用视图懒加载、局部状态订阅、事件批量刷新、虚拟列表。
3. 分别记录优化前后的帧耗时、交互延迟、长任务数量与内存；保留脚本和结果原始证据。

本阶段验收标准：
1. 固定数据可重跑，常用交互无明显卡顿；若未达到目标，记录实测值与原因。
2. 没有经过测量的数据不写“提升 XX%”。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/7A.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 固定数据可重跑，常用交互无明显卡顿；若未达到目标，记录实测值与原因。

---

### 阶段 7B：自动化测试与质量门禁

**所属里程碑：** M7 / 交付质量

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 7B：自动化测试与质量门禁】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 整理单元测试：schema、变量引用、图算法、状态机、SSE 分帧、事件去重、权限判定。
2. 整合集成测试：数据库迁移、Run 生命周期、工具调用、审批 checkpoint、RAG 检索；E2E：创建→编辑→运行→调试→发布。
3. 建立 CI 的 lint/typecheck/test/build/e2e 子任务和测试种子/隔离数据库，不依赖真实付费模型完成大多数测试。

本阶段验收标准：
1. 至少覆盖关键路径与高风险错误分支；所有测试结果来自实际运行。
2. 提供失败复现命令，不允许直接删除失败测试来达成绿色。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/7B.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 至少覆盖关键路径与高风险错误分支；所有测试结果来自实际运行。

---

### 阶段 7C：安全审计与稳定性加固

**所属里程碑：** M7 / 交付质量

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 7C：安全审计与稳定性加固】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 逐项检查认证、workspace IDOR、模型密钥加密/脱敏、日志注入、XSS/Markdown、安全头、CSRF、上传、HTTP SSRF、工具权限。
2. 为 Worker 增加超时、取消、幂等与失联恢复审计；建立任务失败/重试/部分执行说明，避免副作用重复。
3. 扫描依赖漏洞并对高危问题给出处置方案；编写基本威胁模型和安全验收用例。

本阶段验收标准：
1. 至少一个普通账号攻击其他工作空间的负向测试集通过；所有高风险路径均有可记录的防护措施。
2. 不做未授权真实外网扫描，不泄露用户凭据。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/7C.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 至少一个普通账号攻击其他工作空间的负向测试集通过；所有高风险路径均有可记录的防护措施。

---

### 阶段 7D：Docker 部署、演示与简历材料

**所属里程碑：** M7 / 交付质量

**复制给 Codex：**

```text
现在只执行 AgentFlow Studio【阶段 7D：Docker 部署、演示与简历材料】。
请先阅读 AGENTS.md、docs/architecture/architecture.md（如存在）、已验收的阶段报告，并检查当前代码与依赖情况。不得提前开发下一阶段。

本阶段要求：
1. 完成 Docker Compose：web、api、worker、PostgreSQL、Redis 和可选文件服务；生产配置与开发配置分离。
2. 写完整 README（系统图、技术栈、启动/迁移/测试、环境变量、常见问题），录制演示步骤、提供脱敏种子和两个真实业务模板。
3. 输出 docs/delivery/architecture.md、demo-checklist.md、interview-notes.md、resume-draft.md；简历材料只写已经有真实测试凭证的能力和指标。

本阶段验收标准：
1. 在干净环境可依据 README 启动，并至少演示：工作流编辑→运行→SSE→调试→发布；RAG/Agent 若已完成则增加演示。
2. 列出已实现、部分实现、未实现事项；不得将演示 Mock 伪称生产真实模型效果。

实现后运行与本阶段相关的 lint、typecheck、test、build，列出确切命令及实际结果；完成 docs/progress/7D.md，提供主要修改文件列表、接口/数据库/协议变化、手工验收步骤、未解决问题。如果环境不允许测试，说明具体阻碍。最后停止，等待我人工验收，不要继续下一阶段。
```

**人工验收门槛：** 在干净环境可依据 README 启动，并至少演示：工作流编辑→运行→SSE→调试→发布；RAG/Agent 若已完成则增加演示。

---

## 4. 每一阶段结束后，用户发送给 Codex 的验收消息

**通过：**

```text
阶段 XX 人工验收通过。请先只记录验收结论和必要的文档更新，不要自动进入下一阶段。下一条消息我会单独发送下一阶段任务。
```

**不通过：**

```text
阶段 XX 人工验收不通过。问题如下：
1. [我实际执行的操作]
2. [预期结果]
3. [实际结果/终端报错/截图说明]
请只排查并修复阶段 XX 的问题，不重构无关模块、不实现后续阶段。补充复现测试，重新执行相关检查，更新 docs/progress/XX.md 后停止等待复验。
```

**阶段结尾 Codex 报告的固定格式：**

```text
阶段：XX
完成内容：
- ...
修改文件：
- ...
API / 数据库 / 事件契约变更：
- ...
已执行命令与结果：
- pnpm ... -> PASS / FAIL / 未执行（原因）
人工验收步骤：
1. ...
2. ...
未解决问题及影响：
- ...
下一阶段前置条件：
- ...
状态：待人工验收，不自动进入下一阶段
```

## 5. 阶段门槛与优先级

- **可写入简历的最低合格线：** 0A–3E 全部完成，完成真实 Start → Template → LLM → End 链路、SSE 流、节点调试、图校验和版本一致性测试。此时已有高度前端含金量。
- **推荐的完整校招作品线：** 0A–5C + 6A–6C + 7A–7D。具备 Agent、RAG、应用发布、分析与实际指标。
- **可选加分：** 6D MCP；多人实时协同不在本手册 32 阶段中，后续单独立项，不占用核心链路开发时间。

## 6. 风险和避坑提示

1. **不要先画齐所有页面。** 必须尽早实现 Start → End 的真实可运行链路，再加复杂节点。
2. **不要为了证明高级而过早使用微服务。** Web/API/Worker 足够，API 和 Worker 可以分进程在同一个仓库部署。
3. **不要把 Vue Flow 图数据等同于工作流运行协议。** 保存的是独立版本化 WorkflowDefinition，不依赖仅面向画布的属性。
4. **不要把 BullMQ 当成图算法引擎。** 队列解决任务调度，DAG 的依赖与条件语义由业务引擎负责。
5. **不要把断开 SSE 当成取消任务。** 客户端视图可重连，服务端运行独立持续；取消必须调用受保护的 API。
6. **不要让 Agent 执行任意系统命令。** 所有工具先注册、校验、授权并设置资源上限。
7. **不要在文档缺失元数据时显示伪造引用页码。** 可展示文件名、片段 ID 和可证据化的摘录。
8. **不固定依赖于过时版本细节。** Vue Flow、Prisma/pgvector 等请以 0A 核对的当前官方 API 为准；迁移必须有测试。
9. **不要一次将 32 个阶段全部发给 Codex 作为实施命令。** 这份文件是项目总路线图，每次复制一个阶段是强制工作方式。

## 7. 官方资料入口

- [n8n 仓库 / CONTRIBUTING（核心包结构）](https://github.com/n8n-io/n8n/blob/master/CONTRIBUTING.md)
- [Dify 工作流前端](https://github.com/langgenius/dify/tree/main/web/app/components/workflow)
- [Vue Flow 官方文档](https://vueflow.dev/learn)
- [Vue Flow 性能建议](https://vueflow.dev/learn/advanced/performance)
- [BullMQ 介绍](https://docs.bullmq.io/guide/introduction)
- [NestJS SSE 文档](https://docs.nestjs.com/techniques/server-sent-events)
- [Prisma Postgres Extensions](https://www.prisma.io/docs/postgres/database/postgres-extensions)
- [AG-UI 协议（后期可研究）](https://github.com/ag-ui-protocol/ag-ui)
