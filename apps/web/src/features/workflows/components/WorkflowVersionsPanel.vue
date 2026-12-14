<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { ElDialog, ElMessage, ElMessageBox } from 'element-plus';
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

const props = defineProps<{
  workspaceId: string;
  workflowId: string;
  draftRevision: number;
  canWrite: boolean;
}>();

const emit = defineEmits<{
  published: [version: WorkflowVersionDetail];
  rolledBack: [result: { mode: 'draft' | 'publish'; targetVersionNumber: number }];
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
let listRequestId = 0;
let diffRequestId = 0;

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
      ? `将使用不可变快照 v${version.versionNumber} 更新草稿并发布为一个全新的递增版本（v${(versions.value[0]?.versionNumber ?? version.versionNumber) + 1}），历史版本均保持不可变且不会丢失。是否继续？`
      : `将使用不可变快照 v${version.versionNumber} 覆盖当前草稿并递增草稿修订号，历史发布版本均保持不可变。是否继续？`;
  try {
    await ElMessageBox.confirm(prompt, title, {
      confirmButtonText: '确认回滚',
      cancelButtonText: '取消',
      type: 'warning',
    });
  } catch {
    return;
  }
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
  <section class="content-panel versions-panel" aria-label="不可变发布版本与结构 Diff">
    <div class="panel-heading">
      <div>
        <h2>发布版本与回滚历史</h2>
        <p>
          共 {{ total }} 个不可变发布版本 · 当前草稿修订
          {{ draftRevision }}（运行发布版本时不受后续草稿改动影响）
        </p>
      </div>
      <div class="panel-actions">
        <button
          class="button button--secondary"
          type="button"
          :disabled="loading"
          @click="loadVersions"
        >
          刷新版本
        </button>
        <button
          v-if="canWrite"
          class="button button--primary"
          type="button"
          :disabled="publishing"
          @click="handlePublish"
        >
          {{ publishing ? '正在发布…' : `发布当前草稿（修订 ${draftRevision}）` }}
        </button>
      </div>
    </div>

    <p v-if="actionFeedback" class="versions-feedback versions-feedback--ok" role="status">
      {{ actionFeedback }}
    </p>
    <p v-if="actionError" class="versions-feedback versions-feedback--error" role="alert">
      {{ actionError }}
    </p>
    <p v-if="error" class="versions-feedback versions-feedback--error" role="alert">{{ error }}</p>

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
              <strong>v{{ item.versionNumber }}</strong>
              <small>Schema {{ item.schemaVersion }}</small>
            </td>
            <td>
              <code :title="item.definitionHash">{{ item.definitionHash.slice(0, 12) }}…</code>
              <small>
                {{ item.nodeCount }} 节点 · {{ item.edgeCount }} 连线 · {{ item.runCount }} 次运行
              </small>
            </td>
            <td>
              <span>{{ item.createdBy.displayName || item.createdBy.email }}</span>
              <small>{{ formatTime(item.publishedAt) }}</small>
            </td>
            <td>
              <div class="version-row-actions">
                <button
                  class="button button--secondary"
                  type="button"
                  @click="openSnapshot(item.id)"
                >
                  查看快照
                </button>
                <button
                  class="button button--secondary"
                  type="button"
                  @click="
                    diffFrom = item.id;
                    diffTo = 'draft';
                  "
                >
                  与草稿对比
                </button>
                <template v-if="canWrite">
                  <button
                    class="button button--secondary"
                    type="button"
                    :disabled="rollbackBusyId !== null"
                    @click="handleRollback(item, 'draft')"
                  >
                    回滚到草稿
                  </button>
                  <button
                    class="button button--secondary"
                    type="button"
                    :disabled="rollbackBusyId !== null"
                    @click="handleRollback(item, 'publish')"
                  >
                    回滚并发布新版本
                  </button>
                </template>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="versions.length" class="version-diff-box" aria-label="版本结构 Diff 对比">
      <div class="version-diff-box__header">
        <div>
          <h3>结构化版本 Diff</h3>
          <p class="content-meta">
            比较两个不可变版本（或版本与当前草稿）在节点、连线、参数和运行设置上的结构差异。
          </p>
        </div>
        <div class="version-diff-box__selectors">
          <label class="field-label">
            基准版本
            <select v-model="diffFrom" class="text-input">
              <option v-for="item in versions" :key="item.id" :value="item.id">
                v{{ item.versionNumber }}（{{ item.definitionHash.slice(0, 8) }}）
              </option>
            </select>
          </label>
          <label class="field-label">
            对比目标
            <select v-model="diffTo" class="text-input">
              <option value="draft">当前草稿（修订 {{ draftRevision }}）</option>
              <option v-for="item in versions" :key="item.id" :value="item.id">
                v{{ item.versionNumber }}（{{ item.definitionHash.slice(0, 8) }}）
              </option>
            </select>
          </label>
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
                  定义版本：v{{ node.beforeDefinitionVersion }} → v{{ node.afterDefinitionVersion }}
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
                [修改连线 {{ edge.edgeId }}] {{ edge.before.source }}:{{ edge.before.sourcePort }} →
                {{ edge.before.target }}:{{ edge.before.targetPort }} 改为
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
  </section>
</template>

<style scoped>
.versions-panel {
  display: grid;
  gap: 16px;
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
  overflow-x: auto;
}
.version-row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.version-diff-box {
  display: grid;
  gap: 12px;
  padding-top: 16px;
  border-top: 1px solid var(--af-color-border);
}
.version-diff-box__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 12px;
}
.version-diff-box__header h3 {
  margin: 0 0 4px;
  font-size: 16px;
}
.version-diff-box__selectors {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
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
</style>
