<script setup lang="ts">
import { nextTick, ref } from 'vue';
import type { DraftSaveStatus } from '../persistence/draft-save-queue';
import AppIcon from '@/components/ui/AppIcon.vue';

export type WorkflowWorkbenchTab = 'canvas' | 'runs' | 'analytics';

const props = defineProps<{
  workflowName: string;
  workflowStatus: string;
  workflowStatusLabel: string;
  revision: number;
  activeTab?: WorkflowWorkbenchTab;
  zoom?: number;
  isDirty: boolean;
  canEdit: boolean;
  isMobile: boolean;
  paletteVisible: boolean;
  versionsModalOpen?: boolean;
  settingsModalOpen?: boolean;
  selectionCount: number;
  canUndo: boolean;
  canRedo: boolean;
  saveStatus: DraftSaveStatus;
  saveError?: string;
  recoveryPending: boolean;
  publishing?: boolean;
  dryRunning?: boolean;
  checkingWorkflow?: boolean;
  hasNodes?: boolean;
}>();

const emit = defineEmits<{
  back: [];
  rename: [name: string];
  changeTab: [tab: WorkflowWorkbenchTab];
  togglePalette: [];
  deleteSelection: [];
  checkWorkflow: [];
  openSettings: [];
  dryRun: [];
  undo: [];
  redo: [];
  publish: [];
  openVersions: [];
  exportJson: [];
  saveNow: [];
}>();

const editingName = ref(false);
const nameDraft = ref('');
const nameInput = ref<HTMLInputElement | null>(null);

const workbenchTabs: readonly { key: WorkflowWorkbenchTab; label: string }[] = [
  { key: 'canvas', label: '编排画布' },
  { key: 'runs', label: '运行记录' },
  { key: 'analytics', label: '效果分析' },
];

function startRename() {
  if (!props.canEdit) return;
  nameDraft.value = props.workflowName;
  editingName.value = true;
  void nextTick(() => nameInput.value?.select());
}

function commitRename() {
  if (!editingName.value) return;
  editingName.value = false;
  const trimmed = nameDraft.value.trim();
  if (trimmed && trimmed !== props.workflowName) {
    emit('rename', trimmed);
  }
}

function saveLabel(status: DraftSaveStatus, dirty: boolean): string {
  if (status === 'saving') return '保存中...';
  if (status === 'error') return '保存失败';
  if (status === 'conflict') return '版本冲突';
  if (status === 'forbidden') return '无法保存';
  if (dirty || status === 'waiting') return '未保存';
  return '已保存';
}

function canClickSave(): boolean {
  return (
    props.canEdit &&
    !props.recoveryPending &&
    props.saveStatus !== 'saving' &&
    props.saveStatus !== 'conflict' &&
    props.saveStatus !== 'forbidden'
  );
}

function statusTooltip(): string {
  if (!props.canEdit) return '当前为只读模式';
  if (isErrorStatus(props.saveStatus) && props.saveError) {
    return `${props.saveError}（点击重试保存 · Ctrl+S）`;
  }
  if (props.saveStatus === 'saving') return '正在保存草稿…';
  return '点击立即保存 (Ctrl+S)';
}

function isErrorStatus(status: DraftSaveStatus): boolean {
  return status === 'error' || status === 'conflict' || status === 'forbidden';
}

function statusDotClass(status: DraftSaveStatus, dirty: boolean): string {
  if (isErrorStatus(status)) {
    return 'island-status-dot--error';
  }
  if (status === 'saving' || status === 'waiting' || dirty) {
    return 'island-status-dot--saving';
  }
  return 'island-status-dot--saved';
}
</script>

<template>
  <div class="workflow-context-topbar-wrap torn-bar-wrap">
    <header class="workflow-editor-toolbar workflow-context-topbar torn-bar">
      <!-- 左段：返回工作室 + 可内联编辑名称 + 纯只读保存状态指示 -->
      <div class="island-group island-group--identity">
        <button
          class="island-icon-btn"
          type="button"
          title="返回工作室"
          aria-label="返回工作室"
          @click="emit('back')"
        >
          <AppIcon name="arrow-left" :size="16" />
        </button>

        <div class="island-identity">
          <input
            v-if="editingName"
            ref="nameInput"
            v-model="nameDraft"
            class="island-name-input"
            maxlength="160"
            aria-label="编辑工作流名称"
            @blur="commitRename"
            @keydown.enter="commitRename"
            @keydown.esc="editingName = false"
          />
          <button
            v-else
            type="button"
            class="island-name-btn"
            :title="canEdit ? '点击重命名工作流' : workflowName"
            @click="startRename"
          >
            {{ workflowName }}
          </button>

          <button
            type="button"
            class="island-status-meta"
            :class="{
              'island-status-meta--error': isErrorStatus(saveStatus),
              'island-status-meta--clickable': canClickSave(),
            }"
            :disabled="!canClickSave()"
            role="status"
            :title="statusTooltip()"
            @click="emit('saveNow')"
          >
            <AppIcon
              v-if="saveStatus === 'saving'"
              name="loader"
              :size="12"
              class="island-status-spinner"
              aria-hidden="true"
            />
            <span
              v-else
              class="island-status-dot"
              :class="statusDotClass(saveStatus, isDirty)"
              aria-hidden="true"
            />
            <span>{{ saveLabel(saveStatus, isDirty) }}</span>
            <span v-if="!canEdit" class="island-readonly-inline">· 只读</span>
            <span class="visually-hidden">{{ workflowStatusLabel }} 修订 {{ revision }}</span>
          </button>
        </div>
      </div>

      <!-- 中段：工作流专属三视图切换（编排画布 | 运行记录 | 效果分析） -->
      <nav class="workbench-tab-switcher" aria-label="工作流子视图切换">
        <button
          v-for="tab in workbenchTabs"
          :key="tab.key"
          type="button"
          class="workbench-tab-btn"
          :class="{ 'workbench-tab-btn--active': (activeTab ?? 'canvas') === tab.key }"
          :aria-current="(activeTab ?? 'canvas') === tab.key ? 'page' : undefined"
          @click="emit('changeTab', tab.key)"
        >
          {{ tab.label }}
        </button>
      </nav>

      <!-- 右段：画布快捷图标 + 设置 + 版本 + 导出 + 试运行 + 发布 -->
      <div class="island-group island-group--actions">
        <template v-if="(activeTab ?? 'canvas') === 'canvas'">
          <button
            v-if="!isMobile"
            class="island-icon-btn"
            :class="{ 'island-icon-btn--active': paletteVisible }"
            type="button"
            :aria-pressed="paletteVisible"
            aria-label="积木面板"
            title="积木面板"
            @click="emit('togglePalette')"
          >
            <AppIcon name="layers" :size="16" />
          </button>

          <button
            class="island-icon-btn"
            type="button"
            aria-label="撤销"
            title="撤销（Ctrl/⌘ + Z）"
            :disabled="!canEdit || recoveryPending || !canUndo"
            @click="emit('undo')"
          >
            <AppIcon name="undo" :size="16" />
          </button>

          <button
            class="island-icon-btn"
            type="button"
            aria-label="重做"
            title="重做（Ctrl/⌘ + Shift + Z）"
            :disabled="!canEdit || recoveryPending || !canRedo"
            @click="emit('redo')"
          >
            <AppIcon name="redo" :size="16" />
          </button>

          <button
            class="island-icon-btn editor-button--check"
            :class="{ 'island-icon-btn--active': checkingWorkflow }"
            type="button"
            :disabled="checkingWorkflow"
            aria-label="工作流检查"
            title="工作流检查"
            @click="emit('checkWorkflow')"
          >
            <AppIcon name="check-circle" :size="16" />
          </button>

          <button
            class="island-icon-btn"
            :class="{ 'island-icon-btn--active': settingsModalOpen }"
            type="button"
            aria-label="工作流设置"
            title="工作流设置"
            @click="emit('openSettings')"
          >
            <AppIcon name="settings" :size="16" />
          </button>

          <button
            v-if="selectionCount > 0 && canEdit"
            class="island-icon-btn island-icon-btn--danger"
            type="button"
            aria-label="删除选中项"
            title="删除选中项"
            :disabled="recoveryPending"
            @click="emit('deleteSelection')"
          >
            <AppIcon name="trash" :size="16" />
          </button>

          <span class="island-sep" aria-hidden="true" />
        </template>

        <button
          type="button"
          class="island-pill-btn"
          :class="{ 'island-pill-btn--active': versionsModalOpen }"
          title="查看已发布版本与恢复草稿"
          @click="emit('openVersions')"
        >
          <AppIcon name="history" :size="14" />
          <span>版本</span>
        </button>

        <button
          type="button"
          class="island-pill-btn"
          title="导出工作流 JSON 配置"
          @click="emit('exportJson')"
        >
          <AppIcon name="download" :size="14" />
          <span>导出</span>
        </button>

        <button
          class="island-cta island-cta--dryrun"
          :class="{ 'island-cta--active': dryRunning }"
          type="button"
          :disabled="hasNodes === false"
          title="一键试运行工作流并在画布播放节点脉冲"
          @click="emit('dryRun')"
        >
          <AppIcon name="play" :size="12" />
          <span>{{ dryRunning ? '运行中…' : '试运行' }}</span>
        </button>

        <button
          v-if="canEdit"
          class="island-cta island-cta--publish"
          type="button"
          :disabled="recoveryPending || saveStatus === 'saving' || publishing"
          title="校验并发布不可变版本"
          @click="emit('publish')"
        >
          {{ publishing ? '发布中…' : '发布' }}
        </button>
      </div>
    </header>
  </div>
</template>
