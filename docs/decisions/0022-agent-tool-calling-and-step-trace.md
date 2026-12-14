# ADR-0022 受限 Agent 工具调用与持久化步骤轨迹

日期：2026-11-29

## 状态

已实施，随阶段 4B 待人工验收。

## 背景

Agent 节点要在既有不可变运行快照和 Worker 执行生命周期中实现多轮模型工具调用。3C 的 `LlmCall` 保护单个逻辑模型请求，4A 的 `HttpCall` 保护外部 HTTP 请求；两者原来各自按 `(runId,nodeId)` 识别调用。多轮 Agent 必须区分同一节点中的多个模型调用和多个工具调用，并在 Worker 崩溃、重复 Job、刷新调试页时恢复每一步状态。

## 决策

1. Agent 仍是 3A ExecutionPlan 中的一个节点执行器；Provider 和 Tool handler 均由 Worker 注入。`workflow-core` 保持无 IO，不复制另一套工作流调度器。
2. 工具元数据可在共享 Node Registry 契约中声明；可执行 handler 只存在 Worker `ToolRegistry`。首批允许 `calculator` 与 `http_get`。HTTP 工具只调用 4A `SafeHttpClient`，不向 Agent 暴露副作用 HTTP 方法。
3. Agent Step 以 `(runId,nodeId,attempt,stepIndex)` 持久化，每步另有稳定 logicalCallId。模型调用用 logicalCallId 作为 `LlmCall.callId`；HTTP Tool 用其作为 `HttpCall.callId`。无需再建并行 ToolCall 账本；计算器结果由 AgentStep 记录。
4. AgentStep 状态变化和对应 `agent.step.*` RunEvent 在同一 Postgres 事务写入，成功提交后才发送现有 Redis 实时通知。PostgreSQL 是事实来源，RunEvent seq 和 SSE 重放沿用既有机制。
5. 所有 AgentStep 和外部调用写入继续检查 WorkflowRun attempt/lease fencing 与取消意图。已成功模型/HTTP 调用按逻辑 ID 复用；可能已经发出但结果未知的调用保留 indeterminate，停止自动重发。该设计是尽力而为的外部副作用保护，不提供 exactly-once 保证。
6. Tool Calls 按模型返回顺序执行；在每项新工具前检查取消。工具名、参数和结果均需服务端授权、Zod 校验、脱敏与大小限制。工具结果作为工具消息，不提升为系统指令，也不扩大注册表或权限。
7. 对有用量返回的调用累计真实 usage；usage 缺失则保存 null 并停止后续模型轮次，不推算 Token。Prompt、上下文、单次工具响应、步数、调用次数、运行时间和模型输出受显式上限约束。

## 后果

- `LlmCall` 和 `HttpCall` 需增加兼容默认 `callId=main` 并按 callId 扩展唯一键；历史记录保持原样。
- 新增 AgentStep 表，Trace 与 NodeRun/尝试绑定；数据库状态触发器保持开始后只允许一次终态转换。
- RunEvent 检查约束必须加入 `agent.step.started/completed/failed`，并通过增量迁移扩展，不能改写历史迁移。
- 默认只有当前两个内置工具可执行，不能由工作流作者或模型动态增加工具。真实 Provider 能力必须由部署者显式配置。
- 4C 可在本 ADR 的执行步骤和权限边界上扩展审批，但不得把等待审批伪装成工具成功或重新发出结果不确定的外部请求。
