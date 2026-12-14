# ADR 0009：应用/工作流管理与草稿一致性

- 状态：已采纳（2026-11-24）
- 范围：阶段 1C
- 关联：ADR 0002、ADR 0007、ADR 0008

## 背景

0C 已建立 Application、Workflow、WorkflowVersion 和运行历史模型，但平台仍需要真实的工作空间级管理接口。应用和工作流可能已经关联不可变发布版本、WorkflowRun、NodeRun 与 RunEvent；物理删除会破坏可追溯性。阶段 2A 画布还未实现，因此当前持久化定义必须保持与 Vue Flow 编辑器对象分离。

## 决策

1. 所有 Application/Workflow 查询和写入都同时以 `workspaceId` 与资源 ID 限定；创建 Workflow 时必须校验父 Application 属于该 workspace 且未归档。HTTP 层复用 1B `owner/editor/viewer` 权限：全部角色可读，owner/editor 可写，Application 归档仅 owner 可执行。
2. 通过增量 migration 为 Application 增加标准化 `nameKey` 唯一约束，并给 Workflow 增加描述和草稿最后修改人外键。已应用的 0C migration 保持不变。
3. Workflow 草稿由 `WorkflowDefinition` JSON 和独立的版本化 `WorkflowDraftLayout` JSON 组成。当前草稿 Schema 为 `1.0`，布局契约版本为 `1`。WorkflowDefinition 不承载画布组件状态，也不在本阶段执行 DAG/端口语义校验。
4. Draft 保存使用 `expectedRevision` 做比较并递增的乐观锁。陈旧修订返回 `409 DRAFT_REVISION_CONFLICT` 和当前修订号；服务端校验 Schema 版本、workflowId、基本节点/边结构及 JSON 数据。
5. 复制工作流生成新的 workflowId，更新定义中的 workflowId，深拷贝草稿布局/定义，不复制发布版本或运行历史。
6. Application 与 Workflow 通过软归档隐藏默认列表项。Application 有未归档 Workflow 时拒绝归档；归档采用事务并与新 Workflow 创建对父应用行的更新串行化，防止并发创建绕过保护。WorkflowVersion、WorkflowRun、NodeRun、RunEvent 不级联删除。
7. 已归档 Application 下的工作流仍可只读查询，历史记录不会因为父应用归档而从查询 API 消失。

## 后果

- 应用名称在同一工作空间内不允许大小写归一化后重复；同一应用内工作流名称唯一。重复创建返回冲突，避免并发重复记录。
- 页面提供 JSON 草稿查看/保存，画布编辑入口明确禁用并标记阶段 2A；不会把 Vue Flow 内部对象写进定义。
- 服务端实现、迁移和真实隔离数据库用例共同验证租户边界、revision 冲突、父子归属和软归档行为。
- 后续若需要恢复归档、更多应用类型或发布/画布契约扩展，应通过独立 API/ADR 和增量 migration 实现。
