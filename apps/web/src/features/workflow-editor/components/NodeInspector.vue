<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import type { JsonSchema, JsonValue } from '@agentflow/shared-types';
import type { VariableAnalysis } from '@agentflow/workflow-core';
import { START_NODE_TYPE } from '@agentflow/node-contracts';
import type { EditorEdge, EditorNode } from '../canvas/types';
import NodeConfigForm from './NodeConfigForm.vue';
import type { DatasetOption, ModelProfileOption } from './NodeConfigForm.vue';
import StartInputsEditor from './StartInputsEditor.vue';
import { getNodeTheme } from '../theme/NODE_THEME_MAP';
import AppIcon from '@/components/ui/AppIcon.vue';
import GeometricBadge from '@/components/ui/GeometricBadge.vue';

const props = defineProps<{
  workflowId?: string | undefined;
  node: EditorNode | null;
  selectedCount: number;
  edges: EditorEdge[];
  canEdit: boolean;
  modelProfileOptions?: readonly ModelProfileOption[];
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
  close: [];
  deleteNode: [nodeId: string];
}>();

const configFormRef = ref<InstanceType<typeof NodeConfigForm> | null>(null);
const startInputsRef = ref<InstanceType<typeof StartInputsEditor> | null>(null);

const nodeTheme = computed(() =>
  getNodeTheme(props.node?.data.nodeDefinition?.icon ?? props.node?.data.contractNode.type),
);

const isStartNode = computed(() => props.node?.data.contractNode.type === START_NODE_TYPE);

const editableName = computed({
  get: () => {
    if (configFormRef.value) return configFormRef.value.currentName;
    const cfg = props.node?.data.config;
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg) && typeof cfg.name === 'string') {
      return cfg.name;
    }
    return props.node?.data.label ?? '';
  },
  set: (value: string) => {
    configFormRef.value?.setNodeName(value);
  },
});

const editableSummary = computed({
  get: () => {
    const raw = configFormRef.value
      ? configFormRef.value.currentSummary
      : (() => {
          const cfg = props.node?.data.config;
          return cfg &&
            typeof cfg === 'object' &&
            !Array.isArray(cfg) &&
            typeof cfg.summary === 'string'
            ? cfg.summary
            : '';
        })();
    if (raw === 'pgvector 知识库检索' || raw === 'pgvector 知识库检索与引用溯源') {
      return '检索已关联的知识库文档';
    }
    return raw;
  },
  set: (value: string) => {
    configFormRef.value?.setNodeSummary(value);
  },
});

const isDefault = computed(() => Boolean(configFormRef.value?.isDefault ?? true));

const hasPendingChanges = computed(() => {
  const configDirty = Boolean(configFormRef.value?.hasChanges);
  const startDirty = isStartNode.value && Boolean(startInputsRef.value?.hasChanges);
  return configDirty || startDirty;
});

function onApplyConfig(nodeId: string, config: JsonValue) {
  emit('applyConfig', nodeId, config);
}

function handleResetDefaults() {
  configFormRef.value?.resetDefaults();
}

function handleSaveAll() {
  if (!props.canEdit || !props.node) return;
  configFormRef.value?.triggerValidation();
  const configBlocking =
    Boolean(configFormRef.value?.configIssueCount) ||
    Boolean(configFormRef.value?.variableIssueCount);
  const startBlocking = isStartNode.value && Boolean(startInputsRef.value?.hasErrors);
  if (configBlocking || startBlocking) return;

  let saved = false;
  if (configFormRef.value?.canApply) {
    configFormRef.value.applyConfig();
    saved = true;
  }
  if (isStartNode.value && startInputsRef.value?.hasChanges && !startInputsRef.value?.hasErrors) {
    startInputsRef.value.apply();
    saved = true;
  }
  if (saved || !hasPendingChanges.value) {
    ElMessage.success('节点配置已保存');
  }
}

function handleDeleteNode() {
  if (!props.canEdit || !props.node) return;
  emit('deleteNode', props.node.id);
}
</script>

<template>
  <aside class="node-inspector-card torn-panel" aria-label="节点属性">
    <template v-if="selectedCount > 1">
      <div class="node-inspector-card__empty">
        <GeometricBadge icon="layers" tone="blue" size="md" />
        <p>已选择 {{ selectedCount }} 个节点，多选仅用于画布移动或删除。</p>
      </div>
    </template>

    <template v-else-if="!node">
      <div class="node-inspector-card__empty">
        <GeometricBadge icon="cube" tone="neutral" size="md" />
        <p>点击画布节点查看或编辑属性</p>
      </div>
    </template>

    <template v-else>
      <!-- 手撕档案纸头部：同源孔版色标 + 名称/摘要内联编辑 + 类型徽标 + 关闭按钮 -->
      <header class="node-inspector-card__head" :style="{ background: nodeTheme.headerTint }">
        <span
          class="node-inspector-card__badge"
          :style="{ backgroundColor: nodeTheme.softBg, color: nodeTheme.color }"
          aria-hidden="true"
        >
          <AppIcon :name="nodeTheme.icon" :size="16" />
        </span>
        <div class="node-inspector-card__identity">
          <div class="node-inspector-card__name-row">
            <input
              v-model="editableName"
              type="text"
              class="node-inspector-card__name-input"
              :disabled="!canEdit"
              maxlength="80"
              placeholder="节点名称"
              aria-label="节点名称"
            />
            <span
              class="node-inspector-card__type-pill"
              :style="{ backgroundColor: nodeTheme.softBg, color: nodeTheme.color }"
            >
              {{ nodeTheme.label }}
            </span>
          </div>
          <input
            v-model="editableSummary"
            type="text"
            class="node-inspector-card__summary-input"
            :disabled="!canEdit"
            maxlength="160"
            placeholder="点击添加节点摘要…"
            aria-label="节点摘要"
          />
        </div>
        <button
          type="button"
          class="node-inspector-card__close"
          aria-label="关闭属性面板"
          title="关闭属性面板"
          @click="emit('close')"
        >
          <AppIcon name="x" :size="15" />
        </button>
      </header>

      <!-- 自适应可滚动配置主体 -->
      <div class="node-inspector-card__body">
        <NodeConfigForm
          ref="configFormRef"
          :workflow-id="workflowId"
          :node="node"
          :can-edit="canEdit"
          :model-profile-options="modelProfileOptions ?? []"
          :dataset-options="datasetOptions ?? []"
          :variable-analysis="variableAnalysis ?? null"
          :hide-footer="true"
          :hide-name-field="true"
          :hide-summary-field="true"
          @apply-config="onApplyConfig"
        />

        <StartInputsEditor
          v-if="isStartNode"
          ref="startInputsRef"
          :workflow-inputs="workflowInputs ?? emptyWorkflowInputs"
          :can-edit="canEdit"
          :hide-apply="true"
          @update-workflow-inputs="emit('updateWorkflowInputs', $event)"
        />

        <p v-if="node.data.unknownType" class="editor-panel__note editor-panel__note--warning">
          当前节点类型尚未注册，仅以兼容模式展示。
        </p>
      </div>

      <!-- 清爽固定底部操作栏：只读态徽标融入左侧，禁用态主按钮明显降低对比度 -->
      <footer class="node-inspector-card__footer">
        <div class="node-inspector-card__footer-left">
          <span v-if="!canEdit" class="inspector-readonly-badge" role="status">
            当前角色为只读
          </span>
          <template v-else>
            <button
              type="button"
              class="inspector-flat-btn"
              :disabled="!canEdit || isDefault"
              title="重置默认配置"
              @click="handleResetDefaults"
            >
              <AppIcon name="refresh" :size="13" />
              <span>重置</span>
            </button>
            <button
              type="button"
              class="inspector-delete-btn"
              :disabled="!canEdit"
              title="删除节点"
              aria-label="删除节点"
              @click="handleDeleteNode"
            >
              <AppIcon name="trash" :size="14" />
            </button>
          </template>
        </div>

        <button
          type="button"
          class="inspector-save-btn"
          :class="{
            'inspector-save-btn--dirty': hasPendingChanges,
            'inspector-save-btn--readonly': !canEdit,
          }"
          :disabled="!canEdit"
          @click="handleSaveAll"
        >
          保存配置
        </button>
      </footer>
    </template>
  </aside>
</template>

<style scoped lang="scss">
.node-inspector-card {
  display: flex;
  flex-direction: column;
  height: auto;
  max-height: calc(100vh - 104px);
  min-height: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
}

.node-inspector-card__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  clip-path: var(--clip-torn-btn);
}

.node-inspector-card__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 15px 16px 13px 20px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.12);
  flex-shrink: 0;
}

.node-inspector-card__identity {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.node-inspector-card__name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.node-inspector-card__name-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #18181b;
  font-size: 14px;
  font-weight: 700;
  outline: none;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    box-shadow 140ms ease;

  &:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.72);
    border-color: #e4e4e7;
  }

  &:focus {
    background: #ffffff;
    border-color: #18181b;
    box-shadow: 0 0 0 1px #18181b;
  }

  &:disabled {
    cursor: default;
    color: #3f3f46;
  }
}

.node-inspector-card__summary-input {
  width: 100%;
  min-width: 0;
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: #71717a;
  font-size: 12px;
  outline: none;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;

  &::placeholder {
    color: #a1a1aa;
  }

  &:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.72);
    border-color: #e4e4e7;
  }

  &:focus {
    background: #ffffff;
    border-color: #818cf8;
    color: #18181b;
  }

  &:disabled {
    cursor: default;
  }
}

.node-inspector-card__type-pill {
  flex-shrink: 0;
  padding: 2px 9px;
  clip-path: var(--clip-torn-btn);
  font-size: 10.5px;
  font-weight: 600;
}

.node-inspector-card__close {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #71717a;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: rgba(255, 255, 255, 0.8);
    color: #18181b;
  }
}

.node-inspector-card__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 18px 18px 20px;
  display: grid;
  align-content: start;
  gap: 18px;
}

.node-inspector-card__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 20px;
  text-align: center;
  color: #71717a;
  font-size: 13px;

  p {
    margin: 0;
  }
}

.node-inspector-card__footer {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px 14px 20px;
  border-top: 1px dashed rgba(35, 33, 30, 0.12);
  background: rgba(242, 239, 232, 0.55);
}

.inspector-readonly-badge {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 11.5px;
  font-weight: 600;
}

.node-inspector-card__footer-left {
  display: flex;
  align-items: center;
  gap: 4px;
}

.inspector-flat-btn {
  height: 32px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #52525b;
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(:disabled) {
    background: #f4f4f5;
    color: #18181b;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.inspector-delete-btn {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #f43f5e;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(:disabled) {
    background: #ffe4e6;
    color: #e11d48;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.inspector-save-btn {
  height: 36px;
  padding: 0 18px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition:
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease,
    opacity 140ms ease;

  &:hover:not(:disabled) {
    background: #35322d;
    transform: translateY(-1.5px) rotate(-0.4deg);
  }

  &:active:not(:disabled) {
    transform: translateY(1px);
  }

  &:disabled,
  &.inspector-save-btn--readonly {
    background: #e2dfd7;
    color: #9e988e;
    opacity: 0.72;
    cursor: not-allowed;
  }
}
</style>
