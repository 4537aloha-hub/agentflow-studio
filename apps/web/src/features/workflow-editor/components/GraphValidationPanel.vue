<script setup lang="ts">
import type { GraphValidationIssue, GraphValidationResult } from '@agentflow/workflow-core';

defineProps<{
  result: GraphValidationResult;
  canEdit: boolean;
}>();

const emit = defineEmits<{
  locate: [issue: GraphValidationIssue];
  removeEdge: [edgeId: string];
  close: [];
}>();
</script>

<template>
  <section class="graph-validation-panel" aria-label="工作流检查结果">
    <header class="graph-validation-panel__header">
      <div>
        <strong>工作流检查</strong>
        <span class="graph-validation-panel__counts">
          {{ result.issues.filter((item) => item.severity === 'error').length }} 个错误 ·
          {{ result.issues.filter((item) => item.severity === 'warning').length }} 个警告
        </span>
      </div>
      <button class="editor-button editor-button--panel" type="button" @click="emit('close')">
        收起
      </button>
    </header>
    <p
      v-if="result.valid && result.issues.length === 0"
      class="graph-validation-panel__empty"
      role="status"
    >
      当前图结构通过静态检查。此结果只验证依赖关系，不会执行节点。
    </p>
    <p v-else class="graph-validation-panel__note">
      静态检查不会运行工作流；新增节点未连接时可能显示为警告。
    </p>
    <ul v-if="result.issues.length" class="graph-validation-panel__issues">
      <li
        v-for="(issue, index) in result.issues"
        :key="`${issue.code}:${issue.edgeId ?? issue.nodeId ?? index}:${index}`"
        :class="`graph-validation-panel__issue--${issue.severity}`"
      >
        <button
          class="graph-validation-panel__message"
          type="button"
          @click="emit('locate', issue)"
        >
          <span class="graph-validation-panel__severity">
            {{ issue.severity === 'error' ? '错误' : '警告' }}
          </span>
          <span>{{ issue.message }}</span>
          <code>{{ issue.code }}</code>
        </button>
        <button
          v-if="canEdit && issue.edgeId"
          class="graph-validation-panel__remove"
          type="button"
          :aria-label="`移除问题连线 ${issue.edgeId}`"
          @click="emit('removeEdge', issue.edgeId)"
        >
          移除连线
        </button>
      </li>
    </ul>
  </section>
</template>
