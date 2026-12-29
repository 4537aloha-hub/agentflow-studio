<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { ElDialog, ElMessage } from 'element-plus';
import {
  diffWorkflowVersions,
  getWorkflowVersion,
  listWorkflowVersions,
  publishWorkflow,
  rollbackWorkflowVersion,
} from '@/api/content';
import type {
  WorkflowVersionDetail,
  WorkflowVersionDiffResponse,
  WorkflowVersionSummary,
} from '@/api/content';
import { ApiError } from '@/api/http';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import { useConfirm } from '@/composables/useConfirm';

const props = withDefaults(
  defineProps<{
    workspaceId: string;
    workflowId: string;
    draftRevision: number;
    canWrite: boolean;
    compact?: boolean;
    initialVersion?: string | undefined;
  }>(),
  {
    compact: false,
    initialVersion: undefined,
  },
);

const { confirm } = useConfirm();

const emit = defineEmits<{
  published: [version: WorkflowVersionDetail];
  rolledBack: [result: { mode: 'draft' | 'publish'; targetVersionNumber: number }];
  inspect: [versionNumber: number];
}>();

const versions = shallowRef<WorkflowVersionSummary[]>([]);
const total = ref(0);
const loading = ref(false);
const error = ref('');
const publishing = ref(false);
const actionFeedback = ref('');
const actionError = ref('');

const diffFrom = ref('');
const diffTo = ref('draft');
const diffLoading = ref(false);
const diffError = ref('');
const diffResult = shallowRef<WorkflowVersionDiffResponse | null>(null);

const snapshotOpen = ref(false);
const snapshotLoading = ref(false);
const snapshotError = ref('');
const snapshotDetail = shallowRef<WorkflowVersionDetail | null>(null);

const rollbackBusyId = ref<string | null>(null);
const openMenuVersionId = ref<string | null>(null);
let listRequestId = 0;
let diffRequestId = 0;
let initialVersionOpened = '';

function toggleRowMenu(versionId: string) {
  openMenuVersionId.value = openMenuVersionId.value === versionId ? null : versionId;
}

function closeRowMenu() {
  openMenuVersionId.value = null;
}

function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString('zh-CN');
}

async function loadVersions() {
  const request = ++listRequestId;
  loading.value = true;
  error.value = '';
  try {
    const page = await listWorkflowVersions(props.workspaceId, props.workflowId, 1, 50);
    if (request !== listRequestId) return;
    versions.value = page.items;
    total.value = page.total;
    if (page.items.length > 0) {
      if (!page.items.some((item) => item.id === diffFrom.value)) {
        diffFrom.value = page.items[0]!.id;
      }
      if (diffTo.value !== 'draft' && !page.items.some((item) => item.id === diffTo.value)) {
        diffTo.value = 'draft';
      }
      const targetTag = props.initialVersion?.trim().toLowerCase();
      if (!props.compact && targetTag && targetTag !== initialVersionOpened) {
        const matched = page.items.find(
          (item) => `v${item.versionNumber}` === targetTag || item.id === props.initialVersion,
        );
        if (matched) {
          initialVersionOpened = targetTag;
          diffFrom.value = matched.id;
          void openSnapshot(matched.id);
        }
      }
    } else {
      diffFrom.value = '';
      diffResult.value = null;
    }
  } catch (cause) {
    if (request === listRequestId) {
      error.value = cause instanceof ApiError ? cause.message : '发布版本列表加载失败。';
    }
  } finally {
    if (request === listRequestId) loading.value = false;
  }
}

async function loadDiff() {
  if (!diffFrom.value || !diffTo.value) {
    diffResult.value = null;
    return;
  }
  const request = ++diffRequestId;
  diffLoading.value = true;
  diffError.value = '';
  try {
    const response = await diffWorkflowVersions(
      props.workspaceId,
      props.workflowId,
      diffFrom.value,
      diffTo.value,
    );
    if (request !== diffRequestId) return;
    diffResult.value = response;
  } catch (cause) {
    if (request === diffRequestId) {
      diffResult.value = null;
      diffError.value = cause instanceof ApiError ? cause.message : '结构化 Diff 计算失败。';
    }
  } finally {
    if (request === diffRequestId) diffLoading.value = false;
  }
}

watch(
  () => [props.workspaceId, props.workflowId] as const,
  () => void loadVersions(),
  { immediate: true },
);

watch(
  () => [diffFrom.value, diffTo.value, props.draftRevision, versions.value.length] as const,
  () => {
    if (diffFrom.value) void loadDiff();
  },
);

async function handlePublish() {
  if (!props.canWrite || publishing.value) return;
  publishing.value = true;
  actionError.value = '';
  actionFeedback.value = '';
  try {
    const created = await publishWorkflow(props.workspaceId, props.workflowId, props.draftRevision);
    actionFeedback.value = `已成功发布不可变版本 v${created.versionNumber}（Hash ${created.definitionHash.slice(0, 12)}）。`;
    ElMessage.success(`已发布版本 v${created.versionNumber}`);
    await loadVersions();
    diffFrom.value = created.id;
    diffTo.value = 'draft';
    emit('published', created);
  } catch (cause) {
    actionError.value = cause instanceof ApiError ? cause.message : '发布版本失败。';
  } finally {
    publishing.value = false;
  }
}

async function openSnapshot(versionId: string) {
  snapshotOpen.value = true;
  snapshotLoading.value = true;
  snapshotError.value = '';
  snapshotDetail.value = null;
  try {
    snapshotDetail.value = await getWorkflowVersion(props.workspaceId, props.workflowId, versionId);
  } catch (cause) {
    snapshotError.value = cause instanceof ApiError ? cause.message : '读取版本快照失败。';
  } finally {
    snapshotLoading.value = false;
  }
}

async function handleRollback(version: WorkflowVersionSummary, mode: 'draft' | 'publish') {
  if (!props.canWrite || rollbackBusyId.value) return;
  const title = mode === 'publish' ? '回滚并发布为新版本' : '回滚到草稿';
  const prompt =
    mode === 'publish'
      ? `将使用历史版本 v${version.versionNumber} 更新草稿并发布为新版本（v${(versions.value[0]?.versionNumber ?? version.versionNumber) + 1}），原有历史版本均完整保留。是否继续？`
      : `将使用历史版本 v${version.versionNumber} 覆盖当前草稿，历史发布版本不会受影响。是否继续？`;
  const ok = await confirm({
    title,
    message: prompt,
    confirmText: '确认回滚',
    cancelText: '取消',
    type: 'warning',
  });
  if (!ok) return;
  rollbackBusyId.value = version.id;
  actionError.value = '';
  actionFeedback.value = '';
  try {
    const result = await rollbackWorkflowVersion(
      props.workspaceId,
      props.workflowId,
      version.id,
      props.draftRevision,
      mode,
    );
    actionFeedback.value =
      result.mode === 'publish' && result.publishedVersion
        ? `已从 v${result.targetVersionNumber} 回滚并发布为新版本 v${result.publishedVersion.versionNumber}（草稿修订 ${result.draft.revision}），所有历史版本均完整保留。`
        : `已将草稿回滚至 v${result.targetVersionNumber} 的内容（当前草稿修订 ${result.draft.revision}），历史版本未受影响。`;
    ElMessage.success(actionFeedback.value);
    await loadVersions();
    emit('rolledBack', { mode: result.mode, targetVersionNumber: result.targetVersionNumber });
  } catch (cause) {
    actionError.value = cause instanceof ApiError ? cause.message : '版本回滚失败。';
  } finally {
    rollbackBusyId.value = null;
  }
}

const snapshotTitle = computed(() =>
  snapshotDetail.value
    ? `不可变版本快照 · v${snapshotDetail.value.versionNumber}`
    : '不可变版本快照',
);

defineExpose({ reload: loadVersions });
</script>

<template>
  <!-- 抽屉紧凑模式（无外层框，直接平铺） -->
  <section v-if="compact" class="compact-versions" aria-label="已发布版本列表">
    <div v-if="versions.length > 0" class="compact-versions__head">
      <div class="compact-versions__title">
        <span>已发布版本</span>
        <span class="compact-count-pill tabular-nums">{{ total }}</span>
      </div>
      <button
        type="button"
        class="compact-refresh-btn"
        :disabled="loading"
        title="刷新版本列表"
        aria-label="刷新版本"
        @click="loadVersions"
      >
        <AppIcon name="refresh" :size="14" />
      </button>
    </div>

    <p v-if="actionFeedback" class="versions-feedback versions-feedback--ok" role="status">
      {{ actionFeedback }}
    </p>
    <p v-if="actionError" class="versions-feedback versions-feedback--error" role="alert">
      {{ actionError }}
    </p>
    <p v-if="error" class="versions-feedback versions-feedback--error" role="alert">{{ error }}</p>

    <p v-if="loading" class="compact-loading">正在加载版本历史…</p>

    <div v-else-if="!versions.length" class="compact-empty">
      <span class="compact-empty__badge">
        <AppIcon name="history" :size="20" />
      </span>
      <strong>还没有已发布版本</strong>
      <p>
        点击画布右上角 <span class="compact-empty__em">「发布」</span> 按钮，即可生成首个正式版本 v1
      </p>
    </div>

    <div v-else class="compact-version-list">
      <article v-for="item in versions" :key="item.id" class="compact-version-row">
        <div class="compact-version-row__main">
          <div class="compact-version-row__top">
            <span class="compact-version-pill">v{{ item.versionNumber }}</span>
            <span class="compact-version-time">{{ formatTime(item.publishedAt) }}</span>
          </div>
          <p class="compact-version-meta">{{ item.nodeCount }} 节点 · {{ item.edgeCount }} 连线</p>
        </div>
        <div class="compact-version-row__actions">
          <button
            type="button"
            class="compact-row-btn"
            title="查看快照"
            @click="emit('inspect', item.versionNumber)"
          >
            查看
          </button>
          <button
            v-if="canWrite"
            type="button"
            class="compact-row-btn is-primary"
            :disabled="rollbackBusyId !== null"
            @click="handleRollback(item, 'draft')"
          >
            恢复草稿
          </button>
        </div>
      </article>
    </div>
  </section>

  <div v-else class="versions-stack" aria-label="不可变发布版本与结构 Diff">
    <!-- 卡片 1：发布版本列表 -->
    <div class="torn-card-wrap">
      <section class="versions-card torn-card">
        <div class="versions-header">
          <div class="versions-header__title-row">
            <h2>发布版本</h2>
            <span class="versions-count-pill mono">{{ total }}</span>
          </div>
          <div class="versions-header__actions">
            <button
              class="button button--secondary versions-refresh-btn"
              type="button"
              :disabled="loading"
              title="刷新版本列表"
              aria-label="刷新版本"
              @click="loadVersions"
            >
              <AppIcon name="refresh" :size="14" />
            </button>
            <button
              v-if="canWrite"
              class="button button--primary versions-publish-btn"
              type="button"
              :disabled="publishing"
              @click="handlePublish"
            >
              {{ publishing ? '正在发布…' : `发布当前草稿 (r${draftRevision})` }}
            </button>
          </div>
        </div>

        <p v-if="actionFeedback" class="versions-feedback versions-feedback--ok" role="status">
          {{ actionFeedback }}
        </p>
        <p v-if="actionError" class="versions-feedback versions-feedback--error" role="alert">
          {{ actionError }}
        </p>
        <p v-if="error" class="versions-feedback versions-feedback--error" role="alert">
          {{ error }}
        </p>

        <p v-if="loading" class="content-meta">正在加载版本历史…</p>
        <p v-else-if="!versions.length" class="content-meta">
          尚无已发布版本。完成工作流校验后点击“发布当前草稿”即可生成首个不可变快照 v1。
        </p>

        <div v-else class="versions-table-wrap">
          <table class="workflow-table">
            <thead>
              <tr>
                <th>版本</th>
                <th>快照摘要</th>
                <th>发布信息</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in versions" :key="item.id">
                <td>
                  <div class="version-cell">
                    <span class="version-stamp">v{{ item.versionNumber }}</span>
                    <code class="version-hash" :title="item.definitionHash">
                      {{ item.definitionHash.slice(0, 6) }}
                    </code>
                  </div>
                </td>
                <td>
                  <span class="version-summary-line">
                    {{ item.nodeCount }} 节点 · {{ item.edgeCount }} 连线 ·
                    {{ item.runCount }} 次运行
                  </span>
                </td>
                <td>
                  <span>{{ item.createdBy.displayName || item.createdBy.email }}</span>
                  <small>{{ formatTime(item.publishedAt) }}</small>
                </td>
                <td>
                  <div class="version-row-actions">
                    <button
                      class="version-action-btn"
                      type="button"
                      @click="
                        diffFrom = item.id;
                        diffTo = 'draft';
                      "
                    >
                      对比
                    </button>
                    <button
                      v-if="canWrite"
                      class="version-action-btn"
                      type="button"
                      :disabled="rollbackBusyId !== null"
                      @click="handleRollback(item, 'draft')"
                    >
                      回滚到草稿
                    </button>
                    <div class="version-more-wrap">
                      <button
                        class="version-more-btn"
                        type="button"
                        aria-label="更多版本操作"
                        :aria-expanded="openMenuVersionId === item.id"
                        @click.stop="toggleRowMenu(item.id)"
                      >
                        ···
                      </button>
                      <div
                        v-if="openMenuVersionId === item.id"
                        class="version-more-menu"
                        role="menu"
                        @mouseleave="closeRowMenu"
                      >
                        <button
                          type="button"
                          class="version-more-menu__item"
                          role="menuitem"
                          @click="
                            closeRowMenu();
                            openSnapshot(item.id);
                          "
                        >
                          查看快照
                        </button>
                        <button
                          v-if="canWrite"
                          type="button"
                          class="version-more-menu__item"
                          role="menuitem"
                          :disabled="rollbackBusyId !== null"
                          @click="
                            closeRowMenu();
                            handleRollback(item, 'publish');
                          "
                        >
                          回滚并发布新版本
                        </button>
                      </div>
                    </div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <!-- 卡片 2：结构化版本 Diff -->
    <div v-if="versions.length" class="torn-card-wrap">
      <section class="versions-card version-diff-box torn-card" aria-label="版本结构 Diff 对比">
        <div class="version-diff-box__header">
          <h3>结构化版本 Diff</h3>
          <div class="version-diff-box__selectors">
            <div class="diff-select-item">
              <TactileSelect
                v-model="diffFrom"
                :options="
                  versions.map((item): TactileSelectOption => ({
                    value: item.id,
                    label: `v${item.versionNumber} (${item.definitionHash.slice(0, 6)})`,
                  }))
                "
                size="sm"
                aria-label="基准版本"
              />
            </div>
            <span class="diff-swap-sep" aria-hidden="true">⇄</span>
            <div class="diff-select-item">
              <TactileSelect
                v-model="diffTo"
                :options="[
                  { value: 'draft', label: `当前草稿 r${draftRevision}` },
                  ...versions.map((item): TactileSelectOption => ({
                    value: item.id,
                    label: `v${item.versionNumber} (${item.definitionHash.slice(0, 6)})`,
                  })),
                ]"
                size="sm"
                aria-label="对比目标"
              />
            </div>
          </div>
        </div>

        <p v-if="diffLoading" class="content-meta">正在计算结构差异…</p>
        <p v-else-if="diffError" class="versions-feedback versions-feedback--error" role="alert">
          {{ diffError }}
        </p>
        <template v-else-if="diffResult">
          <div class="diff-summary-pills">
            <span class="diff-pill"> {{ diffResult.from.label }} → {{ diffResult.to.label }} </span>
            <span class="diff-pill diff-pill--added">
              +{{ diffResult.diff.summary.nodesAdded }} 节点
            </span>
            <span class="diff-pill diff-pill--removed">
              -{{ diffResult.diff.summary.nodesRemoved }} 节点
            </span>
            <span class="diff-pill diff-pill--changed">
              ~{{ diffResult.diff.summary.nodesModified }} 节点配置
            </span>
            <span class="diff-pill">
              连线 +{{ diffResult.diff.summary.edgesAdded }} / -{{
                diffResult.diff.summary.edgesRemoved
              }}
              / ~{{ diffResult.diff.summary.edgesModified }}
            </span>
          </div>

          <p v-if="!diffResult.diff.hasChanges" class="content-meta">
            两个快照在节点、连线、参数和运行设置上完全一致，无结构差异。
          </p>

          <div v-else class="diff-sections">
            <div
              v-if="
                diffResult.diff.nodes.added.length ||
                diffResult.diff.nodes.removed.length ||
                diffResult.diff.nodes.modified.length
              "
              class="diff-section"
            >
              <h4>节点变更</h4>
              <ul class="diff-list">
                <li
                  v-for="node in diffResult.diff.nodes.added"
                  :key="`add-${node.nodeId}`"
                  class="diff-item diff-item--added"
                >
                  <strong>[新增节点] {{ node.name }}（{{ node.nodeId }} · {{ node.type }}）</strong>
                </li>
                <li
                  v-for="node in diffResult.diff.nodes.removed"
                  :key="`rem-${node.nodeId}`"
                  class="diff-item diff-item--removed"
                >
                  <strong>[删除节点] {{ node.name }}（{{ node.nodeId }} · {{ node.type }}）</strong>
                </li>
                <li
                  v-for="node in diffResult.diff.nodes.modified"
                  :key="`mod-${node.nodeId}`"
                  class="diff-item diff-item--changed"
                >
                  <strong>[修改节点] {{ node.name }}（{{ node.nodeId }}）</strong>
                  <p v-if="node.beforeType !== node.afterType" class="content-meta">
                    类型：{{ node.beforeType }} → {{ node.afterType }}
                  </p>
                  <p
                    v-if="node.beforeDefinitionVersion !== node.afterDefinitionVersion"
                    class="content-meta"
                  >
                    定义版本：v{{ node.beforeDefinitionVersion }} → v{{
                      node.afterDefinitionVersion
                    }}
                  </p>
                  <ul v-if="node.configChanges.length" class="diff-config-list">
                    <li v-for="field in node.configChanges" :key="field.key">
                      <code>{{ field.key }}</code>
                      <span v-if="field.kind === 'added'">
                        新增：<code>{{ JSON.stringify(field.after) }}</code>
                      </span>
                      <span v-else-if="field.kind === 'removed'">
                        移除：<code>{{ JSON.stringify(field.before) }}</code>
                      </span>
                      <span v-else>
                        <code>{{ JSON.stringify(field.before) }}</code> →
                        <code>{{ JSON.stringify(field.after) }}</code>
                      </span>
                    </li>
                  </ul>
                </li>
              </ul>
            </div>

            <div
              v-if="
                diffResult.diff.edges.added.length ||
                diffResult.diff.edges.removed.length ||
                diffResult.diff.edges.modified.length
              "
              class="diff-section"
            >
              <h4>连线变更</h4>
              <ul class="diff-list">
                <li
                  v-for="edge in diffResult.diff.edges.added"
                  :key="`eadd-${edge.id}`"
                  class="diff-item diff-item--added"
                >
                  [新增连线] {{ edge.source }}:{{ edge.sourcePort }} → {{ edge.target }}:{{
                    edge.targetPort
                  }}
                </li>
                <li
                  v-for="edge in diffResult.diff.edges.removed"
                  :key="`erem-${edge.id}`"
                  class="diff-item diff-item--removed"
                >
                  [删除连线] {{ edge.source }}:{{ edge.sourcePort }} → {{ edge.target }}:{{
                    edge.targetPort
                  }}
                </li>
                <li
                  v-for="edge in diffResult.diff.edges.modified"
                  :key="`emod-${edge.edgeId}`"
                  class="diff-item diff-item--changed"
                >
                  [修改连线 {{ edge.edgeId }}] {{ edge.before.source }}:{{
                    edge.before.sourcePort
                  }}
                  → {{ edge.before.target }}:{{ edge.before.targetPort }} 改为
                  {{ edge.after.source }}:{{ edge.after.sourcePort }} → {{ edge.after.target }}:{{
                    edge.after.targetPort
                  }}
                </li>
              </ul>
            </div>

            <div
              v-if="
                diffResult.diff.inputsChanged ||
                diffResult.diff.outputsChanged ||
                diffResult.diff.settingsChanges.length
              "
              class="diff-section"
            >
              <h4>契约与运行设置变更</h4>
              <ul class="diff-list">
                <li v-if="diffResult.diff.inputsChanged" class="diff-item diff-item--changed">
                  输入 Schema（inputs）已变更
                </li>
                <li v-if="diffResult.diff.outputsChanged" class="diff-item diff-item--changed">
                  输出 Schema（outputs）已变更
                </li>
                <li
                  v-for="setting in diffResult.diff.settingsChanges"
                  :key="setting.key"
                  class="diff-item diff-item--changed"
                >
                  <code>settings.{{ setting.key }}</code
                  >：{{ setting.before }} → {{ setting.after }}
                </li>
              </ul>
            </div>
          </div>
        </template>
      </section>
    </div>

    <ElDialog v-model="snapshotOpen" :title="snapshotTitle" width="760px" destroy-on-close>
      <p v-if="snapshotLoading" class="content-meta">正在读取不可变快照…</p>
      <p v-else-if="snapshotError" class="versions-feedback versions-feedback--error" role="alert">
        {{ snapshotError }}
      </p>
      <template v-else-if="snapshotDetail">
        <p class="content-meta">
          Schema {{ snapshotDetail.schemaVersion }} · Hash
          <code>{{ snapshotDetail.definitionHash }}</code> · 发布于
          {{ formatTime(snapshotDetail.publishedAt) }}
        </p>
        <p
          v-if="
            snapshotDetail.schemaCompatibility && !snapshotDetail.schemaCompatibility.compatible
          "
          class="versions-feedback versions-feedback--error"
          role="alert"
        >
          {{ snapshotDetail.schemaCompatibility.message }}
        </p>
        <pre class="snapshot-json">{{ formatJson(snapshotDetail.definition) }}</pre>
      </template>
    </ElDialog>
  </div>
</template>

<style scoped>
.versions-stack {
  display: grid;
  gap: 20px;
}
.versions-card {
  display: grid;
  gap: 16px;
  padding: 22px 24px;
}
.versions-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}
.versions-header__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.versions-header__title-row h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
  white-space: nowrap;
}
.versions-count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 20px;
  padding: 0 7px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 11px;
  font-weight: 700;
}
.versions-header__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.versions-refresh-btn {
  width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.versions-publish-btn {
  width: auto;
  height: 34px;
  min-height: 34px;
  padding: 6px 14px;
  white-space: nowrap;
  flex-shrink: 0;
}
.versions-feedback {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--af-radius-sm);
  font-size: 13px;
}
.versions-feedback--ok {
  background: var(--af-color-success-soft);
  color: var(--af-color-success);
}
.versions-feedback--error {
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger);
}
.versions-table-wrap {
  overflow: visible;
}
.version-cell {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.version-stamp {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  clip-path: var(--clip-torn-btn);
  background: #e4ece9;
  color: #2f5d50;
  font-size: 12px;
  font-weight: 700;
}
.version-hash {
  font-size: 11.5px;
  color: var(--paper-ink-subtle, #8d867b);
}
.version-summary-line {
  font-size: 12.5px;
  color: var(--paper-ink-secondary, #4a4640);
}
.version-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.version-action-btn {
  padding: 4px 10px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-node);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease;
}
.version-action-btn:hover:not(:disabled) {
  background: #e5dfd2;
}
.version-action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.version-more-wrap {
  position: relative;
}
.version-more-btn {
  width: 28px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-node);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 1px;
  cursor: pointer;
}
.version-more-btn:hover {
  background: rgba(35, 33, 30, 0.07);
  color: var(--paper-ink, #23211e);
}
.version-more-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 30;
  min-width: 148px;
  padding: 6px;
  display: grid;
  gap: 2px;
  background: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-card);
  filter: var(--paper-drop-md);
}
.version-more-menu__item {
  width: 100%;
  padding: 6px 10px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink, #23211e);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.version-more-menu__item:hover:not(:disabled) {
  background: rgba(35, 33, 30, 0.07);
}
.version-diff-box {
  display: grid;
  gap: 14px;
}
.version-diff-box__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
}
.version-diff-box__header h3 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
}
.version-diff-box__selectors {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.diff-select-item {
  min-width: 156px;
}
.diff-swap-sep {
  color: var(--paper-ink-subtle, #8d867b);
  font-size: 13px;
  font-weight: 600;
  user-select: none;
}
.diff-summary-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.diff-pill {
  padding: 3px 10px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-surface-muted);
  color: var(--af-color-text);
  font-size: 12px;
  font-weight: 500;
}
.diff-pill--added {
  background: var(--af-color-success-soft);
  color: var(--af-color-success);
}
.diff-pill--removed {
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger);
}
.diff-pill--changed {
  background: var(--af-color-warning-soft);
  color: var(--af-color-warning);
}
.diff-sections {
  display: grid;
  gap: 14px;
}
.diff-section h4 {
  margin: 0 0 8px;
  font-size: 14px;
}
.diff-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.diff-item {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--af-radius-sm);
  border: 1px solid var(--af-color-border);
  font-size: 13px;
}
.diff-item--added {
  border-color: var(--af-color-success);
  background: var(--af-color-success-soft);
}
.diff-item--removed {
  border-color: var(--af-color-danger);
  background: var(--af-color-danger-soft);
}
.diff-item--changed {
  border-color: var(--af-color-warning);
  background: var(--af-color-warning-soft);
}
.diff-config-list {
  display: grid;
  gap: 4px;
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
}
.snapshot-json {
  max-height: 440px;
  overflow: auto;
  padding: 12px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-sm);
  background: var(--af-color-surface-muted);
  font-size: 12px;
  line-height: 1.5;
}

/* 抽屉紧凑模式样式 */
.compact-versions {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.compact-versions__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.compact-versions__title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #18181b;
  font-size: 13px;
  font-weight: 700;
}

.compact-count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 11px;
  font-weight: 600;
}

.compact-refresh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: #a1a1aa;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.compact-refresh-btn:hover:not(:disabled) {
  background: #f4f4f5;
  color: #3f3f46;
}

.compact-loading {
  margin: 12px 0;
  text-align: center;
  color: #a1a1aa;
  font-size: 12.5px;
}

.compact-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  border-radius: 16px;
  background: rgba(250, 250, 250, 0.75);
  padding: 32px 24px;
}

.compact-empty__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 16px;
  background: #ffffff;
  border: 1px solid #f4f4f5;
  box-shadow: 0 1px 2px rgba(24, 24, 27, 0.04);
  color: #18181b;
}

.compact-empty strong {
  margin-top: 14px;
  color: #27272a;
  font-size: 14px;
  font-weight: 600;
}

.compact-empty p {
  margin: 4px 0 0;
  color: #71717a;
  font-size: 12px;
  line-height: 1.5;
}

.compact-empty__em {
  color: #3f3f46;
  font-weight: 500;
}

.compact-version-list {
  display: grid;
  gap: 8px;
}

.compact-version-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
  border: 0;
  transition: background-color 140ms ease;
}

.compact-version-row:hover {
  background: var(--paper-sheet-warm, #f4efe4);
}

.compact-version-row__main {
  min-width: 0;
  flex: 1;
}

.compact-version-row__top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.compact-version-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #e4ece9;
  color: #2f5d50;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.compact-version-time {
  color: var(--paper-ink-muted, #6c665d);
  font-size: 11px;
}

.compact-version-meta {
  margin: 3px 0 0;
  color: var(--paper-ink-subtle, #8d867b);
  font-size: 11px;
}

.compact-version-row__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.compact-row-btn {
  padding: 5px 10px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  opacity: 0.88;
  transition:
    opacity 140ms ease,
    background-color 140ms ease,
    color 140ms ease;
}

.compact-row-btn:hover:not(:disabled) {
  opacity: 1;
  background: var(--paper-sheet-bright, #fcfaf6);
  color: var(--paper-ink, #23211e);
}

.compact-version-row:hover .compact-row-btn {
  opacity: 1;
}

.compact-row-btn.is-primary {
  background: #e5ebe8;
  color: #2f5d50;
}

.compact-row-btn.is-primary:hover:not(:disabled) {
  background: #d7e4de;
  color: #23473d;
}
</style>
