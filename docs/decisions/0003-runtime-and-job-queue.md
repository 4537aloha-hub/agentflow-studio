# ADR-0003: DAG 执行器与后台作业队列分离

- 日期：2026-11-23
- 状态：阶段 0A 设计接受，待 3A–3B 实施

## 背景

BullMQ 提供后台作业分发与 Worker 处理，但工作流 DAG 还需要图合法性、依赖就绪、分支、join、skip、失败传播、取消和恢复等业务语义。

## 决策

- workflow-core 是无 IO 的执行计划和状态推进核心；不依赖 Nest、BullMQ、PostgreSQL、Redis 或模型 SDK。
- BullMQ 以 runId 投递一次 WorkflowRun 作业，提供 lease、并发和受限重试；它不负责编排每个 DAG 节点。
- API 创建运行时校验权限/定义并保存不可变 definitionSnapshot、schemaVersion、revision、hash、请求者和 idempotencyKey，再投递 job。
- Worker 只读取该快照，不重新获取可变 draft；节点实现通过已注册的 Executor 执行。
- runId、nodeId、attempt 有数据库唯一约束；非幂等外部副作用默认不自动重试。外部结果不确定时显式报告 outcome unknown。
- Agent/HITL checkpoint 需要先持久化再释放 Worker，恢复必须使用同一 run snapshot。

## 影响

测试可以纯函数验证 DAG 语义，并独立测试 BullMQ 重启/重试。Worker 至少一次处理下仍不能承诺任意外部副作用 exactly-once；需要 provider idempotency 支持或人工处置。

## 验证

3A 覆盖分支、join、skip、失败和取消；3B 覆盖 job 幂等、Worker 重启/重试与持久化；4C 覆盖 approval checkpoint 恢复。
