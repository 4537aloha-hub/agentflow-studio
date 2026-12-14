# ADR-0021 安全 HTTP 工具执行与外部调用账本

日期：2026-11-27

## 状态

已接受，阶段 4A。

## 背景

HTTP Request 节点会让工作流作者影响服务端出站请求，形成 SSRF、DNS 重绑定、凭据落库、响应资源耗尽和副作用重复提交风险。HTTP 请求在工作流执行期间也可能因 Worker 租约失效而无法判断远端是否已经处理。

## 决策

1. 只有独立 Worker 执行 HTTP 请求。`workflow-core` 只编译强类型请求并调用注入的执行器回调，不依赖网络、NestJS、Prisma 或 Redis。
2. 服务端通过 `HTTP_ALLOWED_ORIGINS` 配置精确来源名单，按规范化 scheme/hostname/port 完全匹配。生产仅 HTTPS；非生产的 HTTP 也必须显式列入名单。未配置时 fail closed。工作流不能扩展名单。
3. URL 使用 WHATWG `URL` 解析。禁止 userinfo、fragment、IP literal、非 HTTP(S)、未批准端口/来源、超长 URL 和凭据类 Query 名称。变量解析后再次执行完整安全校验。
4. 通过 DNS A/AAAA 解析检查全部目标地址；若含非公网单播地址则整体拒绝。Node HTTP(S) 请求使用自定义 `lookup` 固定到已校验地址、`agent: false` 禁止连接复用；TLS 保留原始主机 SNI 与证书验证。Worker 使用 Node 核心 HTTP 客户端，不读取环境代理。首版拒绝所有重定向。
5. Header 和 Query 中疑似认证、Cookie、Token、Secret、Credential、Password、Key、Session、Signature 等名称由共享 `node-contracts` 规则拒绝；同时拒绝 Host、代理控制及 hop-by-hop Headers。没有 Secret Vault 时不支持在工作流定义中保存服务凭据。
6. 请求/响应体、超时和响应字节数都由服务端上限再次约束。只接受 JSON 或文本，不执行 HTML/JavaScript；仅持久化允许的响应 Header。用户配置的重试次数仅适用于 GET 且有上限；已发送或结果不确定的请求不重发。
7. `HttpCall` 以 `(runId,nodeId)` 唯一标识一次逻辑外部调用，保存请求摘要、来源、状态和受大小限制的结果，不保存请求 Body/Header 或凭据。每次改写均先验证 WorkflowRun 当前租约和 execution attempt。
8. `in_flight` 调用在 Worker 接管时转成 `indeterminate`。成功结果可复用；未知结果永不自动重发。该机制尽可能降低重复副作用，不声称外部 exactly-once。
9. RunEvent 仍以 PostgreSQL 为事实来源，Redis 只负责既有的实时通知。HTTP 结果作为 NodeRun 输出供已有调试 API 使用，不将请求凭据写入 RunEvent。

## 后果

- HTTP 节点默认不可调用任何目标，部署者必须明确配置批准的 origin。
- 需要身份认证的目标在 Secret Vault/受控凭据引用实现前不受支持。
- DNS 地址绑定、TLS 校验和关闭重定向共同保护应用层请求；生产部署仍应对 Worker 加出站防火墙/网络策略，限制可访问网段和端口。
- 请求结果不确定时需要人工核查远端后再决定是否创建新运行，不能通过重试旧运行恢复。
- 本地 HTTP 测试使用仅存在于 integration-test Worker 入口的注入式 Transport；普通 Worker 没有 SSRF 绕过开关。
