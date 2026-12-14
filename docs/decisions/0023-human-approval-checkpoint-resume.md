# ADR-0023 持久化人工审批与 Agent Checkpoint 恢复

日期：2026-12-01

## 状态

已实施；阶段 4C 待人工验收。

## 背景

4B Agent 可按服务端 ToolRegistry 调用 Calculator 和受控 HTTP GET。部分工具需要人工确认。Worker Job 不能为了等待用户审批而长期占用；批准后也不能重放已成功模型请求、工具或有副作用调用。

## 决策

1. 使用 PostgreSQL `PendingApproval` 与 `AgentCheckpoint` 表持久化审批身份、脱敏工具参数、可信风险类别、到期时间、Agent 上下文、工具调用批次位置、预算及快照哈希。
2. 在单个数据库事务中写入 Checkpoint、PendingApproval、AgentStep/NodeRun/WorkflowRun 的等待状态和 RunEvent。提交后再通知 Redis。等待状态清空 Worker lease 和 dispatch 时间，当前 Worker 以暂停结果结束 Job，不挂起进程。
3. 只有服务端 ToolRegistry 可决定 `allow`、`require_approval` 或 `deny`。模型输出与客户端数据不能改变策略。
4. 审批 API 按 Workspace RBAC 校验。决定使用运行行锁和数据库事务仲裁；同一决定幂等，相反决定冲突失败。过期、取消与批准在相同状态机边界竞争。
5. 批准只调度原 Run 的恢复任务。Worker 验证运行快照哈希、Checkpoint 内容哈希及原 logical ToolCall 身份，从暂停位置恢复，并复用 LLMCall/HttpCall Ledger。
6. 已持久化的模型/工具结果不重放；外部调用结果不确定时继续 indeterminate/fail-safe，不宣称 exactly-once。
7. 审批事件是 RunEvent 的普通持久化事件，遵循 seq 唯一、事务提交后通知及现有 SSE 回放，不另外创建实时消息事实来源。

## 后果

- waiting approval 是持久化的非终态，运行详情、历史和 SSE 可在刷新后恢复。
- 默认 TTL 和 Worker 过期扫描提供服务端到期语义；浏览器倒计时仅用于展示。
- 拒绝或过期会阻止工具执行，并按当前契约终止运行；等待期间取消后审批不能恢复。
- 外部调用已经发生的费用/副作用不能由审批取消或运行取消回滚。
- 当前设计支持既有 Worker 与执行账本，不引入通用审批规则引擎或任意工具执行。
