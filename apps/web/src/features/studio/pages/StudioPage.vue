<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ApplicationRecord, WorkflowRecord } from '@/api/content';
import {
  archiveWorkflow,
  copyWorkflow,
  createApplication,
  createWorkflow,
  deleteWorkflow,
  listApplications,
  listWorkflows,
  restoreWorkflow,
  saveWorkflowDraft,
} from '@/api/content';
import { listDatasets } from '@/api/datasets';
import { listModelProfiles } from '@/api/model-profiles';
import { apiRequest } from '@/api/http';
import type { RunSummary } from '@/features/workflow-runs/run-stream';
import {
  AGENT_NODE_TYPE,
  createDefaultNodeConfig,
  END_NODE_TYPE,
  KNOWLEDGE_RETRIEVAL_NODE_TYPE,
  LLM_NODE_TYPE,
  START_NODE_TYPE,
} from '@agentflow/node-contracts';
import type { JsonValue } from '@agentflow/shared-types';
import type { WorkflowDefinition, WorkflowDraftLayout } from '@agentflow/workflow-schema';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { studioListCache, useDelayedLoading } from '@/stores/workspace-list-cache';
import AppIcon from '@/components/ui/AppIcon.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import { useWorkspaceStore } from '@/stores/workspaces';
import { useConfirm } from '@/composables/useConfirm';

interface ResourceChip {
  icon: AppIconName;
  label: string;
  kind: 'model' | 'capability';
}

interface LatestRunInfo {
  status: RunSummary['status'];
  durationMs: number | null;
}

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const { confirm } = useConfirm();

const openMenuId = ref<string | null>(null);
const activeMenuTrigger = ref<HTMLElement | null>(null);
const activeMenuElement = ref<HTMLElement | null>(null);
const menuPosition = ref({ left: 12, top: 12, origin: 'top right' });
const copyingWorkflowId = ref<string | null>(null);
const actionToast = ref<{ id: number; message: string; tone: 'success' | 'error' | 'info' } | null>(
  null,
);
let toastTimer: number | undefined;
let toastId = 0;

function showToast(message: string, tone: 'success' | 'error' | 'info' = 'success') {
  actionToast.value = { id: ++toastId, message, tone };
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => {
      actionToast.value = null;
    },
    tone === 'error' ? 3500 : 2500,
  );
}

const items = shallowRef<WorkflowRecord[]>([]);
const activeMenuItem = computed(
  () => items.value.find((item) => item.id === openMenuId.value) ?? null,
);
const applications = ref<ApplicationRecord[]>([]);
const datasetNames = ref<Record<string, string>>({});
const modelNames = ref<Record<string, string>>({});
const latestRuns = ref<Record<string, LatestRunInfo>>({});

const total = ref(0);
const page = ref(1);
const search = ref('');
const typeFilter = ref<'all' | 'agent' | 'workflow'>('all');
const status = ref<'active' | 'draft' | 'published' | 'archived'>('active');
const loading = ref(false);
const hasLoaded = ref(false);
const unfilteredTotal = ref(0);
const delayedLoader = useDelayedLoading(150);
const error = ref('');

const dialogOpen = ref(false);
const submitting = ref(false);
const name = ref('');
const description = ref('');
const selectedApplication = ref('');
const starterTemplate = ref<'blank' | 'agent' | 'rag' | 'web-digest'>('blank');
const formError = ref('');

const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? ''),
);
let requestId = 0;

const typeOptions: readonly TactileSelectOption[] = [
  { value: 'all', label: '全部类型' },
  { value: 'agent', label: '对话型 Agent' },
  { value: 'workflow', label: '自动化工作流' },
];

const statusOptions: readonly TactileSelectOption[] = [
  { value: 'active', label: '全部状态' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '草稿' },
  { value: 'archived', label: '已归档' },
];

const templateOptions: readonly TactileSelectOption[] = [
  { value: 'blank', label: '从空白画布开始' },
  { value: 'agent', label: '单轮问答 Agent 模板' },
  { value: 'rag', label: '知识库检索 + LLM 模板' },
  { value: 'web-digest', label: '网页抓取 + 摘要模板' },
];

const LANDING_TEMPLATE_PRESETS: Record<
  string,
  { name: string; description: string; preset: 'agent' | 'rag' | 'web-digest' }
> = {
  'product-qa': {
    name: '产品问答流',
    description: '结合知识库语义召回与模型回答，输出带依据的产品说明',
    preset: 'rag',
  },
  'web-digest': {
    name: '网页摘要助手',
    description: '通过受控 HTTP 请求抓取公开页面并提炼结构化要点',
    preset: 'web-digest',
  },
  'internal-api': {
    name: '内部接口查询',
    description: '为业务查询接入受控工具调用与审批确认',
    preset: 'agent',
  },
};

const applicationOptions = computed<TactileSelectOption[]>(() =>
  applications.value.map((app) => ({ value: app.id, label: app.name })),
);

function isAgentWorkflow(item: WorkflowRecord): boolean {
  const nodes = item.draftDefinition?.nodes ?? [];
  return nodes.some((node) => node.type === AGENT_NODE_TYPE);
}

function extractMountedResources(item: WorkflowRecord): ResourceChip[] {
  const nodes = item.draftDefinition?.nodes ?? [];
  const models: ResourceChip[] = [];
  const capabilities: ResourceChip[] = [];
  const seen = new Set<string>();

  const pushUnique = (chip: ResourceChip) => {
    const key = `${chip.kind}:${chip.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (chip.kind === 'model') {
      models.push(chip);
    } else {
      capabilities.push(chip);
    }
  };

  for (const node of nodes) {
    const cfg =
      node.config && typeof node.config === 'object' && !Array.isArray(node.config)
        ? (node.config as Record<string, unknown>)
        : {};

    if (node.type === LLM_NODE_TYPE || node.type === AGENT_NODE_TYPE) {
      const profileKey = typeof cfg.modelProfileId === 'string' ? cfg.modelProfileId.trim() : '';
      const label =
        (profileKey && modelNames.value[profileKey]) ||
        (profileKey && profileKey !== 'default' ? profileKey : '默认模型');
      pushUnique({ icon: 'cube', label, kind: 'model' });
    }

    if (node.type === KNOWLEDGE_RETRIEVAL_NODE_TYPE) {
      const kbId = typeof cfg.knowledgeBaseId === 'string' ? cfg.knowledgeBaseId.trim() : '';
      const label = (kbId && datasetNames.value[kbId]) || '知识库检索';
      pushUnique({ icon: 'knowledge', label, kind: 'capability' });
    }

    if (node.type === AGENT_NODE_TYPE && Array.isArray(cfg.tools)) {
      for (const tool of cfg.tools) {
        if (typeof tool === 'string' && tool.trim()) {
          pushUnique({ icon: 'tools', label: tool.trim(), kind: 'capability' });
        }
      }
    }

    if (node.type === 'core.http_request') {
      pushUnique({ icon: 'globe', label: 'HTTP 请求', kind: 'capability' });
    }
  }

  return [...models, ...capabilities];
}

const hasActiveFilters = computed(
  () => Boolean(search.value.trim()) || typeFilter.value !== 'all' || status.value !== 'active',
);

function clearFilters() {
  search.value = '';
  typeFilter.value = 'all';
  status.value = 'active';
}

const filteredItems = computed(() => {
  if (typeFilter.value === 'all') return items.value;
  return items.value.filter((item) =>
    typeFilter.value === 'agent' ? isAgentWorkflow(item) : !isAgentWorkflow(item),
  );
});

function formatLatency(ms: number | null): string {
  if (ms === null || Number.isNaN(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = Math.round(ms / 100) / 10;
  if (totalSec >= 60) {
    const mins = Math.floor(totalSec / 60);
    const secs = Math.round(totalSec % 60);
    return secs > 0 ? `${mins}分${secs}秒` : `${mins}分`;
  }
  return `${totalSec.toFixed(1).replace(/\.0$/, '')}s`;
}

function runHealthText(workflowId: string): { label: string; state: string } {
  const info = latestRuns.value[workflowId];
  if (!info) return { label: '尚未试运行', state: 'idle' };
  const statusMap: Record<string, string> = {
    succeeded: '成功',
    failed: '失败',
    canceled: '已取消',
    running: '运行中',
    queued: '排队中',
    waiting_approval: '待审批',
  };
  const duration = formatLatency(info.durationMs);
  return {
    label: `上次运行: ${statusMap[info.status] ?? info.status}${duration ? ` · ${duration}` : ''}`,
    state: info.status,
  };
}

function statusText(value: WorkflowRecord['status']): string {
  if (value === 'published') return '已发布';
  if (value === 'archived') return '已归档';
  return '草稿';
}

async function load(preserveItems = false) {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestId;
  if (!workspaceId) {
    items.value = [];
    hasLoaded.value = false;
    loading.value = false;
    delayedLoader.stop();
    error.value = '请选择一个工作空间。';
    return;
  }

  const cached = studioListCache.get(workspaceId);
  const canUseCache = Boolean(cached && !hasActiveFilters.value);
  if (canUseCache && cached && !preserveItems) {
    items.value = cached.items as WorkflowRecord[];
    total.value = cached.total;
    unfilteredTotal.value = cached.total;
    hasLoaded.value = true;
    loading.value = false;
    delayedLoader.stop();
  } else if (!preserveItems && !hasLoaded.value) {
    loading.value = true;
    delayedLoader.start();
  }
  error.value = '';
  try {
    const [wfPage, appPage, datasetPage, modelPage, runPage] = await Promise.all([
      listWorkflows(workspaceId, {
        page: page.value,
        pageSize: 12,
        search: search.value,
        status: status.value,
        sortBy: 'updatedAt',
        order: 'desc',
      }),
      listApplications(workspaceId, {
        pageSize: 100,
        status: 'active',
        sortBy: 'name',
        order: 'asc',
      }).catch(() => ({ items: [] as ApplicationRecord[], page: 1, pageSize: 100, total: 0 })),
      listDatasets(workspaceId, 1).catch(() => null),
      listModelProfiles(workspaceId).catch(() => null),
      apiRequest<{ items: RunSummary[]; total: number }>(
        `/workspaces/${encodeURIComponent(workspaceId)}/runs?page=1&pageSize=40`,
      ).catch(() => null),
    ]);
    if (request !== requestId) return;

    items.value = wfPage.items;
    total.value = wfPage.total;
    hasLoaded.value = true;
    if (!hasActiveFilters.value) {
      unfilteredTotal.value = wfPage.total;
      studioListCache.set(workspaceId, wfPage.items, wfPage.total);
    }
    applications.value = appPage.items;
    if (!selectedApplication.value && appPage.items.length) {
      selectedApplication.value = appPage.items[0]!.id;
    }

    const kbMap: Record<string, string> = {};
    for (const ds of datasetPage?.items ?? []) {
      kbMap[ds.id] = ds.name;
    }
    datasetNames.value = kbMap;

    const profileMap: Record<string, string> = {};
    for (const mp of modelPage?.items ?? []) {
      profileMap[mp.profileKey] = mp.model || mp.name;
      profileMap[mp.id] = mp.model || mp.name;
      if (mp.isDefault && !profileMap.default) {
        profileMap.default = mp.model || mp.name;
      }
    }
    modelNames.value = profileMap;

    const runMap: Record<string, LatestRunInfo> = {};
    for (const run of runPage?.items ?? []) {
      if (!runMap[run.workflowId]) {
        const ms =
          run.startedAt && run.finishedAt
            ? Math.max(0, new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime())
            : null;
        runMap[run.workflowId] = { status: run.status, durationMs: ms };
      }
    }
    latestRuns.value = runMap;
  } catch {
    if (request === requestId) {
      if (preserveItems) showToast('列表刷新失败，请稍后重试。', 'error');
      else error.value = '工作室列表加载失败，请重试。';
    }
  } finally {
    if (request === requestId) {
      loading.value = false;
      delayedLoader.stop();
    }
  }
}

watch(
  () => [workspace.currentWorkspaceId, search.value, status.value, page.value] as const,
  (next, previous, onCleanup) => {
    requestId += 1;
    if (previous && next[0] !== previous[0]) {
      const nextCached = next[0] ? studioListCache.get(next[0]) : undefined;
      if (nextCached && !hasActiveFilters.value) {
        items.value = nextCached.items as WorkflowRecord[];
        total.value = nextCached.total;
        unfilteredTotal.value = nextCached.total;
        hasLoaded.value = true;
      } else {
        items.value = [];
        total.value = 0;
        unfilteredTotal.value = 0;
        hasLoaded.value = false;
      }
    }
    const debounceSearch = previous === undefined || next[1] !== previous[1];
    const timer = window.setTimeout(() => void load(), debounceSearch && search.value ? 220 : 0);
    onCleanup(() => window.clearTimeout(timer));
  },
  { immediate: true },
);

function openCreate(
  preset: 'blank' | 'agent' | 'rag' | 'web-digest' = 'blank',
  prefill?: { name?: string; description?: string },
) {
  name.value = prefill?.name ?? '';
  description.value = prefill?.description ?? '';
  starterTemplate.value = preset;
  formError.value = '';
  dialogOpen.value = true;
}

watch(
  [() => route.query.template, () => workspace.currentWorkspaceId, canWrite],
  ([rawTemplate, workspaceId, writable]) => {
    if (typeof rawTemplate !== 'string' || !rawTemplate.trim() || !workspaceId) return;
    const key = rawTemplate.trim();
    const mapped = LANDING_TEMPLATE_PRESETS[key];
    const nextQuery = { ...route.query };
    delete nextQuery.template;
    void router.replace({ query: nextQuery });
    if (!mapped) return;
    if (!writable) {
      showToast('当前空间角色为只读，无法创建工作流', 'info');
      return;
    }
    openCreate(mapped.preset, { name: mapped.name, description: mapped.description });
  },
  { immediate: true },
);

function closeCreate() {
  dialogOpen.value = false;
  formError.value = '';
}

function buildStarterDraft(
  workflowId: string,
  template: 'agent' | 'rag' | 'web-digest',
): { definition: WorkflowDefinition; layout: WorkflowDraftLayout } {
  const startConfig = {
    ...(createDefaultNodeConfig(START_NODE_TYPE) as Record<string, JsonValue>),
    name: 'Start',
    summary: '接收用户输入',
  };
  if (template === 'agent') {
    const agentConfig = {
      ...(createDefaultNodeConfig(AGENT_NODE_TYPE) as Record<string, JsonValue>),
      name: '问答 Agent',
      summary: '推理与受控工具调用',
      prompt: '{{start.output.question}}',
    };
    const endConfig = {
      ...(createDefaultNodeConfig(END_NODE_TYPE) as Record<string, JsonValue>),
      name: 'End',
      summary: '输出回答',
      resultTemplate: '{{agent.output.text}}',
    };
    return {
      definition: {
        schemaVersion: '1.0',
        workflowId,
        inputs: {
          type: 'object',
          properties: { question: { type: 'string' } },
          required: ['question'],
          additionalProperties: false,
        },
        outputs: { type: 'object', properties: {}, additionalProperties: true },
        nodes: [
          { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: startConfig },
          { id: 'agent', type: AGENT_NODE_TYPE, definitionVersion: 1, config: agentConfig },
          { id: 'end', type: END_NODE_TYPE, definitionVersion: 1, config: endConfig },
        ],
        edges: [
          {
            id: 'edge-start-agent',
            source: 'start',
            sourcePort: 'output',
            target: 'agent',
            targetPort: 'input',
          },
          {
            id: 'edge-agent-end',
            source: 'agent',
            sourcePort: 'output',
            target: 'end',
            targetPort: 'input',
          },
        ],
        settings: { timeoutMs: 30_000, maxSteps: 100 },
      },
      layout: {
        layoutVersion: 1,
        positions: {
          start: { x: 140, y: 200 },
          agent: { x: 460, y: 200 },
          end: { x: 780, y: 200 },
        },
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    };
  }

  if (template === 'web-digest') {
    const httpConfig = {
      ...(createDefaultNodeConfig('core.http_request') as Record<string, JsonValue>),
      name: 'HTTP 抓取',
      summary: '获取公开网页正文内容',
      method: 'GET',
      url: '{{start.output.url}}',
    };
    const llmConfig = {
      ...(createDefaultNodeConfig(LLM_NODE_TYPE) as Record<string, JsonValue>),
      name: '摘要提炼',
      summary: '提取结构化核心要点',
      prompt: '请将以下网页内容提炼为 3 条核心结论：\n\n{{http.output.body}}',
    };
    const endConfig = {
      ...(createDefaultNodeConfig(END_NODE_TYPE) as Record<string, JsonValue>),
      name: 'End',
      summary: '输出摘要结论',
      resultTemplate: '{{llm.output.text}}',
    };
    return {
      definition: {
        schemaVersion: '1.0',
        workflowId,
        inputs: {
          type: 'object',
          properties: { url: { type: 'string' } },
          required: ['url'],
          additionalProperties: false,
        },
        outputs: { type: 'object', properties: {}, additionalProperties: true },
        nodes: [
          { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: startConfig },
          { id: 'http', type: 'core.http_request', definitionVersion: 1, config: httpConfig },
          { id: 'llm', type: LLM_NODE_TYPE, definitionVersion: 1, config: llmConfig },
          { id: 'end', type: END_NODE_TYPE, definitionVersion: 1, config: endConfig },
        ],
        edges: [
          {
            id: 'edge-start-http',
            source: 'start',
            sourcePort: 'output',
            target: 'http',
            targetPort: 'input',
          },
          {
            id: 'edge-http-llm',
            source: 'http',
            sourcePort: 'output',
            target: 'llm',
            targetPort: 'input',
          },
          {
            id: 'edge-llm-end',
            source: 'llm',
            sourcePort: 'output',
            target: 'end',
            targetPort: 'input',
          },
        ],
        settings: { timeoutMs: 30_000, maxSteps: 100 },
      },
      layout: {
        layoutVersion: 1,
        positions: {
          start: { x: 80, y: 200 },
          http: { x: 380, y: 200 },
          llm: { x: 680, y: 200 },
          end: { x: 980, y: 200 },
        },
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    };
  }

  const knowledgeConfig = {
    ...(createDefaultNodeConfig(KNOWLEDGE_RETRIEVAL_NODE_TYPE) as Record<string, JsonValue>),
    name: '知识检索',
    summary: '向量召回知识切片',
    query: '{{start.output.question}}',
  };
  const llmConfig = {
    ...(createDefaultNodeConfig(LLM_NODE_TYPE) as Record<string, JsonValue>),
    name: 'RAG 回答生成',
    summary: '基于检索证据生成回答',
    prompt: '问题：{{start.output.question}}\n\n{{knowledge.output.context}}',
  };
  const endConfig = {
    ...(createDefaultNodeConfig(END_NODE_TYPE) as Record<string, JsonValue>),
    name: 'End',
    summary: '输出回答',
    resultTemplate: '{{llm.output.text}}',
  };
  return {
    definition: {
      schemaVersion: '1.0',
      workflowId,
      inputs: {
        type: 'object',
        properties: { question: { type: 'string' } },
        required: ['question'],
        additionalProperties: false,
      },
      outputs: { type: 'object', properties: {}, additionalProperties: true },
      nodes: [
        { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: startConfig },
        {
          id: 'knowledge',
          type: KNOWLEDGE_RETRIEVAL_NODE_TYPE,
          definitionVersion: 1,
          config: knowledgeConfig,
        },
        { id: 'llm', type: LLM_NODE_TYPE, definitionVersion: 1, config: llmConfig },
        { id: 'end', type: END_NODE_TYPE, definitionVersion: 1, config: endConfig },
      ],
      edges: [
        {
          id: 'edge-start-knowledge',
          source: 'start',
          sourcePort: 'output',
          target: 'knowledge',
          targetPort: 'input',
        },
        {
          id: 'edge-knowledge-llm',
          source: 'knowledge',
          sourcePort: 'output',
          target: 'llm',
          targetPort: 'input',
        },
        {
          id: 'edge-llm-end',
          source: 'llm',
          sourcePort: 'output',
          target: 'end',
          targetPort: 'input',
        },
      ],
      settings: { timeoutMs: 30_000, maxSteps: 100 },
    },
    layout: {
      layoutVersion: 1,
      positions: {
        start: { x: 80, y: 200 },
        knowledge: { x: 380, y: 200 },
        llm: { x: 680, y: 200 },
        end: { x: 980, y: 200 },
      },
      viewport: { x: 0, y: 0, zoom: 1 },
    },
  };
}

async function submitCreate() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || submitting.value) return;
  if (!name.value.trim()) {
    formError.value = '请输入工作流名称';
    return;
  }
  submitting.value = true;
  formError.value = '';
  try {
    let appId = selectedApplication.value;
    if (!appId) {
      const defaultApp = await createApplication(workspaceId, { name: '默认工作室' });
      appId = defaultApp.id;
      applications.value = [defaultApp, ...applications.value];
      selectedApplication.value = appId;
    }
    const created = await createWorkflow(workspaceId, appId, {
      name: name.value.trim(),
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
    });
    if (starterTemplate.value !== 'blank') {
      const starter = buildStarterDraft(created.id, starterTemplate.value);
      await saveWorkflowDraft(workspaceId, created.id, {
        expectedRevision: created.draftRevision,
        definition: starter.definition,
        layout: starter.layout,
      });
    }
    dialogOpen.value = false;
    await router.push({ name: 'workflow-editor', params: { workflowId: created.id } });
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '创建工作流失败。';
  } finally {
    submitting.value = false;
  }
}

function openEditor(workflowId: string) {
  void router.push({ name: 'workflow-editor', params: { workflowId } });
}

async function positionCardMenu() {
  await nextTick();
  const trigger = activeMenuTrigger.value;
  if (!trigger || !openMenuId.value) return;
  const rect = trigger.getBoundingClientRect();
  const menuRect = activeMenuElement.value?.getBoundingClientRect();
  const menuWidth = menuRect?.width || 156;
  const menuHeight = menuRect?.height || 164;
  const margin = 12;
  const left = Math.max(
    margin,
    Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - margin),
  );
  const flipUp = window.innerHeight - rect.bottom < menuHeight + margin;
  const top = flipUp ? Math.max(margin, rect.top - menuHeight - 6) : rect.bottom + 6;
  menuPosition.value = { left, top, origin: flipUp ? 'bottom right' : 'top right' };
}

function toggleCardMenu(workflowId: string, event: MouseEvent) {
  if (openMenuId.value === workflowId) {
    closeCardMenu();
    return;
  }
  openMenuId.value = workflowId;
  activeMenuTrigger.value = event.currentTarget as HTMLElement;
  void positionCardMenu();
}

function closeCardMenu() {
  openMenuId.value = null;
  activeMenuTrigger.value = null;
  activeMenuElement.value = null;
}

function onGlobalPointerDown(event: PointerEvent) {
  if (!openMenuId.value) return;
  const target = event.target;
  if (
    target instanceof Node &&
    !activeMenuElement.value?.contains(target) &&
    !activeMenuTrigger.value?.contains(target)
  ) {
    closeCardMenu();
  }
}

function onGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && openMenuId.value) closeCardMenu();
}

function onViewportChange() {
  if (openMenuId.value) void positionCardMenu();
}

onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown);
  window.addEventListener('scroll', closeCardMenu, true);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('keydown', onGlobalKeydown);
});

onUnmounted(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown);
  window.removeEventListener('scroll', closeCardMenu, true);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('keydown', onGlobalKeydown);
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
});

async function handleCopyWorkflow(item: WorkflowRecord) {
  const workspaceId = workspace.currentWorkspaceId;
  closeCardMenu();
  if (!workspaceId || !canWrite.value || copyingWorkflowId.value) return;
  copyingWorkflowId.value = item.id;
  try {
    const copy = await copyWorkflow(workspaceId, item.id, `${item.name} 副本`);
    showToast(`已创建「${copy.name}」的副本`);
    const matchesStatus = status.value === 'active' || status.value === 'draft';
    const matchesType =
      typeFilter.value === 'all' ||
      (typeFilter.value === 'agent' ? isAgentWorkflow(copy) : !isAgentWorkflow(copy));
    const searchTerm = search.value.trim().toLocaleLowerCase();
    const matchesSearch =
      !searchTerm ||
      `${copy.name} ${copy.description ?? ''}`.toLocaleLowerCase().includes(searchTerm);
    if (page.value === 1 && matchesStatus && matchesType && matchesSearch) {
      items.value = [copy, ...items.value.filter((entry) => entry.id !== copy.id)].slice(0, 12);
      total.value += 1;
    }
    void load(true);
  } catch {
    showToast('复制工作流失败，请稍后重试。', 'error');
  } finally {
    copyingWorkflowId.value = null;
  }
}

async function handleArchiveWorkflow(item: WorkflowRecord) {
  const workspaceId = workspace.currentWorkspaceId;
  closeCardMenu();
  if (!workspaceId || !canWrite.value) return;
  try {
    const updated = await archiveWorkflow(workspaceId, item.id);
    if (status.value === 'archived') {
      items.value = items.value.map((entry) => (entry.id === item.id ? updated : entry));
    } else {
      items.value = items.value.filter((entry) => entry.id !== item.id);
      total.value = Math.max(0, total.value - 1);
    }
    showToast(`已归档「${item.name}」`, 'info');
    if (items.value.length === 0 && page.value > 1) page.value -= 1;
  } catch {
    showToast('归档失败，请稍后重试。', 'error');
  }
}

async function handleRestoreWorkflow(item: WorkflowRecord) {
  const workspaceId = workspace.currentWorkspaceId;
  closeCardMenu();
  if (!workspaceId || !canWrite.value) return;
  try {
    const updated = await restoreWorkflow(workspaceId, item.id);
    if (status.value === 'archived') {
      items.value = items.value.filter((entry) => entry.id !== item.id);
      total.value = Math.max(0, total.value - 1);
    } else {
      items.value = items.value.map((entry) => (entry.id === item.id ? updated : entry));
    }
    showToast(`已恢复「${item.name}」`);
    if (items.value.length === 0 && page.value > 1) page.value -= 1;
  } catch {
    showToast('恢复失败，请稍后重试。', 'error');
  }
}

async function handleDeleteWorkflow(item: WorkflowRecord) {
  const workspaceId = workspace.currentWorkspaceId;
  closeCardMenu();
  if (!workspaceId || !canWrite.value) return;
  await confirm({
    title: '删除工作流',
    message: '删除后无法恢复，确定要删除该工作流吗？',
    confirmText: '删除',
    cancelText: '取消',
    type: 'danger',
    onConfirm: async () => {
      try {
        await deleteWorkflow(workspaceId, item.id);
        items.value = items.value.filter((entry) => entry.id !== item.id);
        total.value = Math.max(0, total.value - 1);
        if (!hasActiveFilters.value) {
          unfilteredTotal.value = Math.max(0, unfilteredTotal.value - 1);
          studioListCache.set(workspaceId, items.value, total.value);
        }
        showToast('工作流已删除。');
        if (items.value.length === 0 && page.value > 1) page.value -= 1;
        return true;
      } catch {
        showToast('删除失败，请稍后重试。', 'error');
        return false;
      }
    },
  });
}

function handleOpenVersions(item: WorkflowRecord) {
  closeCardMenu();
  void router.push({ name: 'workflow-versions', params: { workflowId: item.id } });
}

function handleOpenDetail(item: WorkflowRecord) {
  closeCardMenu();
  void router.push({ name: 'workflow-detail', params: { workflowId: item.id } });
}
</script>

<template>
  <div class="content-page studio-home-page">
    <!-- 单行无外框紧凑工具栏（仅在确认有数据或处于筛选态时渲染，消除闪跳） -->
    <section
      v-if="hasLoaded && !error && (unfilteredTotal > 0 || hasActiveFilters)"
      class="floating-filter-bar"
      aria-label="工作室筛选"
    >
      <div class="floating-filter-bar__controls">
        <div class="search-capsule">
          <AppIcon name="search" :size="16" class="search-capsule__icon" />
          <input
            v-model="search"
            class="search-capsule__input"
            type="search"
            placeholder="搜索工作流或 Agent..."
            aria-label="搜索工作流"
          />
          <button
            v-if="search"
            type="button"
            class="search-capsule__clear"
            aria-label="清空搜索"
            @click="search = ''"
          >
            <AppIcon name="x" :size="12" />
          </button>
          <span class="search-capsule__count mono">{{ filteredItems.length }}</span>
        </div>

        <div class="filter-select-wrap">
          <TactileSelect
            :model-value="typeFilter"
            :options="typeOptions"
            variant="surface"
            aria-label="按类型筛选"
            @update:model-value="typeFilter = $event as 'all' | 'agent' | 'workflow'"
          />
        </div>

        <div class="filter-select-wrap">
          <TactileSelect
            :model-value="status"
            :options="statusOptions"
            variant="surface"
            aria-label="按状态筛选"
            @update:model-value="status = $event as 'active' | 'draft' | 'published' | 'archived'"
          />
        </div>
      </div>

      <button
        v-if="canWrite"
        class="button button--primary toolbar-primary-btn"
        type="button"
        @click="openCreate()"
      >
        <AppIcon name="plus" :size="15" />
        <span>新建工作流</span>
      </button>
    </section>

    <div v-if="!hasLoaded && !error" class="studio-boot-gate">
      <LoadingState v-if="delayedLoader.visible.value" message="正在加载工作室…" />
    </div>
    <ErrorState v-else-if="error && !hasLoaded" :description="error" @retry="load" />
    <div v-else-if="filteredItems.length === 0" class="studio-empty-wrap">
      <!-- 筛选 / 搜索无结果态（无框平铺在点阵画布上） -->
      <section v-if="hasActiveFilters" class="filter-empty-card">
        <span class="filter-empty-card__badge" aria-hidden="true">
          <AppIcon name="search" :size="20" />
        </span>
        <p class="filter-empty-card__title">没有找到匹配的工作流</p>
        <p class="filter-empty-card__hint">试试更换关键词，或重置筛选条件</p>
        <button type="button" class="filter-empty-card__btn" @click="clearFilters">清空筛选</button>
      </section>

      <!-- 真 0 条数据：宽幅 3 列 Bento 模板引导区（直接落在暖白点阵底上） -->
      <section v-else class="studio-bento-empty">
        <h2 class="studio-bento-empty__title">从这里编排你的第一个工作流</h2>
        <p class="studio-bento-empty__desc">选一个起点即可开始编排，随时都能新增或修改</p>

        <div class="studio-bento-empty__grid">
          <button
            type="button"
            class="studio-tpl-card"
            :disabled="!canWrite"
            @click="openCreate('blank')"
          >
            <div class="studio-tpl-card__top">
              <span class="studio-tpl-card__badge is-blank" aria-hidden="true">
                <AppIcon name="canvas" :size="20" />
              </span>
            </div>
            <strong class="studio-tpl-card__title">空白画布</strong>
            <span class="studio-tpl-card__desc">从零拖入节点与连线</span>
            <div class="studio-tpl-chain is-blank">+ 自由添加节点</div>
          </button>

          <button
            type="button"
            class="studio-tpl-card is-recommended"
            :disabled="!canWrite"
            @click="openCreate('agent')"
          >
            <div class="studio-tpl-card__top">
              <span class="studio-tpl-card__badge is-agent" aria-hidden="true">
                <AppIcon name="agent" :size="20" />
              </span>
              <span class="studio-tpl-card__pill">推荐</span>
            </div>
            <strong class="studio-tpl-card__title">单轮问答 Agent</strong>
            <span class="studio-tpl-card__desc">接入模型与工具直接对话</span>
            <div class="studio-tpl-chain">
              <span class="tpl-dot is-emerald" />Start
              <span class="tpl-sep">›</span>
              <span class="tpl-dot is-violet" />Agent
              <span class="tpl-sep">›</span>
              <span class="tpl-dot is-rose" />End
            </div>
          </button>

          <button
            type="button"
            class="studio-tpl-card"
            :disabled="!canWrite"
            @click="openCreate('rag')"
          >
            <div class="studio-tpl-card__top">
              <span class="studio-tpl-card__badge is-rag" aria-hidden="true">
                <AppIcon name="knowledge" :size="20" />
              </span>
            </div>
            <strong class="studio-tpl-card__title">知识库问答</strong>
            <span class="studio-tpl-card__desc">检索文档后由模型回答</span>
            <div class="studio-tpl-chain">
              <span class="tpl-dot is-emerald" />Start
              <span class="tpl-sep">›</span>
              <span class="tpl-dot is-teal" />检索
              <span class="tpl-sep">›</span>
              <span class="tpl-dot is-violet" />LLM
              <span class="tpl-sep">›</span>
              <span class="tpl-dot is-rose" />End
            </div>
          </button>
        </div>
      </section>
    </div>

    <!-- 3 列高价值能力画像 Bento 网格 -->
    <div v-else class="studio-grid">
      <div
        v-for="item in filteredItems"
        :key="item.id"
        class="studio-card-shell torn-card-wrap torn-card-wrap--interactive"
      >
        <article
          class="studio-card torn-card"
          :class="[
            isAgentWorkflow(item) ? 'studio-card--agent' : 'studio-card--flow',
            {
              'studio-card--muted':
                item.status === 'draft' && runHealthText(item.id).state === 'idle',
            },
          ]"
          @click="openEditor(item.id)"
        >
          <!-- 顶部：类型角标 + 状态印章胶囊 -->
          <div class="studio-card__top">
            <span
              class="studio-type-badge"
              :class="
                isAgentWorkflow(item) ? 'studio-type-badge--agent' : 'studio-type-badge--flow'
              "
            >
              <AppIcon :name="isAgentWorkflow(item) ? 'agent' : 'canvas'" :size="13" />
              <span>{{ isAgentWorkflow(item) ? '对话型 Agent' : '自动化工作流' }}</span>
            </span>
            <span class="studio-status-pill" :class="`is-${item.status}`">
              <i class="studio-status-pill__dot" aria-hidden="true" />
              {{ statusText(item.status) }}
            </span>
          </div>

          <!-- 中部：名称 + 简短描述 + 规整降噪标签 -->
          <div class="studio-card__body">
            <strong class="studio-card__title">{{ item.name }}</strong>
            <p class="studio-card__desc" :class="{ 'is-empty': !item.description }">
              {{ item.description || '暂无简介' }}
            </p>

            <div class="studio-resources">
              <template v-if="extractMountedResources(item).length">
                <span
                  v-for="chip in extractMountedResources(item).slice(0, 3)"
                  :key="`${chip.kind}-${chip.label}`"
                  class="resource-chip"
                  :class="`resource-chip--${chip.kind}`"
                >
                  <svg
                    v-if="chip.kind === 'model'"
                    width="12"
                    height="12"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.65"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M10 3.5L16.5 7L10 10.5L3.5 7L10 3.5Z" />
                    <path d="M3.5 10.8L10 14.3L16.5 10.8" />
                    <path d="M3.5 14.2L10 17.7L16.5 14.2" />
                  </svg>
                  <AppIcon v-else :name="chip.icon" :size="11" />
                  <span>{{ chip.label }}</span>
                </span>
                <span
                  v-if="extractMountedResources(item).length > 3"
                  class="resource-chip resource-chip--more"
                  :title="
                    extractMountedResources(item)
                      .map((c) => c.label)
                      .join(' · ')
                  "
                >
                  +{{ extractMountedResources(item).length - 3 }}
                </span>
              </template>
              <span v-else class="resource-chip resource-chip--empty">未挂载模型或工具</span>
            </div>
          </div>

          <!-- 底部：最近运行健康度 + 轻量进入画布 + 更多菜单 -->
          <div class="studio-card__footer" @click.stop>
            <div class="studio-run-health" :data-state="runHealthText(item.id).state">
              <span class="studio-run-health__dot" aria-hidden="true" />
              <span class="mono">{{ runHealthText(item.id).label }}</span>
            </div>
            <div class="studio-card__actions">
              <button type="button" class="studio-enter-btn" @click.stop="openEditor(item.id)">
                <span>进入画布</span>
              </button>
              <div v-if="canWrite" class="studio-more-wrap">
                <button
                  type="button"
                  class="studio-more-btn"
                  title="更多操作"
                  aria-label="更多操作"
                  :aria-expanded="openMenuId === item.id"
                  :class="{ 'studio-more-btn--active': openMenuId === item.id }"
                  @click.stop="toggleCardMenu(item.id, $event)"
                >
                  <AppIcon name="more-horizontal" :size="16" />
                </button>
              </div>
            </div>
          </div>
        </article>
      </div>
    </div>

    <nav v-if="total > 12" class="pagination" aria-label="工作室分页">
      <button
        class="button button--secondary"
        type="button"
        :disabled="page <= 1"
        @click="page -= 1"
      >
        上一页
      </button>
      <span class="mono">第 {{ page }} 页</span>
      <button
        class="button button--secondary"
        type="button"
        :disabled="page * 12 >= total"
        @click="page += 1"
      >
        下一页
      </button>
    </nav>

    <Teleport to="body">
      <Transition name="studio-menu">
        <div
          v-if="activeMenuItem"
          ref="activeMenuElement"
          class="studio-more-menu-wrap torn-wrapper"
          :style="{
            left: `${menuPosition.left}px`,
            top: `${menuPosition.top}px`,
            transformOrigin: menuPosition.origin,
          }"
          @click.stop
        >
          <div class="studio-more-menu torn-node-surface" role="menu">
            <button
              type="button"
              class="studio-more-item"
              role="menuitem"
              @click.stop="handleOpenVersions(activeMenuItem)"
            >
              <AppIcon name="history" :size="15" class="studio-more-item__icon" />
              <span>版本历史</span>
            </button>
            <button
              type="button"
              class="studio-more-item"
              role="menuitem"
              @click.stop="handleOpenDetail(activeMenuItem)"
            >
              <AppIcon name="settings" :size="15" class="studio-more-item__icon" />
              <span>基础信息</span>
            </button>
            <button
              type="button"
              class="studio-more-item"
              role="menuitem"
              :disabled="copyingWorkflowId !== null || activeMenuItem.status === 'archived'"
              :title="
                activeMenuItem.status === 'archived' ? '已归档工作流不能复制，请先恢复' : undefined
              "
              @click.stop="handleCopyWorkflow(activeMenuItem)"
            >
              <AppIcon name="copy" :size="15" class="studio-more-item__icon" />
              <span>{{ copyingWorkflowId === activeMenuItem.id ? '复制中…' : '复制' }}</span>
            </button>
            <div class="studio-more-divider" role="separator" />
            <button
              v-if="activeMenuItem.status === 'archived'"
              type="button"
              class="studio-more-item studio-more-item--restore"
              role="menuitem"
              @click.stop="handleRestoreWorkflow(activeMenuItem)"
            >
              <AppIcon name="archive-restore" :size="15" class="studio-more-item__icon" />
              <span>恢复</span>
            </button>
            <button
              v-else
              type="button"
              class="studio-more-item studio-more-item--archive"
              role="menuitem"
              @click.stop="handleArchiveWorkflow(activeMenuItem)"
            >
              <AppIcon name="archive" :size="15" class="studio-more-item__icon" />
              <span>归档</span>
            </button>
            <button
              type="button"
              class="studio-more-item studio-more-item--delete"
              role="menuitem"
              @click.stop="handleDeleteWorkflow(activeMenuItem)"
            >
              <AppIcon name="trash-2" :size="15" class="studio-more-item__icon" />
              <span>删除</span>
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- 新建工作流弹簧模态框 -->
    <dialog v-if="dialogOpen" open class="content-dialog" aria-labelledby="studio-create-title">
      <form
        class="content-dialog__panel studio-create-panel"
        novalidate
        @submit.prevent="submitCreate"
      >
        <div class="studio-create-head">
          <div class="studio-create-head__left">
            <span class="studio-create-badge" aria-hidden="true">
              <AppIcon name="canvas" :size="17" />
            </span>
            <h2 id="studio-create-title">新建工作流</h2>
          </div>
          <button
            type="button"
            class="studio-create-close"
            aria-label="关闭弹窗"
            @click="closeCreate"
          >
            <AppIcon name="x" :size="16" />
          </button>
        </div>
        <label class="field-label">
          工作流名称
          <input
            v-model="name"
            class="text-input studio-text-input"
            :class="{ 'is-error': Boolean(formError) }"
            maxlength="160"
            placeholder="例如：客服智能问答 Agent"
            @input="formError = ''"
          />
          <p v-if="formError" class="inline-field-error" role="alert">
            <AppIcon name="alert" :size="14" />
            <span>{{ formError }}</span>
          </p>
        </label>
        <label class="field-label">
          <span>简短描述 <span class="studio-optional-tag">可选</span></span>
          <input
            v-model="description"
            class="text-input studio-text-input"
            maxlength="240"
            placeholder="一句话说明该工作流的用途"
          />
        </label>
        <div v-if="applications.length > 1" class="field-label">
          <span>归属分组</span>
          <TactileSelect
            v-model="selectedApplication"
            :options="applicationOptions"
            aria-label="选择归属分组"
          />
        </div>
        <div class="field-label">
          <span>起始模板</span>
          <TactileSelect
            :model-value="starterTemplate"
            :options="templateOptions"
            aria-label="选择起始模板"
            @update:model-value="
              starterTemplate = $event as 'blank' | 'agent' | 'rag' | 'web-digest'
            "
          />
        </div>
        <div class="dialog-actions studio-create-footer">
          <button class="studio-cancel-btn" type="button" @click="closeCreate">取消</button>
          <button class="studio-submit-btn" type="submit" :disabled="submitting">
            {{ submitting ? '创建中…' : '创建并进入画布' }}
          </button>
        </div>
      </form>
    </dialog>
    <Teleport to="body">
      <Transition name="studio-toast" mode="out-in">
        <div
          v-if="actionToast"
          :key="actionToast.id"
          class="studio-toast-container"
          role="status"
          aria-live="polite"
        >
          <div class="studio-toast" :class="`studio-toast--${actionToast.tone}`">
            <AppIcon
              :name="
                actionToast.tone === 'success'
                  ? 'check-circle'
                  : actionToast.tone === 'error'
                    ? 'alert'
                    : 'pulse'
              "
              :size="16"
            />
            <span>{{ actionToast.message }}</span>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.studio-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 1120px) {
  .studio-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .studio-grid {
    grid-template-columns: 1fr;
  }
}

.studio-empty-wrap {
  padding: 16px 0;
}

.studio-toast-container {
  position: fixed;
  bottom: 24px;
  left: 50%;
  z-index: 70;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  transform: translateX(-50%);
  pointer-events: none;
}

.studio-toast {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(520px, calc(100vw - 32px));
  padding: 10px 16px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.95);
  color: #27272a;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  box-shadow: 0 10px 30px -10px rgba(24, 24, 27, 0.14);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.studio-toast--success > :deep(svg) {
  color: #10b981;
}

.studio-toast--error > :deep(svg) {
  color: #f43f5e;
}

.studio-toast--info > :deep(svg) {
  color: #6366f1;
}

.studio-toast-enter-active,
.studio-toast-leave-active {
  transition:
    opacity 180ms ease-out,
    transform 180ms ease-out;
}

.studio-toast-enter-from,
.studio-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

/* 宽幅 3 列 Bento 模板引导区（直接落在暖白点阵底上） */
.studio-bento-empty {
  max-width: 920px;
  width: 100%;
  margin: 56px auto 0;
  padding: 0 8px;
  text-align: center;
}

.studio-bento-empty__title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: #18181b;
}

.studio-bento-empty__desc {
  margin: 8px 0 0;
  font-size: 13px;
  color: #71717a;
}

.studio-bento-empty__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
  margin-top: 32px;
}

@media (max-width: 820px) {
  .studio-bento-empty__grid {
    grid-template-columns: 1fr;
  }
}

.studio-tpl-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  padding: 24px;
  border-radius: 24px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  background: #ffffff;
  box-shadow: 0 6px 24px -12px rgba(24, 24, 27, 0.08);
  cursor: pointer;
  transition:
    transform 180ms ease,
    border-color 180ms ease,
    box-shadow 180ms ease;

  &.is-recommended {
    background: linear-gradient(180deg, rgba(245, 243, 255, 0.65) 0%, #ffffff 55%);
  }

  &:hover:not(:disabled) {
    transform: translateY(-2px);
    border-color: #c7d2fe;
    box-shadow: 0 14px 32px -12px rgba(79, 70, 229, 0.14);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.studio-tpl-card__top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.studio-tpl-card__badge {
  width: 42px;
  height: 42px;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;

  &.is-blank {
    background: #f4f4f5;
    color: #52525b;
  }

  &.is-agent {
    background: #f5f3ff;
    color: #7c3aed;
  }

  &.is-rag {
    background: #ecfeff;
    color: #0891b2;
  }
}

.studio-tpl-card__pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: #18181b;
  color: #ffffff;
  font-size: 11px;
  font-weight: 500;
}

.studio-tpl-card__title {
  margin-top: 18px;
  font-size: 15px;
  font-weight: 600;
  color: #18181b;
}

.studio-tpl-card__desc {
  margin-top: 6px;
  font-size: 12.5px;
  color: #71717a;
}

.studio-tpl-chain {
  width: 100%;
  margin-top: auto;
  padding-top: 16px;
  border-top: 1px solid #f4f4f5;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: #71717a;
  white-space: nowrap;

  &.is-blank {
    color: #a1a1aa;
  }
}

.tpl-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;

  &.is-emerald,
  &.is-violet,
  &.is-teal,
  &.is-rose {
    background: #a1a1aa;
  }
}

.tpl-sep {
  color: #d4d4d8;
}

.filter-empty-card {
  max-width: 380px;
  margin: 0 auto;
  padding: 72px 24px 56px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}

.filter-empty-card__badge {
  width: 48px;
  height: 48px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.05);
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}

.filter-empty-card__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: #18181b;
}

.filter-empty-card__hint {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: #71717a;
}

.filter-empty-card__btn {
  margin-top: 8px;
  height: 34px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid rgba(24, 24, 27, 0.12);
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #27272a;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: #ffffff;
    border-color: rgba(24, 24, 27, 0.24);
    color: #18181b;
  }
}

/* 新建工作流弹窗精修 */
.studio-create-panel {
  width: 100%;
  max-width: 440px;
  padding: 24px;
  gap: 14px;
  border: 1px solid rgba(228, 228, 231, 0.75);
  border-radius: 24px;
  background: #ffffff;
  box-shadow: 0 20px 50px -12px rgba(24, 24, 27, 0.16);
}

.studio-optional-tag {
  margin-left: 4px;
  font-size: 11px;
  font-weight: 400;
  color: #a1a1aa;
}

.studio-create-footer {
  margin-top: 10px;
  padding-top: 18px;
  border-top: 1px solid #f4f4f5;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.studio-create-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.studio-create-head__left {
  display: flex;
  align-items: center;
  gap: 10px;

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: #18181b;
  }
}

.studio-create-badge {
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: #eef2ff;
  color: #4f46e5;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.studio-create-close {
  width: 32px;
  height: 32px;
  margin-right: -8px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #a1a1aa;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;

  &:hover {
    background: #f4f4f5;
    color: #3f3f46;
  }
}

.studio-text-input {
  height: 40px;
  border-radius: 12px;
  background: rgba(250, 250, 250, 0.85);
  border: 1px solid rgba(228, 228, 231, 0.8);

  &.is-error {
    border-color: #fda4af;
    background: rgba(255, 241, 242, 0.25);

    &:focus {
      border-color: #fb7185;
      box-shadow: 0 0 0 3px #ffe4e6;
    }
  }
}

.inline-field-error {
  margin: 6px 0 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 400;
  color: #e11d48;
}

.studio-cancel-btn {
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 12px;
  background: rgba(244, 244, 245, 0.85);
  color: #52525b;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease;

  &:hover {
    background: rgba(228, 228, 231, 0.7);
  }
}

.studio-submit-btn {
  height: 36px;
  padding: 0 20px;
  border: 0;
  border-radius: 12px;
  background: #18181b;
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(37, 99, 235, 0.2);
  transition:
    background-color 140ms ease,
    transform 120ms ease;

  &:hover:not(:disabled) {
    background: #2563eb;
  }

  &:active:not(:disabled) {
    transform: scale(0.98);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.studio-card-shell {
  height: 100%;
}

.studio-card {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 226px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
  cursor: pointer;
  transition: background-color 160ms ease;

  &:hover {
    background-color: var(--paper-sheet-bright, #fcfaf6);

    .studio-enter-btn {
      opacity: 1;
      transform: translateY(0);
    }
  }
}

.studio-card--agent,
.studio-card--flow,
.studio-card--muted {
  background-color: var(--paper-sheet-bg, #faf8f3);
}

.studio-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 18px 20px 0;
}

.studio-type-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  clip-path: var(--clip-torn-btn);
  font-size: 11px;
  font-weight: 600;
}

.studio-type-badge--agent {
  background: #e7eff7;
  color: #36618e;
}

.studio-type-badge--flow {
  background: #eaeef7;
  color: #46568c;
}

.studio-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  clip-path: var(--clip-torn-btn);
  font-size: 11px;
  font-weight: 600;
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-muted, #6c665d);

  .studio-status-pill__dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: currentColor;
  }

  &.is-published {
    background: #e6f1ed;
    color: #3d7a68;
  }

  &.is-archived {
    background: #f7f0e1;
    color: #b5842a;
  }
}

.studio-card__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  padding: 14px 20px 14px;
}

.studio-card__title {
  color: var(--paper-ink, #23211e);
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.studio-card__desc {
  margin: 0;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  line-height: 1.5;
  min-height: 39px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;

  &.is-empty {
    color: var(--paper-ink-subtle, #8d867b);
  }
}

.studio-resources {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 24px;
  margin-top: auto;
  padding-top: 4px;
}

.resource-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 140px;
  height: 24px;
  padding: 0 9px;
  clip-path: var(--clip-torn-btn);
  font-size: 11px;
  font-weight: 600;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.resource-chip--model {
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-secondary, #4a4640);
}

.resource-chip--capability {
  background: var(--paper-sheet-warm, #f6f2e8);
  color: var(--paper-ink-muted, #6c665d);
}

.resource-chip--more,
.resource-chip--empty {
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-subtle, #8d867b);
}

.studio-card__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
  padding: 12px 20px 14px;
  background: rgba(242, 239, 232, 0.55);
  border-top: 1px dashed rgba(35, 33, 30, 0.1);
}

.studio-enter-btn {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 11px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  opacity: 0;
  transform: translateY(2px);
  transition:
    opacity 150ms ease,
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease;

  &:hover {
    background: #35322d;
  }
}

.studio-run-health {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--af-color-text-subtle);
  font-size: 11.5px;

  span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.studio-run-health__dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #d4d4d8;
  flex-shrink: 0;
}

.studio-run-health[data-state='succeeded'] {
  color: #047857;

  .studio-run-health__dot {
    background: #10b981;
  }
}

.studio-run-health[data-state='failed'] {
  color: #be123c;

  .studio-run-health__dot {
    background: #f43f5e;
  }
}

.studio-run-health[data-state='running'],
.studio-run-health[data-state='queued'] {
  color: #1d4ed8;

  .studio-run-health__dot {
    background: #18181b;
  }
}

.studio-card__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.studio-more-wrap {
  position: relative;
  display: inline-flex;
  filter: var(--paper-drop-sm);
}

.studio-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink-muted, #6c665d);
  cursor: pointer;
  transition:
    color 120ms ease,
    background-color 120ms ease;

  &:hover {
    background: #ede7db;
    color: var(--paper-ink, #23211e);
  }
}

.studio-more-btn--active {
  background: #e6dfd2;
  color: var(--paper-ink, #23211e);
}

.studio-more-menu-wrap {
  position: fixed;
  z-index: 95;
  width: 160px;
  filter: var(--paper-drop-lg);
}

.studio-more-menu {
  width: 100%;
  padding: 7px 6px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  display: grid;
  gap: 2px;
}

.studio-menu-enter-active,
.studio-menu-leave-active {
  transition:
    opacity 120ms ease-out,
    transform 120ms ease-out;
}

.studio-menu-enter-from,
.studio-menu-leave-to {
  opacity: 0;
  transform: scale(0.95);
}

.studio-more-divider {
  height: 0;
  margin: 4px 6px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.studio-more-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-node);
  background: transparent;
  color: var(--paper-ink, #23211e);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
  white-space: nowrap;

  &:hover {
    background: rgba(35, 33, 30, 0.06);
    color: var(--paper-ink, #23211e);
  }

  &:disabled {
    opacity: 0.48;
    cursor: not-allowed;
  }

  &:disabled:hover {
    background: transparent;
    color: var(--paper-ink, #23211e);
  }
}

.studio-more-item__icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  color: var(--paper-ink-subtle, #8d867b);
  transition: color 120ms ease;
}

.studio-more-item:hover .studio-more-item__icon {
  color: var(--paper-ink-secondary, #4a4640);
}

.studio-more-item:disabled:hover .studio-more-item__icon {
  color: var(--paper-ink-subtle, #8d867b);
}

.studio-more-item--archive:hover {
  background: rgba(181, 132, 42, 0.1);
  color: #9a6922;
}

.studio-more-item--archive:hover .studio-more-item__icon {
  color: #9a6922;
}

.studio-more-item--restore:hover {
  background: rgba(61, 122, 104, 0.1);
  color: #2f5d50;
}

.studio-more-item--restore:hover .studio-more-item__icon {
  color: #2f5d50;
}

.studio-more-item--delete {
  color: #9e3a33;
}

.studio-more-item--delete .studio-more-item__icon {
  color: #b85d43;
}

.studio-more-item--delete:hover:not(:disabled) {
  background: #f4e5e2;
  color: #872f29;
}

.studio-more-item--delete:hover:not(:disabled) .studio-more-item__icon {
  color: #872f29;
}
</style>
