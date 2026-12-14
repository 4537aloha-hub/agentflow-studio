# ADR 0012：节点配置 Schema 与表单提交语义

- 日期：2026-11-25
- 状态：阶段 2C 采纳
- 关联：ADR-0002、ADR-0009、ADR-0011

## 背景

阶段 2B 已提供 NodeDefinition 元数据和节点组件，但配置只作为 JsonValue 展示。2C 需要 Web 与未来 API 共用的字段定义、可推导的 TypeScript 配置类型和运行时校验。工作流保存仍由后续 2F 接入；当前表单不能把应用配置描述成服务器持久化。

## 决策

1. `@agentflow/node-contracts` 使用稳定版 Zod 4 定义按节点类型索引的配置 Schema，导出 `NodeConfig<T>` 推导类型、字段元数据和统一校验结果。Schema 只包含 JSON 可表示的配置值，不依赖 Vue、Nest、数据库、网络或模型 SDK。
2. `NodeDefinition.configSchemaVersion` 独立于 `WorkflowDefinition.schemaVersion` 和 `WorkflowNodeInstance.definitionVersion`。2C 不修改 WorkflowDefinition 1.0；新增配置项使用 Schema 默认值兼容旧配置中缺少的字段，未知字段仍严格拒绝，避免静默丢失或接受拼写错误。
3. Web Inspector 根据字段元数据渲染文本、文本域、数字、枚举、引用和字符串列表控件。Zod 错误按字段路径显示；未知字段等对象级错误显示在表单级。只有完整校验成功时才允许“应用配置”。
4. 表单输入先保留为以 nodeId 为键的本地草稿。切换选中节点不丢失合法或待修正内容；提交时将 Zod 解析后的 JsonValue 通过不可变 adapter 同步到画布 Node data 和 WorkflowNodeInstance.config，不直接修改 Vue Flow 对象内部引用。
5. “恢复默认值”和“应用配置”只改变当前页面内存中的画布草稿；仍显示现有未保存状态，刷新/离开会丢弃改动。2C 不实现 Draft PUT、自动保存、revision 冲突或 Undo/Redo。
6. LLM 的 `modelProfileId` 是模型配置引用字段。项目还没有真实模型配置目录/API，本阶段仅从当前画布已有引用提供浏览器建议并允许输入 ID，不内置虚构模型选项，也不调用模型。HTTP、知识库和 Agent 引用同样不伪造目录数据。
7. Condition 保存比较字段、运算符和值，Schema 负责字段与条件规则完整性；画布仍只展示配置，2E 才实现图算法，后续执行阶段才解释表达式。

## 后果

- API 后续可复用 `node-contracts` 的 `validateNodeConfig` 对类型/version 配置重新校验，而不信任浏览器。
- 添加节点参数时需同步更新默认配置、Zod Schema 和字段元数据，并通过注册/Schema 对齐测试；不得仅在 Vue 模板硬编码业务表单。
- Zod 是共享包运行时依赖，会进入 Web 构建包；当前不增加 JSON Schema 转换层，避免维护双份约束。若未来 API 需要对外发布 JSON Schema，应增加经过测试的投影方式。
- 未接入模型/知识库选择服务是可见限制，不会以演示数据掩盖。

## 验证

`node-contracts` 测试覆盖类型推导、必填、枚举、数值范围、未知字段、旧配置新增字段默认值和未知节点类型。Web 测试覆盖八类字段表单生成、字段级错误、阻止无效提交、恢复默认、viewer 禁止编辑、节点切换保留未应用草稿，以及配置的不可变画布/WorkflowDefinition 同步。
