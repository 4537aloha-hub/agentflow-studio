# ADR-0013：工作流变量引用语法与静态可达性

- 日期：2026-11-25
- 状态：阶段 2D 采纳
- 关联：ADR-0002、ADR-0009、ADR-0010、ADR-0011、ADR-0012

## 背景

阶段 2D 需要在节点配置中引用其他节点声明的输出，同时兼容 WorkflowDefinition 1.0、Vue Flow 受控编辑状态和 2C 动态表单。静态分析不能把“节点可能产生的输出声明”描述成已发生的运行数据，也不能把画布坐标当作控制流关系。

## 决策

1. 变量解析、JSON Schema 到静态变量类型的映射、输出字段解析、连线可达性、类型兼容性和诊断放在无 IO 的 `packages/workflow-core/src/variables.ts`。分析入口直接接收 `WorkflowDefinition`，不读取 Vue Flow 节点对象。
2. 节点的静态数据输出契约由 `@agentflow/node-contracts` 的 `NodeDefinition.outputSchemas` 声明。输出数据字段 Schema 与 Vue Flow 输出 Handle 分开；配置不改变节点类型或端口标识。Start 的输出结构直接由既有 `WorkflowDefinition.inputs` 提供，不新加重复的入口 Schema 字段。
3. 引用格式为 `{{<nodeId>.<outputPort>[.<property>][<index>]...}}`，例如 `{{start-123.output.profile.name}}` 和 `{{start-123.output.items[0].name}}`。节点 ID 支持 ASCII 字母、数字、连字符、下划线；属性名仅支持 ASCII 标识符（字母、`_`、`$` 起始，后续为字母、数字、`_`、`$`），数组只支持非负整数下标。特殊属性名不能经引用语法访问；`__proto__`、`prototype`、`constructor` 明确拒绝。解析使用纯字符串扫描，无 DOM、`eval` 或动态代码执行，位置以 JavaScript 字符串 UTF-16 code unit 的左闭右开偏移表示。
4. 静态变量类型包含 string、number（JSON Schema integer 归并为 number）、boolean、object、array、null、unknown；对象属性带可选标记，支持嵌套 properties、数组 items 和开放对象的未知附加属性。未知类型保持 unknown，不能当成任意具体类型兼容。
5. 边的 source/target、端口 ID 必须与当前已注册 NodeDefinition 匹配，之后才参与可达性。上游关系用有 visited 集合的图遍历处理；分析不检查完整 DAG 合法性，不做拓扑排序。节点间双向可达的循环依赖会被标记并拒绝引用，避免把偶然坏数据视为有确定顺序。
6. Condition 的 `true` / `false` 仍是控制流 Handle。引用 Condition 自身的分支输出时，输出端口同时作为值的分支来源：`true.result` 只允许在 true 分支后访问，反向引用标记 `branch_conflict`；多分支合并或无法证明每条路径均产出数据的引用标记 `conditional` 并禁止应用。该规则刻意保守，完整 join 与必经路径语义归入 2E。
7. 节点字段通过 `variableMode: 'interpolation'` 显式声明是否接受文本变量。当前支持字符串配置字段，不将变量模板写入 number、boolean 等 Zod 类型字段，也不进行隐式强制转换。节点输入参数中可声明 number/boolean/object/array，但它们在文本插值字段中因类型不符而不可选。
8. 已声明静态输出目前为：Start 的工作流入口字段；Template 与 LLM 的 `output.text: string`；Condition 的 `true.result: boolean` 和 `false.result: boolean`；HTTP 的 `output.statusCode: number`、开放 `output.headers` 对象与 `output.body: unknown`；Knowledge 的 `output.results: array<unknown>`；Agent 的 `output.result: unknown`。兼容占位节点的 `output.value` 为 unknown。未知节点不提供推测输出字段。
9. Start 输入编辑直接更新当前页面内存中的 `WorkflowDefinition.inputs`。工作流定义版本保持 1.0，序列化/反序列化无需迁移；服务端草稿保存仍待后续阶段。引用文本失效时保留原始字面内容并在字段展示诊断，不做静默删除。
10. 编辑器将变量分析缓存键限制在 workflow input Schema、节点 ID/type/version/name 和边端口关系上。位置变化不改变语义键，不重建纯图分析；变量候选列表按分析对象与目标节点 ID 缓存。未知节点/无效端口边不参与可达性。

## 后果

- 变量编辑状态可由服务端在将来通过相同 `WorkflowDefinition` 和共享静态输出契约重新校验；当前仍仅做本地静态编辑与诊断。
- 字段名、节点 ID 的语法限制是有意约束，避免含糊解析和危险属性访问。若未来需要支持带空格或点号的键名，必须引入明确的引用转义语法并补充兼容测试。
- `unknown`、分支条件态和循环依赖都不会被当作确定可用变量；用户可能需要更明确声明输出或调整连线。
- HTTP body、Knowledge item、Agent result 没有在当前契约中被具体化；UI 不显示其猜测字段。
- 此 ADR 不包含运行时变量求值、执行器、DAG 完整校验、自动保存或 Undo/Redo。

## 验证

`workflow-core` 测试覆盖语法扫描、span、危险属性拒绝、节点输出类型、嵌套与数组路径、字段可选性、类型兼容、直接/传递上游、下游/自引用/断线/删节点、未知字段/节点/端口、Condition 分支和循环依赖。Web 测试覆盖 Start 输入声明、变量搜索与插入、光标保留、错误阻止应用、失效引用保留和 viewer 只读。
