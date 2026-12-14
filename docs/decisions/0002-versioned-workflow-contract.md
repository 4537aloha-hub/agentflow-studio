# ADR-0002: 版本化工作流契约与节点注册分层

- 日期：2026-11-23
- 状态：阶段 0A 设计接受，待 0B–2E 实施

## 背景

Vue Flow 适合画布交互，但其节点对象包含坐标、视图状态和 UI 事件，不应成为 Worker 执行协议。前后端需要识别相同的节点版本、参数约束、端口和变量引用。

## 决策

- 以带 schemaVersion 的 WorkflowDefinition 作为独立、可持久化、可校验、可迁移的工作流语义。
- 画布 layout 与 viewport 作为 WorkflowDraft 的编辑数据保存；它们不参与执行 hash 或 DAG 逻辑。
- 区分 NodeDefinition 静态类型声明与 WorkflowNodeInstance 节点实例；身份为 type + definitionVersion。
- NodeDefinition 描述 JSON Schema 配置、端口、数据类型、能力和默认值。Web 的 UI registry 绑定本地 Vue 组件；Worker registry 绑定服务端 Executor，互相不加载组件/执行代码。
- 变量引用保存为含 nodeId、outputPort、path 的结构化引用。呈现为文本模板时通过共享 parser/validator 转换。
- 未知节点、坏端口、未知字段、失效变量和不兼容 schema 明确失败；保存时和运行时都验证。

## 影响

画布库可以替换，执行定义可被版本化和审计。schema 包必须对 UI 和服务器保持运行时兼容；演进时必须迁移旧版本或报出明确错误。

## 验证

2B 的 registry 测试覆盖重复/未知类型和缺失默认配置；2D/2E 覆盖变量引用、端口、环和拓扑；6A 覆盖旧版本兼容和快照 immutability。
