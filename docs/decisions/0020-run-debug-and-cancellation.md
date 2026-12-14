# ADR-0020 执行快照调试与协作式取消

日期 2026-11-27。

新建草稿运行从同一草稿记录冻结 Definition 和 Layout。Layout 受数据库触发器保护，Definition 哈希继续沿用 3B 契约。缺少历史 Layout 的运行和现有发布版本使用默认网格。

调试页复用只读 Vue Flow、SSE 和归约器。回放仅消费持久化事件的连续前缀。运行、快照、历史和节点数据由 Workspace RBAC 保护。当前画布只投影当前尝试，旧尝试可从时间线检查。

取消请求存入 cancelRequestedAt，并追加 run.cancel_requested。领取、取消和 Worker 终态由同一 WorkflowRun 行锁序列化。排队取消在单一事务提交请求与终态，并清空待投递标记。运行中提交意图后，Worker 定期读取 PostgreSQL 并传播 AbortSignal。节点启动和 LLM 预留也检查意图。Redis 负责加速已经提交的事件推送。

终态先提交则取消返回 409；取消意图先提交则终态为 canceled。已完成节点保留。模型账本结果未知时保留 LLM_CALL_INDETERMINATE。已请求取消的过期运行由接管 Worker 直接收尾，保留旧尝试，停止后续调度。已经发生的外部调用及费用不会随取消回滚。
