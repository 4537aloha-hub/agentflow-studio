# Worker 超时、取消、幂等与失联恢复稳定性说明（阶段 7C）

本文档基于对 `apps/worker/src/broker.ts`、`apps/worker/src/process-run.ts`、`apps/worker/src/run-events.ts`、`apps/worker/src/llm/call-ledger.ts`、`apps/worker/src/http/call-ledger.ts`、`apps/worker/src/agent/approval-persistence.ts` 与 `apps/worker/src/agent/step-ledger.ts` 的逐项代码审计与真实集成测试结果整理，明确任务失败、重试、部分执行与防重复副作用语义。

---

## 1. 调度、租约（Lease）与失联恢复架构

1. **数据库为唯一状态真源，BullMQ 仅负责投递唤醒**：
   - `WorkflowRun`（及 `DocumentIndexVersion`）状态、租约到期时间（`leaseExpiresAt`）、执行尝试号（`executionAttempt`）和下一次扫描调度时间（`nextDispatchAt`）均持久化在 PostgreSQL 中。
   - 即使 Redis/BullMQ 投递丢失或 Worker 异常退出，`broker.ts` 中的 `recoverDispatch`（每 1 秒扫描一次）也会通过数据库时钟 `clock_timestamp()` 捞取 `status = 'queued'` 或 `status = 'running' AND leaseExpiresAt <= now` 的任务，使用乐观 CAS 更新 `nextDispatchAt` 后重新入队。
2. **行锁 + 尝试号围栏（Fencing）防止双活脑裂**：
   - Worker 领取运行、提交节点结果、续约租约、处理取消或写入终态前，均通过 `lockWorkflowRun`（`SELECT ... FOR UPDATE`）串行化对同一 `runId` 的写操作，并通过 `fenceRun` 校验 `(runId, executionAttempt, leaseOwner)`。
   - 若旧 Worker 因 GC 卡顿或网络分区失联导致租约过期并被新 Worker 接管（`executionAttempt` 递增），旧 Worker 后续任何延迟写入都会因围栏校验失败而被安全拒绝，绝不覆盖新尝试状态。
3. **有界重试预算（`RUN_MAX_ATTEMPTS`）**：
   - 每次接管都会递增 `executionAttempt`；超过最大恢复尝试上限后，运行进入终态 `failed` 并记录 `WORKER_ATTEMPTS_EXHAUSTED`，避免坏任务无限重试打满队列。

---

## 2. 超时与取消仲裁语义

1. **工作流级与节点级超时**：
   - 每个 `WorkflowDefinition` 通过 `settings.timeoutMs` 限制整体运行超时；LLM（`LLM_REQUEST_TIMEOUT_MS`）、HTTP 工具与 Agent（`timeoutMs` / `maxSteps` / `maxToolCalls` / `tokenBudget`）均绑定 `AbortSignal` 硬上限。
2. **协作式取消与并发仲裁**：
   - API 收到 `POST /runs/:runId/cancel` 时：若任务尚在 `queued`，在数据库锁内直接原子置为 `canceled`；若任务处于 `running`，写入 `cancelRequestedAt`（HTTP 202，不伪造已完成取消）。
   - Worker 在每个节点边界、心跳续约与终态提交点检查 `cancelRequestedAt`：
     - 若模型或节点在取消到达前已完成提交，以先落库的终态为准（`finish` 胜出）；
     - 若取消先被仲裁，未执行节点标记终止、正在进行的模型/HTTP 调用通过 `AbortSignal` 尝试中止并记录 `EXECUTION_CANCELED`。
3. **优雅停机（Cooperative Shutdown）**：
   - `broker.ts` 在 `close()` 时先中止扫描循环，再优雅排空进行中的 BullMQ 任务并断开 Redis/Prisma 连接，减少停机期间无谓租约超时。

---

## 3. 幂等账本与防重复外部副作用语义

外部调用（付费 LLM API、HTTP 请求、高风险 MCP/工具）是最容易在 Worker 崩溃或重试时产生重复扣费或重复写操作的高风险路径，系统通过三层持久化账本防止重复副作用：

| 外部副作用类型                | 持久化账本表                 | 幂等键                                               | 崩溃/失联后的处理策略                                                                                                                                                                                                         |
| ----------------------------- | ---------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **创建运行**                  | `WorkflowRun`                | `(workspaceId, workflowId, idempotencyKey)`          | 相同 `Idempotency-Key` 直接返回已创建的同一 `runId`，不重复建单或入队                                                                                                                                                         |
| **LLM 模型调用**              | `LlmCall`                    | `(runId, nodeId, callId)`                            | 调用发起前先落库 `in_flight`；若 Worker 崩溃或租约过期后被接管，`closeInterruptedNodes` 将所有 `in_flight` 标记为 **`indeterminate`（`LLM_CALL_INDETERMINATE`）**，**拒绝自动重发**，提示用户核对供应商记录后决定是否新建运行 |
| **HTTP 请求节点 / HTTP 工具** | `HttpCall`                   | `(runId, nodeId, callId)`                            | 仅幂等 `GET` 在请求未发出或明确连接失败时允许有限重试（`maxAttempts <= 3`）；一旦请求已发出且结果不确定，标记 **`indeterminate`（`HTTP_CALL_INDETERMINATE`）**，**绝不自动重发**                                              |
| **高风险人工审批 Checkpoint** | `ToolApproval` + `AgentStep` | `(runId, nodeId, attempt, stepIndex, logicalCallId)` | 触发高风险工具前持久化挂起状态 `waiting_approval` 并校验 `approvalCheckpointMatches`；审批过期由后台扫描自动置为 `expired`；批准后仅从断点恢复后续步骤，不重跑已持久化成功的前置步骤                                          |
| **RunEvent 审计日志**         | `RunEvent`                   | `(runId, seq)` + DB 追加触发器                       | 严格单调递增 `seq`，数据库触发器强制 `append-only`（禁止 UPDATE/DELETE），保证回放与追踪不可篡改                                                                                                                              |

---

## 4. 任务失败、重试与部分执行说明

1. **已成功节点的持久化保留**：工作流执行按拓扑顺序逐节点提交 `NodeRun` 与 `RunEvent`。若第 $k$ 个节点失败或取消，前 $k-1$ 个已成功节点的输入/输出、耗时与 Token 用量均完整保留供调试与成本分析。
2. **明确区分“可安全重试”与“不确定结果（`indeterminate`）”**：
   - 基础设施未发出外部请求前的进程中断（例如排队失败、领取前断开）：由 `recoverDispatch` 安全恢复执行；
   - 外部模型或 HTTP 请求已发出但响应前 Worker 失联：宁可诚实终止为 `indeterminate` 也不盲目重试，杜绝重复扣费与重复业务副作用。
3. **对应真库集成测试证据（全部实测 PASS）**：
   - 见 `apps/api/tests/integration/runs.integration.test.ts`：
     - `recovers a killed Worker after a durable claim and fences expired attempts`
     - `ends an expired run after the database attempt budget is exhausted`
     - `arbitrates running model completion and cancellation (cancel / finish / race)`
     - `protects a logical call across a sent / response-received / success-persisted / stale-lease failure boundary`
     - `does not repeat an HTTP side effect after a Worker lease expires with an in-flight call`
     - `persists approval before the protected HTTP tool, enforces RBAC, and resumes from its checkpoint`
     - `drains and closes a real Worker session on a cooperative shutdown`
