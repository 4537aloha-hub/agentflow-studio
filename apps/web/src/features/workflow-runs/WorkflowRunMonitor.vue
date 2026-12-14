<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { WorkflowRunStatus } from '@agentflow/shared-types';
import { listWorkflowVersions } from '@/api/content';
import type { WorkflowVersionSummary } from '@/api/content';
import { newRunState } from './run-state';
import { createWorkflowRun, runHistory, runRequestError, subscribeRun } from './run-stream';
import type { ConnectionStatus, RunSummary } from './run-stream';
import type { RunOverlay } from './run-overlay';

const props = defineProps<{
  workspaceId: string;
  workflowId: string;
  runId: string;
  draftRevision: number;
  dirty: boolean;
  canRun: boolean;
  versionsSignal?: number;
}>();
const emit = defineEmits<{ select: [string]; overlay: [RunOverlay | null] }>();
const history = shallowRef<RunSummary[]>([]);
const versions = shallowRef<WorkflowVersionSummary[]>([]);
const selectedVersionId = ref('');
const isDraftTarget = computed(() => selectedVersionId.value === '');
const historyStatus = ref<'loading' | 'ready' | 'error'>('loading');
const historyReload = ref(0);
const retry = ref(0);
const detail = shallowRef<RunSummary>();
const status = ref<WorkflowRunStatus>();
const seq = ref(0);
const connection = ref<ConnectionStatus>('connecting');
const historyError = ref('');
const runInput = ref('{}');
const runError = ref('');
const creatingRun = ref(false);
let state = newRunState('');

const statusLabels: Record<WorkflowRunStatus, string> = {
  queued: '排队中',
  running: '运行中',
  waiting_approval: '等待审批',
  succeeded: '成功',
  failed: '失败',
  canceled: '已取消',
};
const connectionLabels: Record<ConnectionStatus, string> = {
  connecting: '正在连接',
  connected: '已连接',
  reconnecting: '正在重连',
  offline: '连接中断',
  forbidden: '当前无法访问该运行',
  ended: '事件已同步',
};
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });

watch(
  () => [props.workspaceId, props.workflowId, historyReload.value] as const,
  async ([workspaceId, workflowId], _, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    historyStatus.value = 'loading';
    historyError.value = '';
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      const response = await runHistory(workspaceId, workflowId, signal);
      if (controller.signal.aborted) return;
      if (!Array.isArray(response.items)) throw new Error('运行历史响应格式无效。');
      history.value = response.items;
      historyStatus.value = 'ready';
    } catch (error) {
      if (!controller.signal.aborted) {
        historyError.value = runRequestError(error, '运行历史读取失败。');
        historyStatus.value = 'error';
      }
    }
  },
  { immediate: true },
);

watch(
  () => [props.workspaceId, props.workflowId, props.versionsSignal ?? 0] as const,
  async ([workspaceId, workflowId]) => {
    try {
      const page = await listWorkflowVersions(workspaceId, workflowId, 1, 50);
      versions.value = page.items;
      if (selectedVersionId.value && !page.items.some((v) => v.id === selectedVersionId.value)) {
        selectedVersionId.value = '';
      }
    } catch {
      versions.value = [];
    }
  },
  { immediate: true },
);

async function startRun() {
  if (!props.canRun || (isDraftTarget.value && props.dirty) || creatingRun.value) return;
  runError.value = '';
  let input: unknown;
  try {
    input = JSON.parse(runInput.value) as unknown;
  } catch {
    runError.value = '运行输入必须是有效 JSON。';
    return;
  }
  creatingRun.value = true;
  try {
    const created = selectedVersionId.value
      ? await createWorkflowRun(
          props.workspaceId,
          props.workflowId,
          input,
          props.draftRevision,
          crypto.randomUUID(),
          selectedVersionId.value,
        )
      : await createWorkflowRun(
          props.workspaceId,
          props.workflowId,
          input,
          props.draftRevision,
          crypto.randomUUID(),
        );
    if (created.workspaceId !== props.workspaceId || created.workflowId !== props.workflowId) {
      throw new Error('服务器返回的运行范围与当前工作流不一致。');
    }
    historyReload.value++;
    emit('select', created.runId);
  } catch (error) {
    runError.value = runRequestError(error, '创建运行失败。');
  } finally {
    creatingRun.value = false;
  }
}

watch(
  () => [props.runId, retry.value] as const,
  ([runId], _, onCleanup) => {
    if (state.runId !== runId) {
      state = newRunState(runId);
      detail.value = undefined;
      status.value = undefined;
      seq.value = 0;
      emit('overlay', null);
    }
    if (!runId) return;
    const current = state;
    const controller = new AbortController();
    let frame: number | undefined;
    onCleanup(() => {
      controller.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
      emit('overlay', null);
    });
    function render() {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (controller.signal.aborted) return;
        seq.value = current.seq;
        status.value = current.seq ? current.status : detail.value?.status;
        if (detail.value) emit('overlay', { detail: detail.value, nodes: new Map(current.nodes) });
      });
    }
    void subscribeRun(props.workspaceId, props.workflowId, runId, current, controller.signal, {
      detail(value) {
        detail.value = value;
        render();
      },
      state: render,
      connection(value) {
        connection.value = value;
        if (value === 'forbidden') {
          detail.value = undefined;
          status.value = undefined;
          seq.value = 0;
          state = newRunState('');
          emit('overlay', null);
        }
      },
    });
  },
  { immediate: true },
);
</script>

<template>
  <section class="run-monitor" aria-label="工作流运行状态">
    <div class="run-monitor__controls">
      <label for="run-monitor-selection">查看运行</label>
      <select
        id="run-monitor-selection"
        :value="runId"
        @change="emit('select', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">选择最近一次运行</option>
        <option v-if="runId && !history.some((run) => run.runId === runId)" :value="runId">
          {{ runId }}
        </option>
        <option v-for="run in history" :key="run.runId" :value="run.runId">
          {{ timeFormat.format(new Date(run.createdAt)) }} · {{ run.runId.slice(0, 8) }}
        </option>
      </select>
      <button
        type="button"
        class="editor-button editor-button--secondary"
        :disabled="historyStatus === 'loading'"
        @click="historyReload++"
      >
        刷新列表
      </button>
    </div>
    <p v-if="historyStatus === 'loading'">正在读取运行历史…</p>
    <p v-else-if="historyStatus === 'error'" role="alert">运行历史加载失败：{{ historyError }}</p>
    <p v-else-if="!history.length">此工作流暂无运行记录。</p>
    <form v-if="canRun" class="run-monitor__create" @submit.prevent="startRun">
      <div class="run-monitor__controls">
        <label for="run-monitor-target">运行目标</label>
        <select id="run-monitor-target" v-model="selectedVersionId" :disabled="creatingRun">
          <option value="">当前草稿（修订 {{ draftRevision }}）</option>
          <option v-for="ver in versions" :key="ver.id" :value="ver.id">
            不可变发布版本 v{{ ver.versionNumber }}（{{ ver.definitionHash.slice(0, 8) }}）
          </option>
        </select>
      </div>
      <label for="run-monitor-input">运行输入（JSON）</label>
      <textarea
        id="run-monitor-input"
        v-model="runInput"
        class="run-monitor__input"
        rows="3"
        spellcheck="false"
        :disabled="creatingRun"
        aria-describedby="run-monitor-input-help"
      />
      <p id="run-monitor-input-help" class="run-monitor__hint">
        <template v-if="isDraftTarget">
          运行使用服务器上已保存的草稿修订 {{ draftRevision }}。有未保存编辑时，请先保存后再启动。
        </template>
        <template v-else>
          运行将严格绑定所选不可变发布版本快照，当前草稿修改不会影响本次运行结果。
        </template>
      </p>
      <p v-if="isDraftTarget && dirty" class="run-monitor__hint" role="status">
        当前画布有未保存修改，保存完成后才能运行草稿（或直接切换至已发布版本运行）。
      </p>
      <p v-if="runError" class="run-monitor__error" role="alert">{{ runError }}</p>
      <button
        class="editor-button"
        type="submit"
        :disabled="(isDraftTarget && dirty) || creatingRun"
        aria-label="运行工作流"
      >
        {{ creatingRun ? '正在创建运行…' : '运行工作流' }}
      </button>
    </form>
    <div v-if="runId" class="run-monitor__controls" aria-live="polite">
      <span v-if="status">运行状态 · {{ statusLabels[status] }}</span>
      <span>连接 · {{ connectionLabels[connection] }}</span>
      <span v-if="seq">事件序号 {{ seq }}</span>
      <RouterLink :to="{ name: 'run-debug', query: { workspaceId, runId } }"
        >打开运行调试</RouterLink
      >
      <button
        v-if="connection === 'offline'"
        type="button"
        class="editor-button editor-button--secondary"
        @click="retry++"
      >
        重新连接
      </button>
    </div>
    <p
      v-if="
        detail &&
        (dirty || detail.workflowVersionId !== null || detail.snapshotRevision !== draftRevision)
      "
    >
      运行快照与当前草稿不同，画布仅显示草稿内容。
    </p>
  </section>
</template>

<style scoped lang="scss">
.run-monitor {
  display: grid;
  min-width: 0;
  gap: 6px;
  margin-top: 6px;
}
.run-monitor__controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.run-monitor select {
  max-width: 100%;
  padding: 5px;
  border: 1px solid var(--af-color-border);
  border-radius: 4px;
  background: var(--af-color-surface);
  color: inherit;
}
.run-monitor p {
  margin: 0;
}
.run-monitor__create {
  display: grid;
  justify-items: start;
  gap: 8px;
  max-width: 720px;
  padding-top: 10px;
  border-top: 1px solid var(--af-color-border);
}
.run-monitor__input {
  width: min(100%, 680px);
  box-sizing: border-box;
  resize: vertical;
  padding: 8px;
  border: 1px solid var(--af-color-border);
  border-radius: 4px;
  background: var(--af-color-surface);
  color: inherit;
  font:
    13px/1.5 ui-monospace,
    SFMono-Regular,
    Consolas,
    monospace;
}
.run-monitor__hint {
  color: var(--af-color-text-muted);
  font-size: 12px;
}
.run-monitor__error {
  color: var(--af-color-danger, #b42318);
}
</style>
