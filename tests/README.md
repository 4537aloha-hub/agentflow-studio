# AgentFlow Studio 测试金字塔与复现指南

本仓库采用四层测试金字塔，所有核心测试均可在不依赖付费模型与外部网络的前提下于本地与 CI 中复现执行。

## 1. 测试分层总览

| 层级       | 范围                                                                                                            | 运行命令                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 静态门禁   | Prettier 格式、ESLint、TypeScript / `vue-tsc`、全量构建                                                         | `pnpm format:check` / `pnpm lint` / `pnpm typecheck` / `pnpm build` |
| 单元测试   | Schema、变量引用、图算法、DAG/运行状态机、SSE 分帧、事件去重、权限守卫、组件与虚拟列表                          | `pnpm test:unit`                                                    |
| 集成测试   | 数据库迁移与约束/pgvector、Worker 文档索引/RAG、API 认证/工作空间/Run 生命周期/工具/审批/数据集/Redis           | `pnpm test:integration`                                             |
| 全链路 E2E | 隔离 PostgreSQL + Redis + 真实 API + 真实 Worker（Mock 模型）+ 生产前端 + 真实 Chrome：创建→编辑→运行→调试→发布 | `pnpm test:e2e`                                                     |
| 性能基准   | 100 节点/150 边画布、1,000 SSE 事件与 5,000 行长日志真实 Chrome 对比测试                                        | `pnpm test:perf`                                                    |

## 2. 隔离环境安全约束

- 集成测试严格校验 `DB_TEST_URL` 与 `REDIS_TEST_URL` 必须指向本机回环地址（`127.0.0.1` / `localhost` / `::1`），且 PostgreSQL 数据库名仅允许白名单隔离库（`agentflow_test`、`agentflow_5a_test`、`agentflow_5b_test`、`agentflow_e2e_test`），**禁止操作开发库 `agentflow`**。
- 集成测试固定使用 Redis DB `15`，全链路 E2E 固定使用隔离库 `agentflow_e2e_test` + Redis DB `14` + 随机队列前缀 `agentflow_e2e_*`，彼此无干扰。

## 3. 精准失败复现命令

```powershell
# 单个单元测试文件复现（示例：权限守卫 / 图算法 / SSE 分帧 / 运行去重）
pnpm --filter @agentflow/api exec vitest run tests/permissions.guard.test.ts
pnpm --filter @agentflow/workflow-core exec vitest run tests/graph.test.ts tests/variables.test.ts tests/engine.test.ts
pnpm --filter @agentflow/stream-client exec vitest run tests/stream.test.ts
pnpm --filter @agentflow/web exec vitest run src/features/workflow-runs/run-state.test.ts src/features/workflow-runs/RunDebugDetail.test.ts

# 单个集成测试套件复现（需先确保本地 PostgreSQL 与 Redis 已运行）
pnpm --filter @agentflow/database db:test
pnpm --filter @agentflow/worker build:integration
pnpm --filter @agentflow/worker test:integration
pnpm --filter @agentflow/api test:integration -- tests/integration/runs.integration.test.ts

# 全链路 E2E 复现（自动建隔离库、migrate、幂等 seed 并拉起真实 API/Worker/Chrome）
pnpm build
pnpm test:e2e
```
