# AgentFlow Studio 路线图

> 依据《AgentFlow_Studio_Codex_32_Stages.md》冻结的 32 阶段计划。状态更新：M0–M6（0A–6D 及模型管理）全部人工验收通过；阶段 7A（画布、消息流和大数据量性能优化）已实施完成，待人工验收。

## 优先级

- **P0 演示核心：0A–3E。** 必须做到可保存、校验、执行和调试的 Start → Template → LLM → End，且运行绑定不可变快照、事件可恢复。
- **P1 推荐作品线：4A–5C、6A–6C、7A–7D。** 补齐受控 Agent、审批、真实文档 RAG、发布、分析、安全、性能和可复现演示。
- **P2 可选：6D MCP。** 仅在核心链路稳定后实施；完成真实 MCP server 集成和安全验证之后才对外宣称支持。
- 不纳入当前路线：任意代码/终端执行、多租户计费、早期多人实时协作、完整复刻 n8n/Dify。

## 阶段依赖与验收门槛

| 里程碑    | 阶段  | 范围                                                      | 完成证据 / 门槛                                                                                                                                                                                                                                                          |
| --------- | ----- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0 基础   | 0A    | 架构调研与需求冻结                                        | 架构、ADR、路线图、阶段报告；用户确认阶段已完成并进入 0B                                                                                                                                                                                                                 |
| M0 基础   | 0B    | pnpm Monorepo、Vue/Nest/Worker 骨架、工程规范             | 用户确认完成；见 docs/progress/0B.md                                                                                                                                                                                                                                     |
| M0 基础   | 0C    | Docker Compose、PostgreSQL/Redis、Prisma migration 和模型 | **已由用户确认完成**：0C-R 已实测健康容器、空库正式 migration、Seed 幂等、11 实体及触发器约束、pgvector、Redis、API readiness 200、具名卷重启持久化及质量门禁；验收证据见 docs/progress/0C.md                                                                            |
| M1 平台   | 1A    | 控制台路由、布局、token、基础 UI 与错误态                 | **已通过人工验收**：控制台布局、设计系统、Dashboard、健康状态及响应式/交互检查；见 docs/progress/1A.md                                                                                                                                                                   |
| M1 平台   | 1B    | 注册/登录、会话、workspace/owner/editor/viewer 权限       | **用户已确认通过**：真实 HTTP 与隔离 PostgreSQL/Redis 测试、浏览器注册/登录/刷新/登出和 workspace 成员授权均通过；见 docs/progress/1B.md                                                                                                                                 |
| M1 平台   | 1C    | Application/Workflow CRUD、分页、搜索、复制、归档         | **已通过人工验收**：阶段 2A 启动指令确认 1C 验收通过；见 docs/progress/1C.md                                                                                                                                                                                             |
| M2 编辑器 | 2A    | Vue Flow 画布、节点拖入/移动/连线/视图                    | **已由用户在阶段 2B 启动指令中确认通过**；见 docs/progress/2A.md                                                                                                                                                                                                         |
| M2 编辑器 | 2B    | NodeDefinition/Registry、八类节点及自定义画布组件         | **用户已于 2026-11-25 确认人工验收通过**；见 docs/progress/2B.md                                                                                                                                                                                                         |
| M2 编辑器 | 2C    | Schema 驱动节点参数面板                                   | **用户已于 2026-11-25 确认人工验收通过**；见 docs/progress/2C.md                                                                                                                                                                                                         |
| M2 编辑器 | 2D    | 变量选择、作用域、类型推导和静态检查                      | **人工验收通过**：用户于 2026-11-25 确认；静态变量系统和 2C 表单集成完成；浏览器验收由用户完成；见 docs/progress/2D.md                                                                                                                                                   |
| M2 编辑器 | 2E    | DAG 校验、拓扑、条件分支和 join 语义                      | **人工验收通过**：用户在阶段 2F 启动指令确认 2E 完成；共享图索引、循环/拓扑/可达性、Condition/join 静态契约；见 docs/progress/2E.md                                                                                                                                      |
| M2 编辑器 | 2F    | 编辑历史、Undo/Redo、自动保存、revision                   | **人工验收通过**，用户在 3A 启动时确认。见 docs/progress/2F.md                                                                                                                                                                                                           |
| M3 执行   | 3A    | 纯 TypeScript 执行核心和 Start/Template/Condition/End     | **人工验收通过**，用户在 3B 启动时确认。见 docs/progress/3A.md                                                                                                                                                                                                           |
| M3 执行   | 3B    | Run API、BullMQ、Worker、WorkflowRun/NodeRun              | **人工验收通过**，用户在 3C 启动时确认。见 docs/progress/3B.md                                                                                                                                                                                                           |
| M3 执行   | 3C    | MockProvider、OpenAI-compatible Provider、调用恢复保护    | **人工验收通过**，用户在 3D 启动时确认。真实供应商待本地凭据验证。见 docs/progress/3C.md                                                                                                                                                                                 |
| M3 执行   | 3D    | RunEvent 协议、持久事件、SSE、断线续读                    | **人工验收通过**，用户在 3E 启动时确认 SSE 与节点实时事件。见 docs/progress/3D.md                                                                                                                                                                                        |
| M3 执行   | 3E    | Inspector、节点 I/O、回放、取消/恢复                      | **人工验收通过**，包括 3E-R 非默认 Workspace 刷新恢复整改。见 docs/progress/3E.md                                                                                                                                                                                        |
| M4 Agent  | 4A    | HTTP Request 节点和 SSRF 防护                             | **人工验收通过**；Netlify 生产 SafeHttpClient 直连、DNS pinning、Socket IP、TLS 验证及真实 API/Worker 工作流均通过，见 docs/progress/4A.md                                                                                                                               |
| M4 Agent  | 4B    | Agent node、ToolRegistry、受限循环                        | **人工验收通过**；用户已明确确认。4B-R2-A/B/C 的整改、实际后端运行和浏览器验收记录见 docs/progress/4B.md                                                                                                                                                                 |
| M4 Agent  | 4C    | HITL checkpoint、审批/拒绝/过期和恢复                     | **人工验收通过**；用户于 2026-12-07 明确确认；持久化审批、Checkpoint 恢复与真实 Chrome 批准运行证据见 docs/progress/4C.md                                                                                                                                                |
| M4 Agent  | 4D    | Agent 会话/消息/工具轨迹 UI                               | **人工验收通过**（用户于 2026-12-07 确认 M4 全部通过）；见 docs/progress/4D.md                                                                                                                                                                                           |
| M5 RAG    | 5A    | Dataset/Document/FileRecord、上传与状态                   | **人工验收通过**；用户于 2026-12-08 确认；包括 5A-R1 中文文件名与连续上传复验；见 docs/progress/5A.md                                                                                                                                                                    |
| M5 RAG    | 5B    | 解析、chunk/overlap、embedding、pgvector                  | **人工验收通过**（用户于 2026-12-14 确认）；独立解析 Worker、MockEmbedding、pgvector 索引及真实浏览器全链路验收均通过；见 docs/progress/5B.md                                                                                                                            |
| M5 RAG    | 5C    | Knowledge Retrieval、Citation、RAG Demo                   | **人工验收通过**（用户于 2026-12-14 发出“进入6A”指令确认）；Start→Knowledge→LLM→End、Citation 引用溯源与分块高亮预览、6 问评测集、跨 Workspace 403 越权拦截及真实浏览器验收通过；见 docs/progress/5C.md                                                                  |
| M6 发布   | 6A    | 草稿 revision、不可变 WorkflowVersion、回滚/diff          | **人工验收通过**（用户于 2026-12-14 确认）；不可变快照发布、结构化 Diff、固定版本运行隔离草稿改动、无损回滚（草稿/新版本）、0.9→1.0 Schema 迁移与不兼容报错、真库集成与真实浏览器全链路验收通过；见 docs/progress/6A.md                                                  |
| M6 发布   | 6B    | WebApp、版本调用 API、访问控制                            | **人工验收通过**（用户于 2026-12-14 确认）；独立表单 WebApp（/apps/:slug）、默认私有访问控制、一次性明文 API Token、Redis 限流、输入限制、调用审计、不可用版本提示、跨 Workspace 隔离与真实浏览器验收通过；见 docs/progress/6B.md                                        |
| M6 发布   | 6C    | 运行指标、成本/usage、分析 UI                             | **人工验收通过**（用户于 2026-12-14 确认）；真实库聚合统计、ECharts 4 图可视化、三态区分（暂无数据/数据延迟/真实零值）、未知单价“成本不可计算”、Trace 关联脱敏错误日志与真库/浏览器验收通过；见 docs/progress/6C.md                                                      |
| M6 发布   | 6D P2 | 可选 MCP 目录、连接、审计和审批                           | **人工验收通过**（用户于 2026-12-15 确认）；真实 JSON-RPC 2.0 MCP Server 集成、网络白名单/SSRF 防护、AES-256-GCM 凭据加密、参数 Schema 校验、高风险人工审批拦截、失败受控重试、输出上限与真实浏览器验收通过；见 docs/progress/6D.md                                      |
| M7 交付   | 7A    | 100 节点/150 边、1000 事件性能基准与优化                  | **实施完成，待人工验收**：固定 100 节点/150 边 + 1000 SSE 事件 + 5000 行（846 KB）长日志真实 Chrome/153 基准前后实测完成，落地视口按需裁剪、拖拽/选中热路径缓存、SSE 帧级批量刷新、虚拟列表时间线与长日志懒渲染；原始证据见 docs/testing/perf-7a/ 与 docs/progress/7A.md |
| M7 交付   | 7B    | 单元、集成、E2E 和 CI 门禁                                | 关键路径和风险分支真实执行；失败可复现                                                                                                                                                                                                                                   |
| M7 交付   | 7C    | 安全审计、威胁模型、依赖漏洞处理                          | IDOR 负向测试；敏感路径有证据和处置                                                                                                                                                                                                                                      |
| M7 交付   | 7D    | Compose、README、演示、交付/面试/简历材料                 | 干净环境复现编辑→运行→SSE→调试→发布                                                                                                                                                                                                                                      |

## 每个阶段的执行门禁

1. 一次仅开始用户明确指定的一个阶段；执行前读 AGENTS.md、架构决策和已验收报告。
2. 不替代主要依赖、不做破坏性 Git/数据库动作、不写入凭据。
3. 阶段报告如实列出精确命令和 PASS/FAIL/未执行原因；无实际结果不写“通过”。
4. 有依赖服务/模型限制时先完成可本地验证切片，把真实链路缺口写清楚。
5. 完成后停下等待人工验收；不自动开始下一阶段。

## 关键跨阶段质量门槛

- 草稿与运行快照隔离；工作流 schema 和 RunEvent 都显式版本化。
- 前端验证只改善体验，权限、节点配置和图合法性由服务端重新验证。
- BullMQ 管作业调度，workflow-core 管 DAG 与条件语义。
- RunEvent 持久化并带 runId/seq/type/timestamp；SSE 断线续读不等于取消。
- 密钥仅在服务端；工具注册、白名单、超时、资源上限和幂等策略必须实测。
- RAG 引用展示只使用可追溯的 document/chunk/page 元数据。
- 简历/演示只陈述已经有测试、手工验收和实测数据支持的功能。
