# ADR-0007: 首版持久层模型与事件不可变边界

- 日期：2026-11-23
- 状态：0C Schema、migration 与数据库运行行为均已实机验证

## 背景

0A 冻结的执行快照和事件游标需要落实为数据库约束。阶段 6A 的发布流程尚未实现，执行历史也必须在其完成前具备稳定的定义快照；Worker 未来需要复用数据库访问能力，但不能依赖 Nest API 的业务模块。

## 决策

- 在 `packages/database` 集中 Prisma ORM 7 schema、生成的 Client、`@prisma/adapter-pg` 工厂、参数化 vector 查询、migration 和本地 Seed。API 只在 Nest DatabaseModule 包装生命周期；Worker 后续直接依赖该包。
- `Workflow` 持有当前草稿 JSON、revision 与 schema 版本；`WorkflowVersion` 持有已发布不可变快照；`WorkflowRun` 始终持有运行时定义快照、revision、hash 与 schema 版本。`workflowVersionId` 可空，以允许发布功能完成前的草稿运行。
- `WorkflowVersion` 由 PostgreSQL trigger 禁止 UPDATE/DELETE；`RunEvent` 由 trigger 禁止 UPDATE/DELETE。`(runId, seq)` 建唯一约束，事件类型由 SQL CHECK 与共享 `event-protocol` union 对齐。
- 运行与节点历史使用 Restrict 外键，常规清理不级联删除执行证据。实体包含必要时间戳、workspace 归属、状态枚举与查询索引。
- KnowledgeBase / KnowledgeDocument 只保存基本元数据与处理状态；不提前引入 Chunk、Embedding 或文档解析模型。
- 通过 Prisma 7 的官方 config datasource 和 PostgreSQL Driver Adapter 连接。pgvector 通过正式迁移 SQL 执行 `CREATE EXTENSION IF NOT EXISTS vector`；因为 Prisma 7 对 vector 类型不是可移植的原生字段映射，距离查询集中在参数化函数，不散落到业务层。
- 本地测试只接受 loopback `agentflow_test` 数据库、使用 loopback Redis 的 DB 15 和命名空间键。脚本不得清空数据库或 Redis；Compose 正常 down 保留具名卷。

## 后果与边界

- Prisma schema、初始 migration、共享 TypeScript 状态契约、数据库 contract tests 必须一起维护。数据库 trigger / CHECK 是手写 migration 内容，后续 schema 变化需在 migration 里显式保留。
- Compose 固定 PostgreSQL 18 + pgvector 0.8.7、Redis 8.10.1 Alpine，名称带独立 Compose project，端口默认绑定 127.0.0.1 并可由环境覆盖。
- Worker 可以直接使用 database package，但不得把 API 模块注入其进程。
- 0C-R 已在 Docker 环境真实验证 migration、CRUD、vector、Redis 和具名卷持久化；用户确认 0C 完成后，1A 门禁已解除。

## 实际验证状态

已实际执行 Prisma 7.10.1 CLI、`prisma generate`、`prisma validate`、数据库包 TypeScript 检查、空库 migration、触发器、CRUD、pgvector、Redis、服务 readiness 与容器重启持久性验证，详见 `docs/progress/0C.md`。
