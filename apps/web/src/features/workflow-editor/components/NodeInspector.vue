<script setup lang="ts">
import { computed } from 'vue';
import type { JsonSchema, JsonValue } from '@agentflow/shared-types';
import type { VariableAnalysis } from '@agentflow/workflow-core';
import { START_NODE_TYPE } from '@agentflow/node-contracts';
import type { EditorEdge, EditorNode } from '../canvas/types';
import NodeConfigForm from './NodeConfigForm.vue';
import type { DatasetOption } from './NodeConfigForm.vue';
import StartInputsEditor from './StartInputsEditor.vue';

const props = defineProps<{
  workflowId?: string | undefined;
  node: EditorNode | null;
  selectedCount: number;
  edges: EditorEdge[];
  canEdit: boolean;
  modelProfileOptions?: readonly string[];
  datasetOptions?: readonly DatasetOption[];
  workflowInputs?: JsonSchema;
  variableAnalysis?: VariableAnalysis | null;
}>();
const emptyWorkflowInputs: JsonSchema = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
};
const emit = defineEmits<{
  applyConfig: [nodeId: string, config: JsonValue];
  updateWorkflowInputs: [schema: JsonSchema];
}>();
const relatedEdges = computed(() =>
  props.node
    ? props.edges.filter((edge) => edge.source === props.node?.id || edge.target === props.node?.id)
    : [],
);

function onApplyConfig(nodeId: string, config: JsonValue) {
  emit('applyConfig', nodeId, config);
}
</script>

<template>
  <aside class="editor-panel editor-inspector" aria-label="节点属性">
    <div class="editor-panel__heading">
      <div>
        <h2>属性</h2>
        <p>选择一个节点查看基础信息</p>
      </div>
    </div>

    <div v-if="selectedCount > 1" class="editor-inspector__empty">
      已选择 {{ selectedCount }} 个节点。多选仅用于画布操作。
    </div>
    <div v-else-if="!node" class="editor-inspector__empty">尚未选择节点。</div>
    <template v-else>
      <dl class="editor-inspector__details">
        <div>
          <dt>节点 ID</dt>
          <dd :title="node.id">{{ node.id }}</dd>
        </div>
        <div>
          <dt>类型</dt>
          <dd>{{ node.data.contractNode.type }}</dd>
        </div>
        <div>
          <dt>定义版本</dt>
          <dd>{{ node.data.contractNode.definitionVersion }}</dd>
        </div>
        <div>
          <dt>节点说明</dt>
          <dd>{{ node.data.nodeDefinition?.description ?? '此类型未注册，按兼容视图展示。' }}</dd>
        </div>
        <div>
          <dt>坐标</dt>
          <dd>{{ Math.round(node.position.x) }}, {{ Math.round(node.position.y) }}</dd>
        </div>
      </dl>

      <NodeConfigForm
        :workflow-id="workflowId"
        :node="node"
        :can-edit="canEdit"
        :model-profile-options="modelProfileOptions ?? []"
        :dataset-options="datasetOptions ?? []"
        :variable-analysis="variableAnalysis ?? null"
        @apply-config="onApplyConfig"
      />

      <StartInputsEditor
        v-if="node.data.contractNode.type === START_NODE_TYPE"
        :workflow-inputs="workflowInputs ?? emptyWorkflowInputs"
        :can-edit="canEdit"
        @update-workflow-inputs="emit('updateWorkflowInputs', $event)"
      />

      <div class="editor-inspector__port-groups">
        <section aria-label="输入端口">
          <h3>输入端口</h3>
          <ul v-if="node.data.inputPorts.length">
            <li v-for="port in node.data.inputPorts" :key="port.id">
              <span>{{ port.label }}</span>
              <code>{{ port.id }}</code>
            </li>
          </ul>
          <p v-else class="editor-panel__note">无</p>
        </section>
        <section aria-label="输出端口">
          <h3>输出端口</h3>
          <ul v-if="node.data.outputPorts.length">
            <li v-for="port in node.data.outputPorts" :key="port.id">
              <span>{{ port.label }}</span>
              <code>{{ port.id }}</code>
            </li>
          </ul>
          <p v-else class="editor-panel__note">无</p>
        </section>
      </div>

      <section class="editor-inspector__connections" aria-label="连接信息">
        <h3>连接</h3>
        <p v-if="relatedEdges.length === 0" class="editor-panel__note">暂无连接</p>
        <ul v-else>
          <li v-for="edge in relatedEdges" :key="edge.id">
            <span>{{
              edge.source === node.id
                ? `输出 ${edge.sourceHandle ?? 'output'}`
                : `输入 ${edge.targetHandle ?? 'input'}`
            }}</span>
            <span aria-hidden="true">→</span>
            <code>{{ edge.source === node.id ? edge.target : edge.source }}</code>
          </li>
        </ul>
      </section>

      <p v-if="node.data.unknownType" class="editor-panel__note editor-panel__note--warning">
        当前节点类型尚未注册，画布已使用兼容显示。此阶段不会更改其类型或定义版本。
      </p>
      <p v-if="!canEdit" class="editor-panel__note">当前角色为只读。</p>
    </template>
  </aside>
</template>
