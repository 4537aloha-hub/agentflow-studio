# ADR-0001: pnpm 模块化 Monorepo，保持模块化单体

- 日期：2026-11-23
- 状态：阶段 0A 设计接受，待 0B 实施

## 背景

项目需要共享 Workflow、Node、Event 类型，同时有 Vue Web、Nest API 和异步 Worker 三种运行入口。项目规模与团队规模不支持一开始引入微服务网络、独立发布流水线和跨服务事务。

## 决策

- 用 pnpm workspace 管理 apps/web、apps/api、apps/worker 和 packages/*。
- Web、API、Worker 是三个可独立启动/部署的应用；API 内部按领域 Nest module 划分，Worker 内部按 job/executor/adapter 划分。
- PostgreSQL 是业务状态唯一权威源，Redis/BullMQ 只承担后台作业调度。
- 共享协议包不依赖应用层；允许 Web/API/Worker 共同依赖 packages，但 apps 之间不互相 import。
- 只有存在独立扩缩容或安全隔离证据时，才讨论拆服务。

## 影响

可跨前后端统一校验和类型；部署仍然简单。需要遵循依赖方向并防止 shared package 膨胀。具体 pnpm/Node/TypeScript 锁定在 0B。

## 验证

0B 证明 workspace 安装、各 app 单独启动和根级任务可运行；模块之间禁止反向依赖。当前尚未实施。
