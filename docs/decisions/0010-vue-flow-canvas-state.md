# ADR-0010：Vue Flow 画布状态与草稿映射

- 日期：2026-11-24
- 状态：阶段 2A 采纳
- 关联：ADR-0002、ADR-0009

## 背景

阶段 1C 已将 `WorkflowDefinition` 1.0 和 `WorkflowDraftLayout` 1 作为持久化草稿契约。画布库还包含选中态、测量信息、端口句柄、视口和交互事件，不能直接作为业务定义写入 API。阶段 2A 需要先建立可交互画布，同时为 2B 节点声明、2E 图校验和 2F 撤销/自动保存保留可控边界。

## 决策

1. Vue 3.5.46 与官方 Vue Flow 2 要求 Vue `>=3.5.27` 兼容。使用稳定版 `@xyflow/vue@2.0.3`；节点、边、视口、背景、控件和缩略图均从一个包导入。该版本的官方 API 使用 `NodeChangeset` / `EdgeChangeset`、`screenToFlowPosition`、独立的 `v-model:viewport`，不混用 1.x 的 `@vue-flow/*` 包和 API。
2. 节点和边使用受控状态：将 `nodes`、`edges` 作为单向属性传入 Vue Flow，在变更集事件中执行 `applyTo` 后更新 Vue 的浅层状态。只读时只接受选择态更新，并拒绝新增、删除、移动和连线；删除节点时同步过滤相连边。视口使用独立的双向绑定，保持与节点/边业务状态分开。
3. `workflow-canvas` adapter 单向把 `WorkflowDefinition` 与 `WorkflowDraftLayout` 投影为 `EditorNode` / `EditorEdge` / viewport；反向序列化时仅导出版本化节点、端口连接及布局位置，不导出 Vue Flow 选择态、测量态或 UI 字段。节点类型名称、配置和 definitionVersion 在映射中保留。
4. 2A 仅提供 `core.start`、`core.end`、`core.placeholder` 三种可交互节点；不建立完整 NodeDefinition 注册器或运行时。未知节点使用兼容节点视图保留类型和配置；缺少位置使用稳定的网格回退，引用不存在节点或重复的边会显示为告警并从画布过滤。
5. 连线只检查源/目标节点、源输出句柄、目标输入句柄、重复边及自连接；不实现 2E 的完整 DAG、环检测、拓扑和端口类型系统。拖入画布位置统一通过 Vue Flow `screenToFlowPosition` 转换，以适配当前 viewport zoom 和平移。
6. 2A 读取 1C 的真实工作流和草稿 GET API，不写入 Draft PUT。所有编辑只存在于页面内存，界面显示未保存状态，路由离开/刷新发出丢失提示。owner/editor 在桌面端可编辑，viewer 和窄屏只读；服务端工作流和 workspace 权限保持 1C 规则。

## 后果

- 受控模式让后续可以在统一变更入口实现 Undo/Redo、校验和持久化，无需替换 Vue Flow 的交互内核。
- 临时编辑不能跨刷新恢复；2F 必须处理实际草稿保存、revision 冲突、保存状态、撤销/重做与刷新恢复。
- 2B 应提供可扩展的节点定义与视图映射，并兼容未知定义；不能把 `core.*` 临时类型误认为完整节点注册协议。
- 2E 需要在现有端口方向基础上增加服务端复核所需的完整图校验；本阶段的连线检查不提供执行安全保证。

## 验证

2A 测试覆盖工作流契约映射、布局回退、未知节点、无效边、连线合法性、删除孤立边、节点 ID 和 zoom-aware 坐标转换。页面测试覆盖真实 GET 请求接入点、加载错误/重试、只读和 workflow ID 切换清理。真实浏览器手工交互留在阶段验收步骤中；任何未实际运行的浏览器流程均不声称通过。
