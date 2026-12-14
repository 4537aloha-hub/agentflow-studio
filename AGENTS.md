# AgentFlow Studio 工程协作约定

## 阶段边界

- 严格按 docs/roadmap.md 和《AgentFlow_Studio_Codex_32_Stages.md》逐阶段实施；每次只做用户明确指定的阶段。
- 完成一个阶段后记录 docs/progress/<阶段ID>.md，并停止等待人工验收，不自动进入下一阶段。
- 开发前阅读 docs/architecture/architecture.md、docs/decisions/ 和已验收阶段报告；保留既有功能和文件。

## 依赖方向

- apps/web、apps/api、apps/worker 可依赖 packages；apps 之间禁止互相 import。
- packages 不依赖 apps；workflow-core 保持无 IO，不依赖 Vue、Nest、数据库、Redis、网络或模型 SDK。
- WorkflowDefinition 与 Vue Flow 画布对象分离；服务端必须重新校验数据和权限。
- BullMQ 只调度运行任务；DAG 分支与依赖语义属于 workflow-core。

## 安全和验证

- 模型/工具密钥仅由服务端处理；不得写入浏览器包、日志、队列 payload 或 RunEvent。
- 禁止任意脚本/终端执行；外部请求必须使用受控工具和安全策略。
- 测试输出、构建结果、性能指标和 Git 状态必须来自实际执行；未运行项写明原因。
- 不执行未经用户授权的生产部署、远程推送、清库或破坏性 Git 操作。
