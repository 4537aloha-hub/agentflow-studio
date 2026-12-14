# ADR 0011：共享节点契约与前端组件注册表

- 日期：2026-11-24
- 状态：阶段 2B 采纳
- 关联：ADR 0002、ADR 0009、ADR 0010

## 背景

阶段 2A 的画布只提供 `core.start`、`core.end` 和 `core.placeholder` 的临时节点视图。2B 需要声明可跨 Web、API 和 Worker 共享的节点类型、端口及默认配置，同时为每个可视类型提供 Vue 画布组件。Vue 组件不能进入 WorkflowDefinition，也不能成为 Worker 的执行器。

## 决策

1. 新增 `@agentflow/node-contracts` 包，依赖方向保持纯 TypeScript → `@agentflow/shared-types`。该包定义 `NodeDefinition`、`NodePortDefinition`、稳定类型 ID、默认配置、类别、图标键、语义色、关键词和能力标记；不依赖 Vue、Nest、Prisma、网络或执行 SDK。
2. Node Registry 创建时拒绝重复类型、重复显示名称、重复端口 ID、错误端口方向和无效版本。默认配置通过深拷贝工厂返回，节点实例之间不共享可变配置。
3. Web 在 `workflow-editor/registry/node-components.ts` 单独维护类型到 Vue SFC 的映射。八个内置类型各有轻量专用视图，通过共用 `BaseNode` 绘制标题、摘要、端口和状态；共享节点定义不包含 Vue 组件引用。
4. 内置节点 ID 固定为 `core.start`、`core.end`、`core.llm`、`core.condition`、`core.http_request`、`core.template`、`core.knowledge_retrieval`、`core.agent`。Condition 的输出端口固定为 `true` 和 `false`。Start 只声明输出，End 只声明输入。
5. 为读取 2A 草稿继续注册 `core.placeholder` 作为隐藏且弃用的兼容定义，不在新建节点面板显示。未知类型及本地不支持的定义版本使用 `unknown` 兼容视图；尽量从现存边推断端口 ID，并保留原始 `WorkflowNodeInstance`/config。
6. 不修改 `WorkflowDefinition` 1.0、Layout 1、API、Prisma 或历史 migration。节点元数据和组件类型仅用于前端映射；定义序列化仅输出原来的 `WorkflowNodeInstance`/`WorkflowEdge` 结构。
7. Node SFC 只展示配置摘要和端口，不执行模型、HTTP、Agent、知识检索或模板插值。Handle ID 变化时通过 Vue Flow 2 `updateNodeInternals(nodeId)` 重新计算端口几何。

## 后果

- 后续 API 可通过 `node-contracts` 对相同 type/version 元数据做服务端配置和端口校验；Worker 仍需在自己的执行器注册表中实现受控执行逻辑，不会从 Web 加载组件或代码。
- 2C 可在 `NodeDefinition` 上补充/消费配置 Schema 并生成参数表单，不需要把 Vue 组件塞进共享契约。
- 新建类型需同时提供共享声明和 Web 视图映射；未知类型仍能降级展示，避免前端更新节奏阻断草稿查看。
- 当前 UI 的图校验仅验证已声明端口、方向、重复连接和自连接；DAG、循环检测、类型兼容与服务端复核留给 2E。

## 验证

`node-contracts` 单测覆盖八种注册、类型/名称/端口唯一、元数据查询、默认配置隔离和隐藏 legacy 注册。Web 测试覆盖全部组件映射、节点面板分类与搜索、Start/End/Condition 端口、条件边端口序列化、未知节点兼容和 1.0 契约往返。
