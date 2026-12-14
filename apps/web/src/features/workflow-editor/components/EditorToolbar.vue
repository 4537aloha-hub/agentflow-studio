<script setup lang="ts">
import type { DraftSaveStatus } from '../persistence/draft-save-queue';

defineProps<{
  workflowName: string;
  workflowStatus: string;
  workflowStatusLabel: string;
  revision: number;
  isDirty: boolean;
  canEdit: boolean;
  isMobile: boolean;
  paletteVisible: boolean;
  inspectorVisible: boolean;
  selectionCount: number;
  canUndo: boolean;
  canRedo: boolean;
  saveStatus: DraftSaveStatus;
  recoveryPending: boolean;
  publishing?: boolean;
}>();

const emit = defineEmits<{
  back: [];
  zoomIn: [];
  zoomOut: [];
  fit: [];
  togglePalette: [];
  toggleInspector: [];
  deleteSelection: [];
  checkWorkflow: [];
  undo: [];
  redo: [];
  saveNow: [];
  publish: [];
  openVersions: [];
}>();

function saveLabel(status: DraftSaveStatus, dirty: boolean): string {
  if (status === 'waiting') return '等待保存';
  if (status === 'saving') return '正在保存';
  if (status === 'error') return '保存失败';
  if (status === 'conflict') return '版本冲突';
  if (status === 'forbidden') return '无法保存';
  return dirty ? '本地已修改' : '已保存';
}
</script>

<template>
  <header class="workflow-editor-toolbar">
    <div class="workflow-editor-toolbar__leading">
      <button class="editor-button editor-button--back" type="button" @click="emit('back')">
        <span aria-hidden="true">←</span>
        <span>工作流</span>
      </button>
      <span class="workflow-editor-toolbar__divider" aria-hidden="true" />
      <div class="workflow-editor-toolbar__title">
        <strong :title="workflowName">{{ workflowName }}</strong>
        <span class="workflow-status" :class="`workflow-status--${workflowStatus}`">
          {{ workflowStatusLabel }}
        </span>
      </div>
    </div>

    <div class="workflow-editor-toolbar__center">
      <button
        class="editor-button editor-button--history"
        type="button"
        aria-label="撤销"
        title="撤销（Ctrl/⌘ + Z）"
        :disabled="!canEdit || recoveryPending || !canUndo"
        @click="emit('undo')"
      >
        撤销
      </button>
      <button
        class="editor-button editor-button--history"
        type="button"
        aria-label="重做"
        title="重做（Ctrl/⌘ + Shift + Z）"
        :disabled="!canEdit || recoveryPending || !canRedo"
        @click="emit('redo')"
      >
        重做
      </button>
      <button
        class="editor-button editor-button--icon"
        type="button"
        aria-label="缩小画布"
        title="缩小画布"
        @click="emit('zoomOut')"
      >
        −
      </button>
      <button
        class="editor-button editor-button--fit"
        type="button"
        aria-label="适应画布"
        title="适应画布"
        @click="emit('fit')"
      >
        适应画布
      </button>
      <button
        class="editor-button editor-button--icon"
        type="button"
        aria-label="放大画布"
        title="放大画布"
        @click="emit('zoomIn')"
      >
        +
      </button>
    </div>

    <div class="workflow-editor-toolbar__trailing">
      <button
        class="editor-button editor-button--check"
        type="button"
        @click="emit('checkWorkflow')"
      >
        检查工作流
      </button>
      <button
        v-if="!isMobile"
        class="editor-button editor-button--panel"
        type="button"
        :aria-pressed="paletteVisible"
        @click="emit('togglePalette')"
      >
        {{ paletteVisible ? '隐藏节点' : '显示节点' }}
      </button>
      <button
        v-if="!isMobile"
        class="editor-button editor-button--panel"
        type="button"
        :aria-pressed="inspectorVisible"
        @click="emit('toggleInspector')"
      >
        {{ inspectorVisible ? '隐藏属性' : '显示属性' }}
      </button>
      <button
        class="editor-button editor-button--delete"
        type="button"
        :disabled="!canEdit || recoveryPending || selectionCount === 0"
        @click="emit('deleteSelection')"
      >
        删除所选
      </button>
      <span class="editor-revision">修订 {{ revision }}</span>
      <span class="editor-save-state" :class="`editor-save-state--${saveStatus}`" role="status">
        {{ saveLabel(saveStatus, isDirty) }}
      </span>
      <button
        v-if="isDirty && canEdit && saveStatus !== 'conflict' && saveStatus !== 'forbidden'"
        class="editor-button editor-button--save"
        type="button"
        :disabled="recoveryPending || saveStatus === 'saving'"
        @click="emit('saveNow')"
      >
        立即保存
      </button>
      <button
        class="editor-button editor-button--secondary"
        type="button"
        @click="emit('openVersions')"
      >
        版本历史
      </button>
      <button
        v-if="canEdit"
        class="editor-button editor-button--save"
        type="button"
        :disabled="recoveryPending || isDirty || saveStatus === 'saving' || publishing"
        :title="isDirty ? '请先保存当前草稿后再发布版本' : '基于当前已保存草稿创建不可变发布版本'"
        @click="emit('publish')"
      >
        {{ publishing ? '发布中…' : '发布版本' }}
      </button>
      <span v-if="!canEdit" class="editor-readonly-state">只读</span>
    </div>
  </header>
</template>
