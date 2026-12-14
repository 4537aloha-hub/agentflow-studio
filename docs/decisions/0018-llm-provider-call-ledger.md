# ADR-0018 服务端模型调用与持久化保护

日期：2026-11-27

## 模型调用边界

Worker 只加载一个服务端配置，工作流保存模型配置 ID、Prompt 与模型参数。API 复用 3A 编译器验证节点、数据流与预算。执行核心仅消费注入的函数和原有变量解析逻辑。Worker 的 Provider 把参数转换成非流式 Chat Completions，并提供独立的 Mock 实现。模型供应商支持范围按已配置模型确认，参数拒绝不会触发自动兼容重试。协议依据见 [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)。

线上地址必须匹配管理员批准的 HTTPS Origin，连接仅使用经过地址范围检查的 IPv4 DNS 结果，保留原域名做 TLS 校验。客户端禁止重定向，无自动重试。可选的旧版 `max_tokens` 和温度省略能力由服务端明确配置。测试模式可以显式使用 IPv4 回环 HTTP，其他环境拒绝该路径。

## 调用记录与恢复

- PostgreSQL 的唯一逻辑调用是 `(runId, nodeId)`。开始发请求前写入 `in_flight`，保存 attempt、供应商、配置模型、请求哈希和起始时间，事务成功后才发送。
- 领取和写回时锁定 WorkflowRun 行并核对 attempt 和租约。运行接管时，旧 `in_flight` 记录转为 `indeterminate`。SQL 约束阻止覆盖终态及删除历史。
- 成功先持久化经脱敏的文本、usage 和响应标识。遇到 Worker 重执行，相同请求使用这个结果。明确拒绝保存 `failed`，传输中断、超时、5xx、异常响应或丢失进程状态保守地记作 `indeterminate`。两种失败状态均停止对同一逻辑调用发请求。
- 数据库错误交回原有 3B 有限恢复机制。若外部成功与入库之间发生中断，新 attempt 会将未决调用标为不确定。该窗口中的响应和费用需通过供应商账单或请求记录核对。
- LLM `output.text` 与原静态端口兼容。NodeRun 另存非流式响应的模型标识、耗时、结束原因、响应 ID 和已知 usage。RunEvent 沿用 3B 事务及 seq 并发保护。

## 已批准的上限

每个运行最多四个 LLM 节点，每节点最多请求 4096 个 Token。渲染后的消息 JSON 限制为 48 KB，响应体 128 KB，文本 64 KB。单次请求受供应商配置时限和剩余运行时间约束。Worker 并发沿用 3B，默认 1、配置范围 1 至 8，跨 Worker 的总并发由部署实例数控制。
