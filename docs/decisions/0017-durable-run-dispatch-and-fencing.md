# ADR-0017 运行投递、领取与结果提交

- 日期：2026-11-26
- 关联：ADR-0003、ADR-0004、ADR-0016

## 决策

1. 每个运行对应一个 BullMQ Job，队列名为 `workflow-runs-v1`，Redis 键以环境前缀隔离。Job ID 使用 runId，数据仅包含协议版本与 runId。BullMQ 6.7.10 使用 ioredis 5.11.1；生产者在连接或命令失败时返回，消费者保持重连。作业基础设施错误最多三次投递尝试，指数退避从 1 秒开始。stalled 检查每 10 秒，最多接受一次 stalled 重投。完成或最终失败的 Redis Job 会被移除，让 PostgreSQL 扫描器能重投仍未终结的业务运行。
2. 使用 WorkflowRun 本身作为持久待投递表。创建快照、运行和 `run.queued` 在同一事务内。保存后尝试 Redis 入队，失败时保留下一次投递时间。独立 Worker 每秒扫描最多 32 条到期运行，用比较更新预留 5 秒间隔。预留后崩溃会在间隔结束后重新扫描，Redis 丢失可通过同一机制恢复。旧阶段的历史记录因 nextDispatchAt 为空而不参与自动处理。
3. API 按工作空间、用户及幂等键去重。规范化请求哈希绑定 workflow、版本选择及输入。同键同请求返回既有运行，即使期间草稿已更新。相同键用于不同请求返回 409。数据库唯一约束裁决并发插入。
4. 声明的执行快照源是服务端读取的草稿修订或现有发布版本。runId 兼作快照 ID，SHA-256 覆盖规范化 JSON 定义。保留版本 ID、原修订或版本号及 Schema 版本。数据库触发器保护快照、输入、请求身份和终态。
5. Worker 以条件 UPDATE 领取 queued 或已过期的 running 记录，自增 executionAttempt 作为写入围栏。120 秒租约覆盖 3A 最长 60 秒执行时限，并预留持久化时间。领取与 `run.started` 共用事务。完成前验证同一个 attempt 仍持有租约，旧 Worker 的结果只能被丢弃。租约过期可从固定快照重新执行，最多三次业务尝试，耗尽时事务写入失败终态和事件。
6. 3A 内存事件、NodeRun 与运行终态批量在一个事务中提交。状态 UPDATE 锁定同一运行行，并递增 nextEventSeq 分配连续事件段。领取事件会跨崩溃保留，失败写回整个事务回滚，重试产生新的领取事件。阶段 3B 重执行只用于无外部副作用的节点。后续外部调用须重新定义幂等键和不确定结果处置。
7. API 的事件查询使用 afterSeq 游标。运行结果按 3A 顺序保留多个 End，NodeRun 以 runId、nodeId、attempt 唯一标识。事件只含节点标识、尝试号和错误码。输入拒绝常见凭据字段和明文格式，持久化节点值应用相同规则脱敏，并限制单值大小。自由文本识别属于尽力过滤，服务端凭据须继续通过独立专用通道。

## 官方依据

- [BullMQ 发布记录](https://docs.bullmq.io/changelog)
- [Redis 连接与重试](https://docs.bullmq.io/guide/connections)
- [自定义 Job ID 的唯一性边界](https://docs.bullmq.io/guide/jobs/job-ids)
- [Stalled Jobs](https://docs.bullmq.io/guide/workers/stalled-jobs)
- [Graceful shutdown](https://docs.bullmq.io/guide/workers/graceful-shutdown)
