# ADR-0005: Node/NestJS/Prisma/PostgreSQL/pgvector 基线候选

- 日期：2026-11-23
- 状态：0C 的 Prisma 7.10.1 Client、PostgreSQL、Redis、pgvector 运行集成验证通过

## 背景

项目固定 Vue 3/TypeScript，后端使用 NestJS、PostgreSQL 和 Prisma；RAG 需要 pgvector。官方产品版本在快速演进，不能把预览版当成已经验证的稳定依赖。

## 决策

- 本机 Node.js 24.18.0、pnpm 10.30.3 已在 0B 固定。NestJS 12.6.0 的三个核心包声明 Node >=20；本机 Node 24.18.0 下 NestFactory bootstrap、编译、自动 HTTP 测试及独立 GET /api/health 请求均成功，因此本项目当前基线采用 Node 24.18.x。此实测只覆盖本阶段安装的 Nest 核心包与 API 骨架，不代替对后续 Nest 周边插件或生产部署矩阵的兼容验证。
- 选 NestJS 12，所有 @nestjs 核心包同 major；0B 未提前引入 config/validation/swagger 等非本阶段模块。Nest 12 CLI generator 的 Node 条件来自官方迁移文档，当前本机版本满足其要求。
- 选 Prisma ORM 7 GA 作为初始 ORM。官方当前将 ORM 8 标为 RC；不在首个 DB 基础阶段引入 RC/API 迁移风险。ORM 8 到 GA 后另行评估。
- 选 PostgreSQL 18 为本地/CI 目标版本；它有官方支持周期，pgvector 官方镜像标签覆盖 pg18。PostgreSQL 19 于 2026-11-19 才首发，待 Prisma、pgvector 镜像与部署平台做兼容验证后再考虑。
- 选 pgvector 0.8.7 候选版本。对 Prisma ORM 7 使用迁移 SQL 安装 extension，将未原生映射的 vector 列标为 Unsupported，并通过仓储封装参数化 SQL。TypedSQL 在 Prisma ORM 7 仍属 Preview，只有评估收益并实测后才可采用。
- Redis/BullMQ 按官方 Redis >=6.2 作为队列最低线；Redis 设持久化策略、maxmemory-policy=noeviction、健康检查和优雅退出。
- 0C 稳定版精确依赖固定为 `prisma/@prisma/client/@prisma/adapter-pg 7.10.1`、`pg 8.23.1`、`ioredis 5.11.1`；`pgvector/pgvector:0.8.7-pg18` 与 `redis:8.10.1-alpine` 是 Docker Compose 固定镜像标签。Prisma 7 官方 Node engine range 包含 Node 24；本机已在 Node 24.18 运行 CLI、生成 Client、validate Schema。
- API/Worker 共用独立 `packages/database`。API 的 Nest services 只包装生命周期和 health，不形成通用 Repository 层；Worker 后续可直接复用 Prisma Client 工厂。

## 影响

Nest 12.6.0 API 在 Node 24.18.0 下已完成本机 build、Nest bootstrap 与 HTTP 实测。Nest 官方应用兼容表未单独枚举 Node 24，这项实测是本项目当前依赖集的兼容证据，不等同于对所有 Nest 插件/生产环境的保证。0C 已完成 migration、Prisma CRUD、pgvector 扩展/距离查询、Redis PING/TTL、API readiness 和容器持久化的真实运行验证。向量字段尚未加入业务模型，当前只提供参数化底层查询封装，RAG 仍在 5A–5C。

## 变更条件

如果 0B 的 Nest 插件 peer range、0C Prisma migration、PostgreSQL 18 pgvector 镜像或 CI runner 有冲突，记录 ADR 变更后选择仍受支持且可复现的版本；不得只为消除告警而升级/替换框架。

## 主要资料

- [NestJS compatibility](https://docs.nestjs.com/faq/versions)
- [Prisma release status](https://www.prisma.io/docs/orm/release-status)
- [Prisma 7 PostgreSQL extensions](https://www.prisma.io/docs/orm/v7/prisma-schema/postgresql-extensions)
- [PostgreSQL support policy](https://www.postgresql.org/support/versioning/)
- [pgvector upstream](https://github.com/pgvector/pgvector)
