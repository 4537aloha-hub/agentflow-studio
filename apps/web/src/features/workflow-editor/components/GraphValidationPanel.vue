<script setup lang="ts">
import { computed } from 'vue';
import type { GraphValidationIssue, GraphValidationResult } from '@agentflow/workflow-core';
import type { EditorNode } from '../canvas/types';
import AppIcon from '@/components/ui/AppIcon.vue';

export type WorkflowCheckStatus = 'idle' | 'checking' | 'passed' | 'issues';

const props = withDefaults(
  defineProps<{
    result: GraphValidationResult;
    canEdit: boolean;
    status?: WorkflowCheckStatus | undefined;
    stepIndex?: number;
    nodeCount?: number;
    nodes?: EditorNode[];
    rightOffsetPx?: number;
  }>(),
  {
    stepIndex: 0,
    nodeCount: 0,
    nodes: () => [],
    rightOffsetPx: 16,
  },
);

const emit = defineEmits<{
  locate: [issue: GraphValidationIssue];
  removeEdge: [edgeId: string];
  recheck: [];
  close: [];
}>();

const effectiveStatus = computed<WorkflowCheckStatus>(() => {
  if (props.status) return props.status;
  return props.result.valid && props.result.issues.length === 0 ? 'passed' : 'issues';
});

const errorCount = computed(
  () => props.result.issues.filter((item) => item.severity === 'error').length,
);
const warningCount = computed(
  () => props.result.issues.filter((item) => item.severity === 'warning').length,
);
const hasErrors = computed(() => errorCount.value > 0);

const checkSteps = ['连接完整性', '模型与工具配置', '变量引用校验'];

const nodeLookup = computed(() => {
  const map = new Map<string, { name: string; dotColor: string }>();
  for (const node of props.nodes) {
    const def = node.data?.nodeDefinition;
    const tone =
      def && typeof def === 'object' && 'tone' in def && typeof def.tone === 'string'
        ? def.tone
        : 'neutral';
    const dotMap: Record<string, string> = {
      green: '#15803d',
      blue: '#3f3f46',
      violet: '#52525b',
      amber: '#b45309',
      orange: '#c2410c',
      teal: '#0f766e',
      rose: '#b91c1c',
      neutral: '#71717a',
    };
    const name =
      (typeof node.data?.name === 'string' && node.data.name) ||
      (def && typeof def === 'object' && 'title' in def && typeof def.title === 'string'
        ? def.title
        : node.id);
    map.set(node.id, { name, dotColor: dotMap[tone] ?? '#71717a' });
  }
  return map;
});

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function issueNodeMeta(issue: GraphValidationIssue): { name: string; dotColor: string } {
  if (issue.nodeId && nodeLookup.value.has(issue.nodeId)) {
    return nodeLookup.value.get(issue.nodeId)!;
  }
  return {
    name: issue.nodeId && !UUID_REGEX.test(issue.nodeId) ? issue.nodeId : '工作流节点',
    dotColor: issue.severity === 'error' ? '#b91c1c' : '#b45309',
  };
}

function formatIssueMessage(issue: GraphValidationIssue): string {
  const nodeName = issueNodeMeta(issue).name;
  return issue.message
    .replace(
      new RegExp(`节点\\s+${UUID_REGEX.source}`, 'gi'),
      nodeName !== '工作流节点' ? `「${nodeName}」节点` : '该节点',
    )
    .replace(UUID_REGEX, (matched) => {
      const found = nodeLookup.value.get(matched);
      return found ? `「${found.name}」` : '该节点';
    });
}
</script>

<template>
  <section
    class="graph-validation-panel torn-panel-wrap"
    :style="{ right: `${rightOffsetPx}px` }"
    aria-label="工作流检查结果"
    @mousedown.stop
    @click.stop
  >
    <div class="graph-validation-panel__paper torn-panel">
      <!-- 1. 检查中态（checking） -->
      <template v-if="effectiveStatus === 'checking'">
        <header class="check-head check-head--checking">
          <div class="check-head__left">
            <span class="check-badge check-badge--indigo" aria-hidden="true">
              <svg class="check-spinner" viewBox="0 0 24 24" fill="none">
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  stroke="currentColor"
                  stroke-opacity="0.22"
                  stroke-width="2.5"
                />
                <path
                  d="M21 12a9 9 0 0 0-9-9"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                />
              </svg>
            </span>
            <div>
              <strong class="check-title">正在检查工作流...</strong>
              <span class="check-sub">校验图结构与节点配置</span>
            </div>
          </div>
          <button
            type="button"
            class="check-close-btn editor-button--panel"
            aria-label="关闭工作流检查"
            @click.stop="emit('close')"
          >
            <AppIcon name="x" :size="14" />
          </button>
        </header>

        <ul class="check-steps-list" aria-label="检查进度">
          <li
            v-for="(label, idx) in checkSteps"
            :key="label"
            class="check-step-item"
            :class="{
              'is-done': stepIndex > idx,
              'is-active': stepIndex === idx,
            }"
          >
            <span class="check-step-icon" aria-hidden="true">
              <AppIcon v-if="stepIndex > idx" name="check" :size="11" />
              <span v-else class="check-step-dot" />
            </span>
            <span>{{ label }}</span>
          </li>
        </ul>

        <div class="check-progress-track" aria-hidden="true">
          <div class="check-progress-bar" />
        </div>
      </template>

      <!-- 2. 检查通过态（passed） -->
      <template v-else-if="effectiveStatus === 'passed'">
        <header class="check-head check-head--passed">
          <div class="check-head__left">
            <span class="check-badge check-badge--emerald">
              <AppIcon name="check-circle" :size="16" />
            </span>
            <div>
              <strong class="check-title">检查通过</strong>
              <span class="check-sub graph-validation-panel__empty" role="status">
                当前图结构通过静态检查{{ nodeCount ? `，共 ${nodeCount} 个节点可正常运行` : '' }}
              </span>
            </div>
          </div>
          <button
            type="button"
            class="check-close-btn editor-button--panel"
            aria-label="关闭工作流检查"
            @click.stop="emit('close')"
          >
            <AppIcon name="x" :size="14" />
          </button>
        </header>

        <footer class="check-footer">
          <span class="check-footer__hint">工作流结构完整</span>
          <button type="button" class="check-recheck-btn" @click="emit('recheck')">
            <AppIcon name="refresh" :size="12" />
            <span>重新检查</span>
          </button>
        </footer>
      </template>

      <!-- 3. 警告 / 错误态（issues） -->
      <template v-else>
        <header class="check-head" :class="hasErrors ? 'check-head--error' : 'check-head--warning'">
          <div class="check-head__left">
            <span
              class="check-badge"
              :class="hasErrors ? 'check-badge--rose' : 'check-badge--amber'"
            >
              <AppIcon name="alert" :size="16" />
            </span>
            <div>
              <strong class="check-title">
                {{
                  hasErrors
                    ? `发现 ${errorCount + warningCount} 处待处理问题`
                    : `发现 ${warningCount} 处风险提示`
                }}
              </strong>
              <span class="check-sub graph-validation-panel__counts">
                工作流检查 · {{ errorCount }} 错误 · {{ warningCount }} 警告
              </span>
            </div>
          </div>
          <button
            type="button"
            class="check-close-btn editor-button--panel"
            aria-label="关闭工作流检查"
            @click.stop="emit('close')"
          >
            <AppIcon name="x" :size="14" />
          </button>
        </header>

        <ul v-if="result.issues.length" class="check-issues-list graph-validation-panel__issues">
          <li
            v-for="(issue, index) in result.issues"
            :key="`${issue.code}:${issue.edgeId ?? issue.nodeId ?? index}:${index}`"
            class="check-issue-row"
            :class="`graph-validation-panel__issue--${issue.severity}`"
          >
            <button
              class="check-issue-btn graph-validation-panel__message"
              type="button"
              @click="emit('locate', issue)"
            >
              <div class="check-issue-top">
                <span
                  class="check-issue-dot"
                  :style="{ backgroundColor: issueNodeMeta(issue).dotColor }"
                />
                <strong class="check-issue-node">{{ issueNodeMeta(issue).name }}</strong>
                <span class="check-issue-locate">定位 →</span>
              </div>
              <p class="check-issue-msg">{{ formatIssueMessage(issue) }}</p>
              <code class="check-issue-code sr-only">{{ issue.code }}</code>
            </button>

            <button
              v-if="canEdit && issue.edgeId"
              class="check-remove-edge graph-validation-panel__remove"
              type="button"
              :aria-label="`移除问题连线 ${issue.edgeId}`"
              @click.stop="emit('removeEdge', issue.edgeId)"
            >
              移除连线
            </button>
          </li>
        </ul>

        <footer class="check-footer">
          <span class="check-footer__hint">修复后可再次校验</span>
          <button type="button" class="check-recheck-btn" @click="emit('recheck')">
            <AppIcon name="refresh" :size="12" />
            <span>重新检查</span>
          </button>
        </footer>
      </template>
    </div>
  </section>
</template>

<style scoped>
.graph-validation-panel {
  position: fixed;
  top: 72px;
  z-index: 40;
  width: 344px;
  max-width: calc(100vw - 32px);
  transition: right 200ms ease-out;
}

.graph-validation-panel__paper {
  width: 100%;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
}

.check-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 16px 16px 12px;
}

.check-head--checking {
  background: linear-gradient(180deg, rgba(232, 236, 245, 0.55) 0%, transparent 100%);
}

.check-head--passed {
  background: linear-gradient(180deg, rgba(228, 238, 233, 0.6) 0%, transparent 100%);
}

.check-head--error {
  background: linear-gradient(180deg, rgba(246, 231, 229, 0.65) 0%, transparent 100%);
}

.check-head--warning {
  background: linear-gradient(180deg, rgba(247, 239, 222, 0.7) 0%, transparent 100%);
}

.check-head__left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.check-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
}

.check-badge--indigo {
  background: #e7ecf5;
  color: #3e527a;
}

.check-badge--emerald {
  background: #e4ece9;
  color: #2f5d50;
}

.check-badge--rose {
  background: #f6e7e5;
  color: #9e3a33;
}

.check-badge--amber {
  background: #f5ebd5;
  color: #9a6922;
}

.check-spinner {
  width: 16px;
  height: 16px;
  animation: checkSpin 0.8s linear infinite;
}

@keyframes checkSpin {
  to {
    transform: rotate(360deg);
  }
}

.check-title {
  display: block;
  color: #18181b;
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.3;
}

.check-sub {
  display: block;
  margin-top: 2px;
  color: #71717a;
  font-size: 11.5px;
  line-height: 1.4;
}

.check-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #a1a1aa;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.check-close-btn:hover {
  background: #f4f4f5;
  color: #3f3f46;
}

/* checking 态进度微项与底部流动条 */
.check-steps-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 4px 16px 14px;
  list-style: none;
}

.check-step-item {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #a1a1aa;
  font-size: 12px;
  transition: color 150ms ease;
}

.check-step-item.is-active {
  color: #4f46e5;
  font-weight: 600;
}

.check-step-item.is-done {
  color: #059669;
  font-weight: 500;
}

.check-step-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;
}

.check-step-item.is-active .check-step-icon {
  background: #eef2ff;
  color: #4f46e5;
}

.check-step-item.is-done .check-step-icon {
  background: #ecfdf5;
  color: #059669;
}

.check-step-dot {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: currentColor;
}

.check-progress-track {
  height: 4px;
  width: 100%;
  background: #f4f4f5;
  overflow: hidden;
}

.check-progress-bar {
  height: 100%;
  width: 45%;
  border-radius: 999px;
  background: #18181b;
  animation: checkFlow 0.9s ease-in-out infinite;
}

@keyframes checkFlow {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(260%);
  }
}

/* 问题列表 */
.check-issues-list {
  display: grid;
  gap: 6px;
  max-height: 260px;
  margin: 0;
  padding: 6px 12px 10px;
  overflow-y: auto;
  list-style: none;
}

.check-issue-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
  border: 0;
  transition: background-color 140ms ease;
}

.check-issue-row:hover {
  background: var(--paper-sheet-warm, #f4efe4);
}

.check-issue-btn {
  display: grid;
  gap: 4px;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.check-issue-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.check-issue-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.check-issue-node {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #18181b;
  font-size: 12.5px;
  font-weight: 600;
}

.check-issue-locate {
  color: #18181b;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

.check-issue-msg {
  margin: 0;
  color: #52525b;
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.check-issue-code {
  width: fit-content;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(244, 244, 245, 0.9);
  color: #71717a;
  font-size: 10px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.check-remove-edge {
  align-self: flex-end;
  padding: 4px 10px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #f6e7e5;
  color: #9e3a33;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.check-remove-edge:hover {
  background: #edd6d3;
}

.check-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px 14px;
  border-top: 1px dashed rgba(35, 33, 30, 0.12);
  background: transparent;
}

.check-footer__hint {
  color: var(--paper-ink-subtle, #8d867b);
  font-size: 11.5px;
}

.check-recheck-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.check-recheck-btn:hover {
  background: var(--paper-sheet-warm, #f4efe4);
  color: var(--paper-ink, #23211e);
}
</style>
