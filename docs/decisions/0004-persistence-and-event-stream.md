# ADR-0004: PostgreSQL 持久状态、单调事件游标和可恢复 SSE

- 日期：2026-11-23
- 状态：0C Schema、migration 与 PostgreSQL 运行验证通过；3B/3D 待实施

## 背景

SSE/网络连接会中断，Pub/Sub 通知也可能丢失；事件流用于运行状态、调试和审计，不能依赖单个浏览器连接。

## 决策

- PostgreSQL 持久保存 WorkflowDraft、WorkflowRun 快照、NodeRun、关键 RunEvent 和审批状态。
- 每个 run 的 seq 单调递增，数据库唯一约束 (runId, seq)。状态更新与关键事件在同一事务提交。
- SSE 只读已持久事件，以 Last-Event-ID 或 afterSeq 续读；客户端按 (runId, seq) 去重，终态事件之后关闭。
- 初版使用 API 从 PostgreSQL 读取未消费事件；可后加 Redis Pub/Sub 或 PostgreSQL notification 唤醒订阅，但必须回读持久事件补漏。
- 节点 delta 在 Worker 侧合并后再持久化；payload 限制大小，敏感输入、密钥、完整 Prompt 不进入普通事件。
- 请求取消需调用授权 API；断开 SSE 只停止订阅。

## 影响

重连与运行生命周期相互独立，历史可回放。数据库读取频率和事件留存成本要通过负载测试调整。

## 验证

3D 对 UTF-8 分帧、多行 data、重复 seq、断网恢复、取消和历史缺口做测试；3E 确认刷新状态与持久 run 一致；后续性能阶段测量事件量。

0C 将 `(runId, seq)` 唯一约束、RunEvent append-only trigger 和 `WorkflowVersion` immutable trigger 纳入初始迁移。空库迁移、约束行为与重启后持久化均已在 Docker/PostgreSQL 环境验收，结果记录于 `docs/progress/0C.md`。
