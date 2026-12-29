<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiRequest } from '@/api/http';
import { useAuthStore } from '@/stores/auth';
import { useWorkspaceStore } from '@/stores/workspaces';
import RunDebugDetail from './RunDebugDetail.vue';
import { runLabels, timeText } from './debug-data';
import { runRequestError } from './run-stream';
import type { Page } from './debug-data';
import type { RunSummary } from './run-stream';
import AppIcon from '@/components/ui/AppIcon.vue';

const auth = useAuthStore();
const workspace = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const routeWorkspaceId = computed(() => route.query.workspaceId);
const explicitWorkspace = computed(() => routeWorkspaceId.value !== undefined);
const hasRun = computed(() => route.query.runId !== undefined);
const runId = computed(() => (typeof route.query.runId === 'string' ? route.query.runId : ''));
const activeRunId = computed(
  () => runId.value || (!hasRun.value && rows.value.length ? (rows.value[0]?.runId ?? '') : ''),
);
const waitingForWorkspace = computed(() =>
  Boolean(auth.user && !workspace.error && (!workspace.hasLoaded || workspace.isLoading)),
);
const scopedWorkspace = computed(() => {
  if (!auth.user || !workspace.hasLoaded || workspace.isLoading || workspace.error) return null;
  const id = explicitWorkspace.value ? routeWorkspaceId.value : workspace.currentWorkspaceId;
  return workspace.workspaces.find((entry) => entry.id === id) ?? null;
});
const legacyRun = computed(() => hasRun.value && !explicitWorkspace.value);
const workspaceId = computed(() => (legacyRun.value ? null : (scopedWorkspace.value?.id ?? null)));
const page = ref(1);
const reload = ref(0);
const rows = shallowRef<RunSummary[]>([]);
const total = ref(0);
const busy = ref(false);
const failed = ref(false);
const historyError = ref('');
const canCancel = computed(() => ['owner', 'editor'].includes(scopedWorkspace.value?.role ?? ''));

watch(
  scopedWorkspace,
  (entry) => {
    if (explicitWorkspace.value && entry) workspace.select(entry.id, false);
  },
  { immediate: true },
);

function retryWorkspaces() {
  if (auth.user) void workspace.load(auth.user.id).catch(() => undefined);
}

watch(
  () => [auth.user?.id, workspaceId.value] as const,
  () => {
    rows.value = [];
    total.value = 0;
    page.value = 1;
  },
);

function scopeLegacyRun() {
  const id = scopedWorkspace.value?.id;
  if (id && runId.value)
    void router.replace({ name: 'run-debug', query: { workspaceId: id, runId: runId.value } });
}

watch(
  () => [auth.user?.id, workspaceId.value, page.value, reload.value] as const,
  async ([user, id, number], _, cleanup) => {
    if (!user || !id) return;
    const controller = new AbortController();
    cleanup(() => controller.abort());
    busy.value = true;
    failed.value = false;
    historyError.value = '';
    try {
      const result = await apiRequest<Page<RunSummary>>(
        `/workspaces/${id}/runs?page=${number}&pageSize=10`,
        {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        },
      );
      if (controller.signal.aborted) return;
      if (!Array.isArray(result.items) || !Number.isInteger(result.total))
        throw new Error('运行历史响应格式无效。');
      rows.value = result.items;
      total.value = result.total;
    } catch (error) {
      if (!controller.signal.aborted) {
        historyError.value = runRequestError(error, '运行历史读取失败。');
        failed.value = true;
      }
    } finally {
      if (!controller.signal.aborted) busy.value = false;
    }
  },
  { immediate: true },
);
</script>

<template>
  <main class="run-debug-page">
    <p v-if="waitingForWorkspace" role="status">正在确认工作空间权限…</p>
    <div v-else-if="workspace.error" role="alert">
      {{ workspace.error }}
      <button class="editor-button" type="button" @click="retryWorkspaces">重试</button>
    </div>
    <div v-else-if="explicitWorkspace && !workspaceId" role="alert">
      当前无法访问链接指定的工作空间。
      <RouterLink :to="{ name: 'run-debug' }">返回可访问的工作空间</RouterLink>
    </div>
    <div v-else-if="legacyRun">
      <p>此链接缺少工作空间。请明确选择后查看运行。</p>
      <button
        v-if="scopedWorkspace && runId"
        class="editor-button"
        type="button"
        @click="scopeLegacyRun"
      >
        在 {{ scopedWorkspace.name }} 中查看
      </button>
      <RouterLink :to="{ name: 'run-debug' }">返回运行列表</RouterLink>
    </div>
    <p v-else-if="!workspaceId">请选择工作空间。</p>
    <div v-else class="run-debug-split">
      <!-- 左侧运行历史侧栏（w-80 / 320px，默认高亮首条） -->
      <aside class="run-history-sidebar" aria-label="工作空间运行历史">
        <div class="run-history-sidebar__head">
          <div class="run-history-sidebar__title">
            <strong>运行历史</strong>
            <span class="mono">{{ total }}</span>
          </div>
          <button
            class="run-icon-btn"
            type="button"
            :disabled="busy"
            aria-label="刷新列表"
            title="刷新列表"
            @click="reload++"
          >
            <AppIcon name="refresh" :size="14" />
          </button>
        </div>

        <p v-if="failed" class="run-sidebar-msg run-sidebar-msg--err" role="alert">
          运行历史加载失败：{{ historyError }}
        </p>
        <p v-else-if="busy && !rows.length" class="run-sidebar-msg">正在加载运行历史…</p>
        <p v-else-if="!rows.length" class="run-sidebar-msg">此工作空间暂无运行记录。</p>

        <ul v-else class="run-sidebar-list">
          <li v-for="run in rows" :key="run.runId">
            <RouterLink
              class="run-pill-item"
              :class="{ 'run-pill-item--active': activeRunId === run.runId }"
              :to="{ name: 'run-debug', query: { workspaceId, runId: run.runId } }"
              :aria-current="activeRunId === run.runId ? 'true' : undefined"
            >
              <div class="run-pill-item__top">
                <span class="run-pill-item__name">{{ run.workflow.name }}</span>
                <span class="run-pill-item__status" :data-status="run.status">{{
                  run.cancelRequestedAt && run.status === 'running'
                    ? '正在取消'
                    : runLabels[run.status]
                }}</span>
              </div>
              <div class="run-pill-item__meta mono">
                <span>{{ timeText(run.createdAt) }}</span>
                <span>{{ run.runId.slice(0, 8) }}</span>
              </div>
            </RouterLink>
          </li>
        </ul>

        <div v-if="total > 10" class="run-sidebar-pager">
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="busy || page === 1"
            @click="page--"
          >
            上一页
          </button>
          <span class="mono">第 {{ page }} 页</span>
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="busy || page * 10 >= total"
            @click="page++"
          >
            下一页
          </button>
        </div>
      </aside>

      <!-- 右侧遥测与执行快照详情区 -->
      <section class="run-debug-main" aria-label="运行遥测与快照详情">
        <RunDebugDetail
          v-if="activeRunId && auth.user"
          :key="JSON.stringify([auth.user.id, workspaceId, activeRunId])"
          :workspace-id="workspaceId"
          :run-id="activeRunId"
          :can-cancel="canCancel"
          @changed="reload++"
        />
        <p v-else-if="hasRun" class="run-empty-card" role="alert">运行不存在或不可访问。</p>
        <p v-else-if="!busy" class="run-empty-card">
          此工作空间暂无运行记录，请先在空间画布中运行一次工作流。
        </p>
      </section>
    </div>
  </main>
</template>

<style scoped>
.run-debug-page {
  min-width: 0;
  display: grid;
  gap: 18px;
}

.run-debug-split {
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

.run-history-sidebar {
  position: sticky;
  top: 86px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: calc(100vh - 186px);
  padding: 16px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-xl);
  background: var(--af-color-surface);
  box-shadow: var(--af-shadow-card);
  overflow: hidden;
}

.run-history-sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.run-history-sidebar__title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.run-history-sidebar__title strong {
  color: var(--af-color-text);
  font-size: 14.5px;
  font-weight: 700;
}

.run-history-sidebar__title span {
  padding: 2px 8px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-surface-muted);
  color: var(--af-color-text-subtle);
  font-size: 11px;
  font-weight: 700;
}

.run-icon-btn {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--af-color-border);
  border-bottom: 2px solid var(--af-color-border-strong);
  border-radius: 10px;
  background: var(--af-color-surface);
  color: var(--af-color-text-muted);
  cursor: pointer;
}

.run-icon-btn:hover:not(:disabled) {
  background: var(--af-color-surface-muted);
  color: var(--af-color-text);
}

.run-sidebar-msg {
  margin: 0;
  color: var(--af-color-text-muted);
  font-size: 12.5px;
}

.run-sidebar-msg--err {
  color: var(--af-color-danger-border);
}

.run-sidebar-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 2px 2px 4px;
  list-style: none;
  overflow-y: auto;
}

.run-pill-item {
  display: grid;
  gap: 6px;
  padding: 11px 13px;
  border: 1px solid var(--af-color-border);
  border-bottom: 3px solid var(--af-color-border-strong);
  border-radius: 14px;
  background: var(--af-color-surface);
  color: var(--af-color-text);
  text-decoration: none;
  font-size: 12.5px;
  transition:
    transform 180ms var(--af-ease-spring),
    border-color 140ms ease,
    background-color 140ms ease;
}

.run-pill-item:hover {
  transform: translateY(-1px);
  background: var(--af-color-surface-muted);
}

.run-pill-item--active {
  border-color: #18181b;
  background: #f4f4f5;
  box-shadow: 0 0 0 1px #18181b;
}

.run-pill-item__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.run-pill-item__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 700;
  color: var(--af-color-text);
}

.run-pill-item__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  color: var(--af-color-text-subtle);
  font-size: 11px;
}

.run-pill-item__status {
  padding: 2px 8px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-surface-muted);
  font-size: 10.5px;
  font-weight: 700;
  white-space: nowrap;
}

.run-pill-item__status[data-status='succeeded'] {
  background: var(--af-color-success-soft);
  color: var(--af-color-success-border);
}

.run-pill-item__status[data-status='failed'] {
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger-border);
}

.run-pill-item__status[data-status='running'],
.run-pill-item__status[data-status='queued'] {
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary-hover);
}

.run-pill-item__status[data-status='waiting_approval'] {
  background: var(--af-color-warning-soft);
  color: var(--af-color-warning-border);
}

.run-sidebar-pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--af-color-border);
  font-size: 11.5px;
  color: var(--af-color-text-muted);
}

.run-debug-main {
  min-width: 0;
}

.run-empty-card {
  margin: 0;
  padding: 28px 24px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-xl);
  background: var(--af-color-surface);
  color: var(--af-color-text-muted);
  font-size: 13.5px;
  text-align: center;
}

@media (max-width: 980px) {
  .run-debug-split {
    grid-template-columns: 1fr;
  }

  .run-history-sidebar {
    position: static;
    max-height: none;
  }
}
</style>
