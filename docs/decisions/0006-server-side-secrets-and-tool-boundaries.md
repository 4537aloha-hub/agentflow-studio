# ADR-0006: Provider 密钥与工具执行仅在服务端

- 日期：2026-11-23
- 状态：阶段 0A 设计接受，待 1B/3C/4A–4C 实施

## 背景

LLM、RAG 和 Agent 节点会接触用户凭据、文档、业务 API 和外部副作用。把密钥或任意代码直接暴露到浏览器/Worker job payload 会造成凭据泄漏、越权和网络攻击面。

## 决策

- 浏览器配置只引用 workspace 范围内的 modelProfileId/credentialRef；API/Worker 再经服务端权限检查解析密钥。
- 密钥加密存储或通过受控部署 secret 注入；不得返回、日志记录或写入 RunEvent/队列 payload 的明文。
- 初期实现 MockProvider（明确显示 Mock）和一个服务端 OpenAI-compatible provider；没有用户提供密钥时不得声称真模型已验证。
- Node registry 仅加载仓库内受控 Executor；不实现任意 JS/Python/命令执行节点。
- HTTP 工具实施 host allowlist、DNS/IP/私网/metadata 拒绝、redirect 重校验、超时、响应大小限制、输出脱敏与审计。
- 工具副作用采取显式授权、有限重试、幂等键；高风险工具后续经 Human Approval checkpoint。

## 影响

Provider/工具调用由 Worker 承担，API 与浏览器拿不到密钥；本地 Mock 可无付费服务验证状态机。真实模型验收必须使用用户自己的安全配置，并只记录实际 usage。

## 验证

1B 覆盖 workspace RBAC；3C 用 Mock 和可选真实 Provider 验证密钥不出现在日志；4A 覆盖 SSRF/redirect；4B 覆盖工具参数/schema 与预算；4C 覆盖审批、拒绝、超时和重复点击。
