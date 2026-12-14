# AgentFlow Studio

AgentFlow Studio 是 Vue 3、TypeScript、NestJS 和独立 Node Worker 组成的 AI 工作流平台工程。当前提供前端、API、Worker、共享契约和数据库访问骨架；Docker 不可用时，PostgreSQL/Redis 的真实运行验收仍需在具备 Docker Desktop 的环境完成。

## 环境

- Node.js 24.18.0
- pnpm 10.30.3
- Windows/macOS/Linux 均可开发；本阶段不依赖 Docker、PostgreSQL 或 Redis

复制 .env.example 为 .env，使用仅用于本机开发的值覆盖占位密码。不要把真实密钥提交到 Git。数据库连接与本地 infra 启动依赖 `.env`。

## 安装与启动

```sh
pnpm install
pnpm dev:web
pnpm dev:api
pnpm dev:worker
```

API 健康检查地址：http://localhost:3000/api/health

## 本地 PostgreSQL 与 Redis

```sh
pnpm infra:up
pnpm infra:status
pnpm db:generate
pnpm db:migrate
pnpm db:seed
```

正常停止使用 `pnpm infra:down`。该命令保留 Compose 数据卷；不要使用 `down -v`。PostgreSQL/Redis 只绑定 127.0.0.1。数据库集成测试使用独立的 `agentflow_test` 数据库和本机 `REDIS_TEST_URL`，由 `pnpm db:test` 运行。

## 工程检查

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

工作区包由 pnpm workspace 管理。PostgreSQL、Redis、Prisma 和真实模型 Provider 按后续阶段接入。
