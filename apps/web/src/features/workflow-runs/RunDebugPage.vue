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

const auth = useAuthStore();
const workspace = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const routeWorkspaceId = computed(() => route.query.workspaceId);
const explicitWorkspace = computed(() => routeWorkspaceId.value !== undefined);
const hasRun = computed(() => route.query.runId !== undefined);
const runId = computed(() => (typeof route.query.runId === 'string' ? route.query.runId : ''));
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
    <h1>运行调试</h1>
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
    <template v-else>
      <details class="run-list" open>
        <summary>工作空间运行历史</summary>
        <div class="run-list__navigation">
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="busy"
            @click="reload++"
          >
            刷新列表
          </button>
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="busy || page === 1"
            @click="page--"
          >
            上一页
          </button>
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="busy || page * 10 >= total"
            @click="page++"
          >
            下一页
          </button>
          <span>第 {{ page }} 页 · {{ total }} 次运行</span>
        </div>
        <p v-if="failed" role="alert">运行历史加载失败：{{ historyError }}</p>
        <p v-else-if="busy">正在加载运行历史…</p>
        <p v-else-if="!rows.length">此工作空间暂无运行记录。</p>
        <ul v-else>
          <li v-for="run in rows" :key="run.runId">
            <RouterLink
              :to="{ name: 'run-debug', query: { workspaceId, runId: run.runId } }"
              :aria-current="runId === run.runId ? 'true' : undefined"
            >
              {{ run.workflow.name }} · {{ timeText(run.createdAt) }} ·
              {{
                run.cancelRequestedAt && run.status === 'running'
                  ? '正在取消'
                  : runLabels[run.status]
              }}
            </RouterLink>
          </li>
        </ul>
      </details>
      <RunDebugDetail
        v-if="runId && auth.user"
        :key="JSON.stringify([auth.user.id, workspaceId, runId])"
        :workspace-id="workspaceId"
        :run-id="runId"
        :can-cancel="canCancel"
        @changed="reload++"
      />
      <p v-else-if="hasRun" role="alert">运行不存在或不可访问。</p>
      <p v-else>选择一次运行以打开详情。</p>
    </template>
  </main>
</template>

<style scoped>
.run-debug-page {
  min-width: 0;
  display: grid;
  gap: 16px;
}
h1 {
  margin: 0;
}
.run-list {
  padding: 14px;
  border: 1px solid var(--af-color-border);
  border-radius: 8px;
  background: var(--af-color-surface);
}
.run-list summary {
  cursor: pointer;
  font-weight: 600;
}
.run-list__navigation {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-block: 10px;
}
ul {
  margin-bottom: 0;
  padding-left: 20px;
}
li {
  padding: 3px 0;
}
[aria-current='true'] {
  font-weight: 700;
}
</style>
