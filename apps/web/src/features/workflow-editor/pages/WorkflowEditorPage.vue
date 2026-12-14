<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { getWorkflow, getWorkflowDraft, publishWorkflow, saveWorkflowDraft } from '@/api/content';
import type { WorkflowDraftRecord, WorkflowRecord } from '@/api/content';
import { listDatasets } from '@/api/datasets';
import { ApiError } from '@/api/http';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useWorkspaceStore } from '@/stores/workspaces';
import { useAuthStore } from '@/stores/auth';
import type { JsonSchema, JsonValue } from '@agentflow/shared-types';
import {
  createVariableAnalysis,
  createWorkflowGraphIndex,
  validateWorkflowGraph,
} from '@agentflow/workflow-core';
import type {
  GraphValidationIssue,
  GraphValidationResult,
  VariableAnalysis,
  WorkflowGraphIndex,
} from '@agentflow/workflow-core';
import {
  validateWorkflowDefinition,
  validateWorkflowDraftLayout,
} from '@agentflow/workflow-schema';
import type {
  WorkflowDefinition,
  WorkflowDraftLayout,
  WorkflowEdge,
} from '@agentflow/workflow-schema';
import { EditorHistory } from '../history/editor-history';
import type { EditorHistorySnapshot } from '../history/editor-history';
import { DraftSaveQueue } from '../persistence/draft-save-queue';
import type { DraftSaveRequest, DraftSaveStatus } from '../persistence/draft-save-queue';
import {
  readLocalDraft,
  removeLocalDraft,
  writeLocalDraft,
} from '../persistence/local-draft-storage';
import type {
  LocalDraftRecord,
  LocalDraftScope,
  StorageLike,
} from '../persistence/local-draft-storage';
import {
  canvasToWorkflowDefinition,
  canvasToWorkflowLayout,
  createCanvasNode,
  createStableNodeId,
  updateCanvasNodeConfig,
  workflowDefinitionToCanvas,
} from '../canvas/adapters/workflow-canvas';
import type { CanvasViewport, EditorEdge, EditorNode, PaletteNodeType } from '../canvas/types';
import EditorToolbar from '../components/EditorToolbar.vue';
import NodeInspector from '../components/NodeInspector.vue';
import NodePalette from '../components/NodePalette.vue';
import WorkflowCanvas from '../components/WorkflowCanvas.vue';
import GraphValidationPanel from '../components/GraphValidationPanel.vue';
import WorkflowRunMonitor from '@/features/workflow-runs/WorkflowRunMonitor.vue';
import { runOverlayKey } from '@/features/workflow-runs/run-overlay';
import type { RunOverlay } from '@/features/workflow-runs/run-overlay';

interface WorkflowDraftRecordSnapshot {
  definition: WorkflowDefinition;
  layout: WorkflowDraftLayout;
}

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const auth = useAuthStore();
const workflowId = computed(() => String(route.params.workflowId ?? ''));
const selectedRunId = computed(() =>
  typeof route.query.runId === 'string' ? route.query.runId : '',
);
const routeWorkspaceId = computed(() =>
  typeof route.query.workspaceId === 'string' ? route.query.workspaceId : '',
);
const monitorVisible = ref(Boolean(selectedRunId.value));
const runOverlay = shallowRef<RunOverlay | null>(null);
const monitorContext = computed(
  () => [auth.user?.id, workspace.currentWorkspaceId, workflowId.value] as const,
);
const monitorScope = computed(() => JSON.stringify(monitorContext.value));
const workflow = shallowRef<WorkflowRecord | null>(null);
const draft = shallowRef<WorkflowDraftRecord | null>(null);
const nodes = shallowRef<EditorNode[]>([]);
const edges = shallowRef<EditorEdge[]>([]);
const unmappedEdges = shallowRef<WorkflowEdge[]>([]);
const viewport = shallowRef<CanvasViewport>({ x: 0, y: 0, zoom: 1 });
const loading = ref(true);
const error = ref('');
const layoutWarnings = ref<string[]>([]);
const baseline = ref('');
const saveStatus = ref<DraftSaveStatus>('saved');
const saveError = ref('');
const backupNotice = ref('');
const pendingRecovery = shallowRef<LocalDraftRecord | null>(null);
const recoveryError = ref('');
const actionFeedback = ref('');
const historyVersion = ref(0);
const paletteVisible = ref(true);
const inspectorVisible = ref(true);
const graphPanelVisible = ref(false);
const isMobile = ref(typeof window !== 'undefined' && window.innerWidth <= 760);
const canvas = ref<InstanceType<typeof WorkflowCanvas> | null>(null);
let requestId = 0;
let revertingWorkspaceSelection = false;
let routeWorkspaceSwitchApproved = false;
let activeScope: LocalDraftScope | null = null;
let activeContextId: string | null = null;
const editorSessionId = createEditorSessionId();
const recoveredLocalDrafts = new Map<string, LocalDraftScope>();
let conflictBaseRevision: number | null = null;
let mutationSequence = 0;
let suppressStateEffects = false;
const movingNodes = ref(false);
let localBackupTimer: ReturnType<typeof setTimeout> | null = null;
let viewportSyncTimer: ReturnType<typeof setTimeout> | null = null;
const history = new EditorHistory(100);

function selectRun(runId: string) {
  void router.replace({
    query: {
      ...route.query,
      workspaceId: workspace.currentWorkspaceId ?? undefined,
      runId: runId || undefined,
    },
  });
}

watch(
  monitorContext,
  (
    [userId, workspaceId, currentWorkflowId],
    [previousUserId, previousWorkspaceId, previousWorkflowId],
  ) => {
    if (
      !previousUserId ||
      !previousWorkspaceId ||
      (userId === previousUserId &&
        workspaceId === previousWorkspaceId &&
        currentWorkflowId === previousWorkflowId)
    )
      return;
    runOverlay.value = null;
    monitorVisible.value = false;
    if (userId && selectedRunId.value) selectRun('');
  },
);
watch(selectedRunId, (runId) => {
  if (runId) monitorVisible.value = true;
});

const canEditRole = computed(
  () =>
    ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? '') &&
    workflow.value?.status !== 'archived' &&
    workflow.value?.application.archivedAt == null,
);
const canEditCanvas = computed(
  () => canEditRole.value && !isMobile.value && pendingRecovery.value === null,
);
const selectedNodes = computed(() => nodes.value.filter((node) => node.selected));
const selectedNode = computed(() =>
  selectedNodes.value.length === 1 ? (selectedNodes.value[0] ?? null) : null,
);
let cachedDefDraft: WorkflowDefinition | null = null;
let cachedDefEdges: EditorEdge[] | null = null;
let cachedDefUnmappedEdges: WorkflowEdge[] | null = null;
let cachedDefNodeRefs: Array<{ id: string; contractNode: EditorNode['data']['contractNode'] }> = [];
let cachedDefinition: WorkflowDefinition | null = null;

const currentDefinition = computed<WorkflowDefinition | null>(() => {
  const currentDraft = draft.value;
  if (!currentDraft) {
    cachedDefDraft = null;
    cachedDefEdges = null;
    cachedDefUnmappedEdges = null;
    cachedDefNodeRefs = [];
    cachedDefinition = null;
    return null;
  }
  const currentNodes = nodes.value;
  const currentEdges = edges.value;
  const currentUnmapped = unmappedEdges.value;
  if (
    cachedDefinition &&
    cachedDefDraft === currentDraft.definition &&
    cachedDefEdges === currentEdges &&
    cachedDefUnmappedEdges === currentUnmapped &&
    cachedDefNodeRefs.length === currentNodes.length
  ) {
    let sameNodes = true;
    for (let i = 0; i < currentNodes.length; i += 1) {
      const node = currentNodes[i]!;
      const prev = cachedDefNodeRefs[i]!;
      if (node.id !== prev.id || node.data.contractNode !== prev.contractNode) {
        sameNodes = false;
        break;
      }
    }
    if (sameNodes) return cachedDefinition;
  }
  const definition = canvasToWorkflowDefinition(
    currentDraft.definition,
    currentNodes,
    currentEdges,
  );
  cachedDefDraft = currentDraft.definition;
  cachedDefEdges = currentEdges;
  cachedDefUnmappedEdges = currentUnmapped;
  cachedDefNodeRefs = currentNodes.map((node) => ({
    id: node.id,
    contractNode: node.data.contractNode,
  }));
  cachedDefinition = { ...definition, edges: [...definition.edges, ...currentUnmapped] };
  return cachedDefinition;
});
const graphSemanticKey = computed(() => {
  const definition = currentDefinition.value;
  if (!definition) return '';
  return JSON.stringify({
    workflowId: definition.workflowId,
    schemaVersion: definition.schemaVersion,
    nodes: definition.nodes.map(({ id, type, definitionVersion }) => [id, type, definitionVersion]),
    edges: definition.edges.map(({ id, source, sourcePort, target, targetPort }) => [
      id,
      source,
      sourcePort,
      target,
      targetPort,
    ]),
  });
});
let cachedGraphIndexKey = '';
let cachedGraphIndex: WorkflowGraphIndex | null = null;
const graphIndex = computed(() => {
  const definition = currentDefinition.value;
  const key = graphSemanticKey.value;
  if (!definition || !key) return null;
  if (cachedGraphIndexKey !== key || !cachedGraphIndex) {
    cachedGraphIndexKey = key;
    cachedGraphIndex = createWorkflowGraphIndex(definition);
  }
  return cachedGraphIndex;
});
let cachedGraphValidationKey = '';
let cachedGraphValidation: GraphValidationResult | null = null;
const graphValidation = computed(() => {
  const index = graphIndex.value;
  const key = graphSemanticKey.value;
  if (!index || !key) return null;
  if (cachedGraphValidationKey !== key || !cachedGraphValidation) {
    cachedGraphValidationKey = key;
    cachedGraphValidation = validateWorkflowGraph(index.definition, index);
  }
  return cachedGraphValidation;
});
let cachedVariableAnalysisKey = '';
let cachedVariableAnalysis: VariableAnalysis | null = null;
const variableAnalysis = computed(() => {
  const definition = currentDefinition.value;
  if (!definition) return null;
  const key = JSON.stringify({
    workflowId: definition.workflowId,
    inputs: definition.inputs,
    nodes: definition.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      definitionVersion: node.definitionVersion,
      name:
        typeof node.config === 'object' && node.config !== null && !Array.isArray(node.config)
          ? node.config.name
          : undefined,
    })),
    edges: definition.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      sourcePort: edge.sourcePort,
      target: edge.target,
      targetPort: edge.targetPort,
    })),
  });
  if (cachedVariableAnalysisKey !== key || !cachedVariableAnalysis) {
    cachedVariableAnalysisKey = key;
    cachedVariableAnalysis = createVariableAnalysis(definition, graphIndex.value ?? undefined);
  }
  return cachedVariableAnalysis;
});
const modelProfileOptions = computed(() => {
  const options = new Set<string>();
  for (const node of nodes.value) {
    const config = node.data.config;
    if (
      typeof config === 'object' &&
      config !== null &&
      !Array.isArray(config) &&
      typeof config.modelProfileId === 'string' &&
      config.modelProfileId.trim()
    ) {
      options.add(config.modelProfileId);
    }
  }
  return [...options];
});
const datasetOptions = ref<Array<{ id: string; name: string; documentCount: number }>>([]);
const publishingVersion = ref(false);
const publishNotice = ref('');
const publishError = ref('');
const publishedVersionSignal = ref(0);
const selectionCount = computed(
  () => selectedNodes.value.length + edges.value.filter((edge) => edge.selected).length,
);
let cachedPositionsDef: WorkflowDefinition | null = null;
let cachedPositionsSnapshot: Array<{ id: string; x: number; y: number }> = [];
let cachedHistorySerialized = '';
let cachedSerializedDef: WorkflowDefinition | null = null;
let cachedSerializedPositions: Array<{ id: string; x: number; y: number }> = [];
let cachedSerializedViewport: CanvasViewport | null = null;
let cachedSerializedState = '';

function sameNodePositions(
  currentNodes: EditorNode[],
  previous: Array<{ id: string; x: number; y: number }>,
): boolean {
  if (currentNodes.length !== previous.length) return false;
  for (let i = 0; i < currentNodes.length; i += 1) {
    const node = currentNodes[i]!;
    const prev = previous[i]!;
    if (node.id !== prev.id || node.position.x !== prev.x || node.position.y !== prev.y) {
      return false;
    }
  }
  return true;
}

const serializedState = computed(() => {
  if (!currentDefinition.value || !draft.value) {
    cachedSerializedDef = null;
    cachedSerializedPositions = [];
    cachedSerializedViewport = null;
    cachedSerializedState = '';
    return '';
  }
  if (movingNodes.value) return cachedSerializedState;
  const def = currentDefinition.value;
  const currentNodes = nodes.value;
  const vp = viewport.value;
  if (
    cachedSerializedState &&
    cachedSerializedDef === def &&
    cachedSerializedViewport &&
    cachedSerializedViewport.x === vp.x &&
    cachedSerializedViewport.y === vp.y &&
    cachedSerializedViewport.zoom === vp.zoom &&
    sameNodePositions(currentNodes, cachedSerializedPositions)
  ) {
    return cachedSerializedState;
  }
  cachedSerializedDef = def;
  cachedSerializedPositions = currentNodes.map((node) => ({
    id: node.id,
    x: node.position.x,
    y: node.position.y,
  }));
  cachedSerializedViewport = { x: vp.x, y: vp.y, zoom: vp.zoom };
  cachedSerializedState = JSON.stringify({
    definition: def,
    layout: canvasToWorkflowLayout(currentNodes, vp),
  });
  return cachedSerializedState;
});
const historySerializedState = computed(() => {
  if (!currentDefinition.value) {
    cachedPositionsDef = null;
    cachedPositionsSnapshot = [];
    cachedHistorySerialized = '';
    return '';
  }
  if (movingNodes.value) return cachedHistorySerialized;
  const def = currentDefinition.value;
  const currentNodes = nodes.value;
  if (
    cachedHistorySerialized &&
    cachedPositionsDef === def &&
    sameNodePositions(currentNodes, cachedPositionsSnapshot)
  ) {
    return cachedHistorySerialized;
  }
  cachedPositionsDef = def;
  cachedPositionsSnapshot = currentNodes.map((node) => ({
    id: node.id,
    x: node.position.x,
    y: node.position.y,
  }));
  const positions = Object.fromEntries(currentNodes.map((node) => [node.id, { ...node.position }]));
  cachedHistorySerialized = JSON.stringify({
    definition: def,
    layout: { layoutVersion: 1, positions },
  });
  return cachedHistorySerialized;
});
const isDirty = computed(
  () => canEditCanvas.value && baseline.value !== '' && serializedState.value !== baseline.value,
);
const hasUnsavedWork = computed(
  () =>
    pendingRecovery.value !== null ||
    isDirty.value ||
    ['waiting', 'saving', 'error', 'conflict', 'forbidden'].includes(saveStatus.value),
);
const canUndo = computed(
  () =>
    historyVersion.value >= 0 && canEditCanvas.value && history.canUndo && !pendingRecovery.value,
);
const canRedo = computed(
  () =>
    historyVersion.value >= 0 && canEditCanvas.value && history.canRedo && !pendingRecovery.value,
);

const saveQueue = new DraftSaveQueue<WorkflowDraftRecordSnapshot, WorkflowDraftRecord>({
  debounceMs: 1100,
  getRevision: (contextId) =>
    contextId === activeContextId && draft.value ? draft.value.revision : 0,
  save: (request, expectedRevision) => {
    const scope = activeScope;
    if (!scope || request.contextId !== activeContextId) {
      return Promise.reject(new Error('工作流已切换，取消旧草稿保存。'));
    }
    return saveWorkflowDraft(
      scope.workspaceId,
      scope.workflowId,
      {
        expectedRevision,
        definition: request.snapshot.definition,
        layout: request.snapshot.layout,
      },
      { signal: AbortSignal.timeout(15_000) },
    );
  },
  onSaved: (request, result) => handleSaveSuccess(request, result),
  onFailure: (cause, request, expectedRevision) =>
    handleSaveFailure(cause, request, expectedRevision),
  onStatus: (status) => {
    saveStatus.value = status;
    if (status === 'saved') saveError.value = '';
  },
});

const statusLabel = computed(() => {
  switch (workflow.value?.status) {
    case 'draft':
      return '草稿';
    case 'published':
      return '已发布';
    case 'archived':
      return '已归档';
    default:
      return '未知状态';
  }
});

function snapshotState(): string {
  if (!currentDefinition.value || !draft.value) return '';
  return JSON.stringify({
    definition: currentDefinition.value,
    layout: canvasToWorkflowLayout(nodes.value, viewport.value),
  });
}

function parseSnapshot(value: string): WorkflowDraftRecordSnapshot | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (
      !validateWorkflowDefinition(record.definition) ||
      !validateWorkflowDraftLayout(record.layout)
    )
      return null;
    return {
      definition: record.definition,
      layout: record.layout,
    };
  } catch {
    return null;
  }
}

function snapshotFromHistory(value: string): EditorHistorySnapshot | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (!validateWorkflowDefinition(record.definition)) return null;
    if (
      typeof record.layout !== 'object' ||
      record.layout === null ||
      !('positions' in record.layout) ||
      typeof record.layout.positions !== 'object' ||
      record.layout.positions === null
    )
      return null;
    return {
      definition: record.definition,
      layout: {
        layoutVersion: 1,
        positions: structuredClone(
          record.layout.positions,
        ) as EditorHistorySnapshot['layout']['positions'],
      },
    };
  } catch {
    return null;
  }
}

function historySnapshot(): EditorHistorySnapshot | null {
  return snapshotFromHistory(historySerializedState.value);
}

function safeStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function createEditorSessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function currentLocalScope(): LocalDraftScope | null {
  const userId = auth.user?.id;
  const workspaceId = workspace.currentWorkspaceId;
  const id = workflowId.value;
  if (!userId || !workspaceId || !id) return null;
  return { userId, workspaceId, workflowId: id };
}

function contextFor(scope: LocalDraftScope): string {
  return JSON.stringify([scope.userId, scope.workspaceId, scope.workflowId]);
}

function persistLocalSnapshot(
  snapshot: WorkflowDraftRecordSnapshot,
  baseRevision: number,
  scope = activeScope,
  contextId = activeContextId,
): void {
  if (!scope) return;
  if (localBackupTimer !== null && contextId === activeContextId) {
    clearTimeout(localBackupTimer);
    localBackupTimer = null;
  }
  const result = writeLocalDraft(safeStorage(), {
    ...scope,
    editorSessionId,
    documentVersion: 1,
    baseRevision,
    editedAt: new Date().toISOString(),
    definition: structuredClone(snapshot.definition),
    layout: structuredClone(snapshot.layout),
  });
  if (contextId === activeContextId) {
    backupNotice.value =
      result === 'stored'
        ? ''
        : result === 'too_large'
          ? '本地恢复副本超过容量限制；请尽快确认服务器自动保存状态。'
          : '浏览器本地存储不可用；未同步修改仅保留在当前页面内存中。';
  }
}

function clearLocalSnapshot(scope = activeScope): void {
  if (localBackupTimer !== null) clearTimeout(localBackupTimer);
  localBackupTimer = null;
  if (!scope) return;
  const storage = safeStorage();
  removeLocalDraft(storage, scope, editorSessionId);
  for (const [sessionId, recoveredScope] of recoveredLocalDrafts) {
    if (
      recoveredScope.userId === scope.userId &&
      recoveredScope.workspaceId === scope.workspaceId &&
      recoveredScope.workflowId === scope.workflowId
    ) {
      removeLocalDraft(storage, scope, sessionId);
      recoveredLocalDrafts.delete(sessionId);
    }
  }
  backupNotice.value = '';
}

function scheduleLocalSnapshot(snapshot: WorkflowDraftRecordSnapshot, baseRevision: number): void {
  if (movingNodes.value) return;
  const scope = activeScope;
  const contextId = activeContextId;
  if (!scope || !contextId) return;
  if (localBackupTimer !== null) clearTimeout(localBackupTimer);
  localBackupTimer = setTimeout(() => {
    localBackupTimer = null;
    persistLocalSnapshot(snapshot, baseRevision, scope, contextId);
  }, 250);
}

function handleSaveSuccess(
  request: DraftSaveRequest<WorkflowDraftRecordSnapshot>,
  result: WorkflowDraftRecord,
): void {
  if (request.contextId !== activeContextId || !draft.value) return;
  draft.value = { ...draft.value, revision: result.revision };
  baseline.value = JSON.stringify(request.snapshot);
  if (viewportSyncTimer !== null) {
    clearTimeout(viewportSyncTimer);
    viewportSyncTimer = null;
  }
  saveError.value = '';
  conflictBaseRevision = null;
  const current = parseSnapshot(snapshotState());
  if (current && mutationSequence === request.sequence) {
    clearLocalSnapshot();
  } else if (current) {
    persistLocalSnapshot(current, result.revision);
  }
}

function safeSaveError(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 409)
      return '服务器草稿已被其他编辑更新。本地修改已保留，请下载或重新加载后再继续。';
    if (cause.status === 401) return '登录状态已失效，自动保存已暂停；本地恢复副本仍保留。';
    if (cause.status === 403)
      return '当前账号已无草稿编辑权限，自动保存已暂停；本地恢复副本仍保留。';
    if (cause.status >= 400 && cause.status < 500)
      return `服务器拒绝保存草稿（HTTP ${cause.status}）。请检查配置，修改仍保留在本地。`;
  }
  return '自动保存失败，可能是网络或服务暂时不可用。本地恢复副本仍保留，可检查连接后重试。';
}

function handleSaveFailure(
  cause: unknown,
  request: DraftSaveRequest<WorkflowDraftRecordSnapshot>,
  expectedRevision: number,
): void {
  if (request.contextId !== activeContextId) return;
  saveError.value = safeSaveError(cause);
  const current = parseSnapshot(snapshotState());
  const status = cause instanceof ApiError ? cause.status : null;
  if (status === 409) conflictBaseRevision = expectedRevision;
  if (current) persistLocalSnapshot(current, expectedRevision);
}

function makeSaveRequest(
  snapshot: WorkflowDraftRecordSnapshot,
): DraftSaveRequest<WorkflowDraftRecordSnapshot> | null {
  if (!activeContextId) return null;
  return {
    contextId: activeContextId,
    sequence: mutationSequence,
    snapshot: structuredClone(snapshot),
  };
}

function handlePersistentMutation(): void {
  if (
    suppressStateEffects ||
    loading.value ||
    !draft.value ||
    !activeScope ||
    !activeContextId ||
    !canEditRole.value ||
    movingNodes.value ||
    pendingRecovery.value
  )
    return;

  const serialized = serializedState.value;
  const snapshot = parseSnapshot(serialized);
  if (!snapshot) {
    saveError.value = '当前草稿不符合 WorkflowDefinition 1.0 或 Layout 1，未发送保存请求。';
    saveStatus.value = 'error';
    return;
  }

  mutationSequence += 1;
  const request = makeSaveRequest(snapshot);
  if (!request) return;
  const baseRevision = conflictBaseRevision ?? draft.value.revision;

  if (serialized === baseline.value && !saveQueue.hasInFlightRequest) {
    if (saveStatus.value === 'conflict') {
      persistLocalSnapshot(snapshot, baseRevision);
      saveQueue.holdForConflict(request);
      return;
    }
    if (saveStatus.value === 'forbidden') {
      persistLocalSnapshot(snapshot, baseRevision);
      saveQueue.holdForPermission(request);
      return;
    }
    saveQueue.cancelPending();
    clearLocalSnapshot();
    return;
  }

  scheduleLocalSnapshot(snapshot, baseRevision);
  if (saveStatus.value === 'conflict' || conflictBaseRevision !== null) {
    saveQueue.holdForConflict(request);
  } else if (saveStatus.value === 'forbidden') {
    saveQueue.holdForPermission(request);
  } else {
    saveQueue.schedule(request);
  }
}

function saveImmediately(): void {
  if (!canEditRole.value || pendingRecovery.value || !isDirty.value) return;
  const snapshot = parseSnapshot(serializedState.value);
  if (!snapshot) return;
  const request = makeSaveRequest(snapshot);
  if (!request) return;
  persistLocalSnapshot(snapshot, conflictBaseRevision ?? draft.value?.revision ?? 1);
  saveQueue.schedule(request);
  if (saveStatus.value === 'error') saveQueue.retry();
  else void saveQueue.flush();
}

function exportLocalDraft(record: LocalDraftRecord | null = null): void {
  const scope = activeScope;
  const stored = record ?? (scope ? readLocalDraft(safeStorage(), scope, editorSessionId) : null);
  if (!stored) return;
  const blob = new Blob([JSON.stringify(stored, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${stored.workflowId}-local-draft.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function applySnapshot(snapshot: WorkflowDraftRecordSnapshot): void {
  if (!draft.value) return;
  const mapped = workflowDefinitionToCanvas(snapshot.definition, snapshot.layout);
  suppressStateEffects = true;
  draft.value = { ...draft.value, definition: structuredClone(snapshot.definition) };
  nodes.value = mapped.nodes;
  edges.value = mapped.edges;
  unmappedEdges.value = mapped.unmappedEdges;
  viewport.value = mapped.viewport;
  layoutWarnings.value = mapped.warnings;
  suppressStateEffects = false;
}

function resolveLocalRecovery(): void {
  const recovered = pendingRecovery.value;
  if (!recovered || !draft.value || !activeContextId) return;
  if (
    !validateWorkflowDefinition(recovered.definition, workflowId.value) ||
    !validateWorkflowDraftLayout(recovered.layout)
  ) {
    recoveryError.value = '本地副本契约无效，不能直接恢复；可下载副本后再处理。';
    return;
  }

  const serverSnapshot = parseSnapshot(snapshotState());
  const serverHistory = historySnapshot();
  if (serverHistory) {
    history.reset(serverHistory);
    historyVersion.value += 1;
  }
  pendingRecovery.value = null;
  recoveryError.value = '';
  conflictBaseRevision =
    recovered.baseRevision === draft.value.revision ? null : recovered.baseRevision;
  const recoveredSnapshot: WorkflowDraftRecordSnapshot = {
    definition: recovered.definition,
    layout: recovered.layout,
  };
  if (recovered.editorSessionId !== editorSessionId) {
    recoveredLocalDrafts.set(recovered.editorSessionId, {
      userId: recovered.userId,
      workspaceId: recovered.workspaceId,
      workflowId: recovered.workflowId,
    });
  }
  applySnapshot(recoveredSnapshot);
  const restoredHistory = historySnapshot();
  if (restoredHistory) {
    history.record(restoredHistory);
    historyVersion.value += 1;
  }
  mutationSequence += 1;
  const request = makeSaveRequest(recoveredSnapshot);
  if (request) {
    persistLocalSnapshot(recoveredSnapshot, recovered.baseRevision);
    if (conflictBaseRevision !== null) {
      saveError.value = `本地副本基于修订 ${recovered.baseRevision}，服务器当前为修订 ${draft.value.revision}。已恢复到画布，但为避免覆盖服务器修改，自动保存已暂停。`;
      saveQueue.holdForConflict(request);
    } else {
      saveQueue.schedule(request);
    }
  }
  if (!serverSnapshot) recoveryError.value = '服务器草稿无法解析，本地副本已恢复但尚未保存。';
}

async function reloadServerDraftAndDiscardLocal(): Promise<void> {
  if (!activeScope || !draft.value) return;
  if (!window.confirm('放弃当前本地修改并重新加载服务器草稿？此操作不能撤销。')) return;
  const discardedRecovery = pendingRecovery.value;
  try {
    const storedDraft = await getWorkflowDraft(activeScope.workspaceId, activeScope.workflowId);
    if (
      storedDraft.workflowId !== workflowId.value ||
      !validateWorkflowDefinition(storedDraft.definition, workflowId.value) ||
      !validateWorkflowDraftLayout(storedDraft.layout)
    )
      throw new Error('服务器返回了不匹配或格式无效的草稿。');
    const mapped = workflowDefinitionToCanvas(storedDraft.definition, storedDraft.layout);
    suppressStateEffects = true;
    draft.value = storedDraft;
    nodes.value = mapped.nodes;
    edges.value = mapped.edges;
    unmappedEdges.value = mapped.unmappedEdges;
    viewport.value = mapped.viewport;
    layoutWarnings.value = mapped.warnings;
    baseline.value = snapshotState();
    const loadedHistory = historySnapshot();
    if (loadedHistory) history.reset(loadedHistory);
    historyVersion.value += 1;
    mutationSequence = 0;
    conflictBaseRevision = null;
    pendingRecovery.value = null;
    recoveryError.value = '';
    if (viewportSyncTimer !== null) {
      clearTimeout(viewportSyncTimer);
      viewportSyncTimer = null;
    }
    saveError.value = '';
    saveQueue.setContext(activeContextId);
    clearLocalSnapshot();
    if (discardedRecovery)
      removeLocalDraft(safeStorage(), activeScope, discardedRecovery.editorSessionId);
    suppressStateEffects = false;
  } catch (cause) {
    saveError.value = cause instanceof Error ? cause.message : '服务器草稿重新加载失败。';
    suppressStateEffects = false;
  }
}

async function load() {
  const currentRequest = ++requestId;
  if (localBackupTimer !== null) {
    clearTimeout(localBackupTimer);
    localBackupTimer = null;
    const previousSnapshot = parseSnapshot(serializedState.value);
    if (previousSnapshot && activeScope)
      persistLocalSnapshot(
        previousSnapshot,
        conflictBaseRevision ?? draft.value?.revision ?? 1,
        activeScope,
        activeContextId,
      );
  }
  loading.value = true;
  saveQueue.setContext(null);
  activeScope = null;
  activeContextId = null;
  conflictBaseRevision = null;
  mutationSequence = 0;
  pendingRecovery.value = null;
  recoveryError.value = '';
  if (viewportSyncTimer !== null) {
    clearTimeout(viewportSyncTimer);
    viewportSyncTimer = null;
  }
  saveError.value = '';
  backupNotice.value = '';
  suppressStateEffects = true;
  workflow.value = null;
  draft.value = null;
  nodes.value = [];
  edges.value = [];
  unmappedEdges.value = [];
  viewport.value = { x: 0, y: 0, zoom: 1 };
  baseline.value = '';
  history.reset({
    definition: {
      schemaVersion: '1.0',
      workflowId: workflowId.value || 'unloaded',
      inputs: { type: 'object', properties: {}, required: [], additionalProperties: false },
      outputs: { type: 'object', properties: {}, required: [], additionalProperties: false },
      nodes: [],
      edges: [],
      settings: { timeoutMs: 30_000, maxSteps: 100 },
    },
    layout: { layoutVersion: 1, positions: {} },
  });
  historyVersion.value += 1;
  layoutWarnings.value = [];
  graphPanelVisible.value = false;
  if (routeWorkspaceId.value && (!workspace.hasLoaded || workspace.isLoading)) {
    loading.value = true;
    suppressStateEffects = false;
    return;
  }
  const requestedWorkspace = routeWorkspaceId.value
    ? workspace.workspaces.find((entry) => entry.id === routeWorkspaceId.value)
    : undefined;
  if (routeWorkspaceId.value && !requestedWorkspace) {
    loading.value = false;
    suppressStateEffects = false;
    error.value = '当前无法访问链接指定的工作空间。';
    return;
  }
  const workspaceId = routeWorkspaceId.value
    ? (requestedWorkspace?.id ?? null)
    : workspace.currentWorkspaceId;
  if (requestedWorkspace && workspace.currentWorkspaceId !== requestedWorkspace.id) {
    routeWorkspaceSwitchApproved = true;
    workspace.select(requestedWorkspace.id, false);
  }
  if (!workspaceId || !workflowId.value) {
    loading.value = false;
    suppressStateEffects = false;
    error.value = '请选择工作空间并从工作流详情进入编辑器。';
    return;
  }
  const scope = currentLocalScope();
  if (!scope) {
    loading.value = false;
    suppressStateEffects = false;
    error.value = '无法确认当前用户和工作空间，不能读取或保存本地恢复副本。';
    return;
  }
  activeScope = scope;
  activeContextId = contextFor(scope);
  saveQueue.setContext(activeContextId);
  error.value = '';
  try {
    const [record, storedDraft] = await Promise.all([
      getWorkflow(workspaceId, workflowId.value),
      getWorkflowDraft(workspaceId, workflowId.value),
    ]);
    if (currentRequest !== requestId) return;
    if (
      storedDraft.workflowId !== workflowId.value ||
      !validateWorkflowDefinition(storedDraft.definition, workflowId.value) ||
      !validateWorkflowDraftLayout(storedDraft.layout)
    ) {
      throw new Error('工作流草稿与当前工作流不匹配，或契约版本不受支持。');
    }
    const mapped = workflowDefinitionToCanvas(storedDraft.definition, storedDraft.layout);
    workflow.value = record;
    draft.value = storedDraft;
    void listDatasets(workspaceId, 1)
      .then((page) => {
        if (currentRequest === requestId) {
          datasetOptions.value = page.items.map((item) => ({
            id: item.id,
            name: item.name,
            documentCount: item.documentCount,
          }));
        }
      })
      .catch(() => undefined);
    nodes.value = mapped.nodes;
    edges.value = mapped.edges;
    unmappedEdges.value = mapped.unmappedEdges;
    viewport.value = mapped.viewport;
    layoutWarnings.value = mapped.warnings;
    baseline.value = snapshotState();
    mutationSequence = 0;
    conflictBaseRevision = null;
    const loadedHistory = historySnapshot();
    if (loadedHistory) history.reset(loadedHistory);
    historyVersion.value += 1;
    const local = readLocalDraft(safeStorage(), scope, editorSessionId);
    if (local) {
      if (
        !validateWorkflowDefinition(local.definition, workflowId.value) ||
        !validateWorkflowDraftLayout(local.layout)
      ) {
        pendingRecovery.value = local;
        recoveryError.value = '本地副本结构不兼容。可下载副本，或明确放弃并使用服务器版本。';
      } else {
        const localState = JSON.stringify({ definition: local.definition, layout: local.layout });
        if (localState === baseline.value) {
          removeLocalDraft(safeStorage(), scope, local.editorSessionId);
        } else {
          pendingRecovery.value = local;
        }
      }
    }
    suppressStateEffects = false;
  } catch (cause) {
    if (currentRequest === requestId) {
      error.value =
        cause instanceof Error ? cause.message : '工作流加载失败，可能不存在或当前账号无权访问。';
    }
    suppressStateEffects = false;
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

function createNode(type: PaletteNodeType, position: { x: number; y: number }) {
  if (!canEditCanvas.value) return;
  let id = createStableNodeId();
  while (nodes.value.some((node) => node.id === id)) id = createStableNodeId();
  nodes.value = [...nodes.value, createCanvasNode(type, position, id)];
}

function applyNodeConfig(nodeId: string, config: JsonValue) {
  if (!canEditCanvas.value) return;
  nodes.value = updateCanvasNodeConfig(nodes.value, nodeId, config);
}

function updateWorkflowInputs(inputs: JsonSchema) {
  if (!canEditCanvas.value || !draft.value) return;
  draft.value = {
    ...draft.value,
    definition: { ...draft.value.definition, inputs: structuredClone(inputs) },
  };
}

function deleteSelection() {
  if (!canEditCanvas.value || selectionCount.value === 0) return;
  history.beginGroup();
  const removedNodeIds = new Set(selectedNodes.value.map((node) => node.id));
  nodes.value = nodes.value.filter((node) => !removedNodeIds.has(node.id));
  edges.value = edges.value.filter(
    (edge) =>
      !edge.selected && !removedNodeIds.has(edge.source) && !removedNodeIds.has(edge.target),
  );
  unmappedEdges.value = unmappedEdges.value.filter(
    (edge) => !removedNodeIds.has(edge.source) && !removedNodeIds.has(edge.target),
  );
  history.commitGroup();
  historyVersion.value += 1;
}

function removeGraphEdge(edgeId: string) {
  if (!canEditCanvas.value) return;
  edges.value = edges.value.filter((edge) => edge.id !== edgeId);
  unmappedEdges.value = unmappedEdges.value.filter((edge) => edge.id !== edgeId);
}

function beginNodeMove(): void {
  if (!canEditCanvas.value) return;
  movingNodes.value = true;
  history.beginGroup();
}

function finishNodeMove(): void {
  if (!movingNodes.value) return;
  movingNodes.value = false;
  const snapshot = parseSnapshot(serializedState.value);
  if (snapshot && isDirty.value) persistLocalSnapshot(snapshot, draft.value?.revision ?? 1);
  handlePersistentMutation();
  void nextTick(() => {
    history.commitGroup();
    historyVersion.value += 1;
  });
}

function beginNodeRemoval(): void {
  if (canEditCanvas.value) history.beginGroup();
}

function finishNodeRemoval(nodeIds: string[]): void {
  if (!canEditCanvas.value) return;
  const removed = new Set(nodeIds);
  unmappedEdges.value = unmappedEdges.value.filter(
    (edge) => !removed.has(edge.source) && !removed.has(edge.target),
  );
  void nextTick(() => {
    history.commitGroup();
    historyVersion.value += 1;
  });
}

function applyHistorySnapshot(snapshot: EditorHistorySnapshot, message: string): void {
  if (!canEditCanvas.value || !draft.value) return;
  const currentLayout = canvasToWorkflowLayout(nodes.value, viewport.value);
  applySnapshot({
    definition: snapshot.definition,
    layout: {
      layoutVersion: 1,
      positions: snapshot.layout.positions,
      viewport: currentLayout.viewport,
    },
  });
  actionFeedback.value = message;
  handlePersistentMutation();
}

function undoEdit(): void {
  if (!canUndo.value) return;
  const snapshot = history.undo();
  if (snapshot) {
    historyVersion.value += 1;
    applyHistorySnapshot(snapshot, '已撤销上一步编辑。');
  }
}

function redoEdit(): void {
  if (!canRedo.value) return;
  const snapshot = history.redo();
  if (snapshot) {
    historyVersion.value += 1;
    applyHistorySnapshot(snapshot, '已重做上一步编辑。');
  }
}

function isTextEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'),
  );
}

function handleEditorKeydown(event: KeyboardEvent): void {
  if (
    !canEditCanvas.value ||
    event.defaultPrevented ||
    event.isComposing ||
    isTextEditingTarget(event.target)
  )
    return;
  if (!(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === 'z' && event.shiftKey) {
    if (!canRedo.value) return;
    event.preventDefault();
    redoEdit();
  } else if (key === 'y' && !event.shiftKey) {
    if (!canRedo.value) return;
    event.preventDefault();
    redoEdit();
  } else if (key === 'z') {
    if (!canUndo.value) return;
    event.preventDefault();
    undoEdit();
  }
}

function locateGraphIssue(issue: GraphValidationIssue) {
  const definition = currentDefinition.value;
  const edge = issue.edgeId
    ? definition?.edges.find((item) => item.id === issue.edgeId)
    : undefined;
  const nodeId =
    (issue.nodeId && nodes.value.some((node) => node.id === issue.nodeId)
      ? issue.nodeId
      : undefined) ??
    (edge && nodes.value.some((node) => node.id === edge.source) ? edge.source : undefined) ??
    (edge && nodes.value.some((node) => node.id === edge.target) ? edge.target : undefined);
  nodes.value = nodes.value.map((node) => ({ ...node, selected: node.id === nodeId }));
  edges.value = edges.value.map((item) => ({ ...item, selected: item.id === issue.edgeId }));
  if (nodeId) canvas.value?.focusNode(nodeId);
}

function confirmDiscardChanges(): boolean {
  if (!hasUnsavedWork.value) return true;
  const confirmed = window.confirm(
    '当前草稿尚未全部确认保存。浏览器本地恢复副本会尽力保留未同步修改；确定离开吗？',
  );
  if (confirmed && isDirty.value) {
    const snapshot = parseSnapshot(serializedState.value);
    if (snapshot)
      persistLocalSnapshot(snapshot, conflictBaseRevision ?? draft.value?.revision ?? 1);
  }
  return confirmed;
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (!hasUnsavedWork.value) return;
  const snapshot = parseSnapshot(serializedState.value);
  if (snapshot && isDirty.value)
    persistLocalSnapshot(snapshot, conflictBaseRevision ?? draft.value?.revision ?? 1);
  event.preventDefault();
  event.returnValue = '';
}

function handleResize() {
  isMobile.value = window.innerWidth <= 760;
}

let lastSyncedHistorySerialized = '';
watch(
  historySerializedState,
  (serialized) => {
    lastSyncedHistorySerialized = serialized;
    if (!serialized || loading.value || suppressStateEffects) return;
    const snapshot = snapshotFromHistory(serialized);
    if (snapshot) {
      history.record(snapshot);
      historyVersion.value += 1;
    }
  },
  { flush: 'sync' },
);

let lastPersistedHistorySerialized = '';
watch(
  serializedState,
  (serialized, previous) => {
    if (!serialized || serialized === previous || suppressStateEffects) return;
    const historyChanged = lastSyncedHistorySerialized !== lastPersistedHistorySerialized;
    lastPersistedHistorySerialized = lastSyncedHistorySerialized;
    if (historyChanged) {
      if (viewportSyncTimer !== null) {
        clearTimeout(viewportSyncTimer);
        viewportSyncTimer = null;
      }
      handlePersistentMutation();
      return;
    }
    if (viewportSyncTimer !== null) clearTimeout(viewportSyncTimer);
    viewportSyncTimer = setTimeout(() => {
      viewportSyncTimer = null;
      handlePersistentMutation();
    }, 240);
  },
  { flush: 'sync' },
);

watch(
  () =>
    [
      workspace.currentWorkspaceId,
      workflowId.value,
      routeWorkspaceId.value,
      workspace.hasLoaded,
      workspace.isLoading,
    ] as const,
  ([workspaceId], previous) => {
    const [previousWorkspaceId] = previous ?? [];
    const requestedWorkspace = routeWorkspaceId.value
      ? workspace.workspaces.find((entry) => entry.id === routeWorkspaceId.value)
      : undefined;
    if (
      requestedWorkspace &&
      workspace.currentWorkspaceId !== requestedWorkspace.id &&
      workspace.hasLoaded &&
      !workspace.isLoading
    ) {
      routeWorkspaceSwitchApproved = true;
      workspace.select(requestedWorkspace.id, false);
      return;
    }
    if (routeWorkspaceSwitchApproved) {
      routeWorkspaceSwitchApproved = false;
      void load();
      return;
    }
    if (revertingWorkspaceSelection) {
      revertingWorkspaceSelection = false;
      void load();
      return;
    }
    if (
      previousWorkspaceId &&
      workspaceId !== previousWorkspaceId &&
      hasUnsavedWork.value &&
      !confirmDiscardChanges()
    ) {
      revertingWorkspaceSelection = true;
      workspace.select(previousWorkspaceId);
      return;
    }
    void load();
  },
  { immediate: true },
);

provide(
  runOverlayKey,
  computed(() => {
    const overlay = runOverlay.value;
    if (
      !overlay ||
      !monitorVisible.value ||
      !auth.user ||
      isDirty.value ||
      !draft.value ||
      overlay.detail.runId !== selectedRunId.value ||
      overlay.detail.workspaceId !== workspace.currentWorkspaceId ||
      overlay.detail.workflowId !== workflowId.value ||
      overlay.detail.workflowVersionId !== null ||
      overlay.detail.snapshotRevision !== draft.value.revision
    )
      return null;
    return overlay;
  }),
);

onBeforeRouteLeave(() => confirmDiscardChanges());
onBeforeRouteUpdate((to, from) => {
  if (
    to.params.workflowId !== from.params.workflowId ||
    to.query.workspaceId !== from.query.workspaceId
  )
    return confirmDiscardChanges();
  return true;
});

async function publishCurrentDraft(): Promise<void> {
  if (
    !activeScope ||
    !draft.value ||
    !canEditCanvas.value ||
    isDirty.value ||
    publishingVersion.value
  )
    return;
  publishingVersion.value = true;
  publishNotice.value = '';
  publishError.value = '';
  try {
    const version = await publishWorkflow(
      activeScope.workspaceId,
      activeScope.workflowId,
      draft.value.revision,
    );
    if (workflow.value) {
      workflow.value = { ...workflow.value, status: 'published' };
    }
    publishedVersionSignal.value += 1;
    publishNotice.value = `已发布不可变版本 v${version.versionNumber}（Hash ${version.definitionHash.slice(0, 10)}）。`;
  } catch (cause) {
    publishError.value =
      cause instanceof ApiError ? cause.message : '发布版本失败，请先检查工作流配置。';
  } finally {
    publishingVersion.value = false;
  }
}

onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  window.addEventListener('resize', handleResize);
  window.addEventListener('keydown', handleEditorKeydown);
});
onUnmounted(() => {
  window.removeEventListener('beforeunload', beforeUnload);
  window.removeEventListener('resize', handleResize);
  window.removeEventListener('keydown', handleEditorKeydown);
  if (localBackupTimer) {
    clearTimeout(localBackupTimer);
    localBackupTimer = null;
  }
  if (viewportSyncTimer) {
    clearTimeout(viewportSyncTimer);
    viewportSyncTimer = null;
  }
  saveQueue.dispose();
});
</script>

<template>
  <main class="workflow-editor-page" :class="{ 'workflow-editor-page--mobile': isMobile }">
    <EditorToolbar
      v-if="workflow && draft"
      :workflow-name="workflow.name"
      :workflow-status="workflow.status"
      :workflow-status-label="statusLabel"
      :revision="draft.revision"
      :is-dirty="isDirty"
      :can-edit="canEditRole && !isMobile"
      :is-mobile="isMobile"
      :palette-visible="paletteVisible"
      :inspector-visible="inspectorVisible"
      :selection-count="selectionCount"
      :can-undo="canUndo"
      :can-redo="canRedo"
      :save-status="saveStatus"
      :recovery-pending="pendingRecovery !== null"
      :publishing="publishingVersion"
      @back="router.push({ name: 'workflows' })"
      @zoom-in="canvas?.zoomIn()"
      @zoom-out="canvas?.zoomOut()"
      @fit="canvas?.fit()"
      @toggle-palette="paletteVisible = !paletteVisible"
      @toggle-inspector="inspectorVisible = !inspectorVisible"
      @delete-selection="deleteSelection"
      @check-workflow="graphPanelVisible = true"
      @undo="undoEdit"
      @redo="redoEdit"
      @save-now="saveImmediately"
      @publish="publishCurrentDraft"
      @open-versions="router.push({ name: 'workflow-versions', params: { workflowId } })"
    />

    <p v-if="publishNotice" class="editor-save-feedback" role="status">{{ publishNotice }}</p>
    <p v-if="publishError" class="editor-save-feedback editor-save-feedback--error" role="alert">
      {{ publishError }}
    </p>

    <div
      v-if="workflow && draft && !loading && !error && auth.user && workspace.currentWorkspaceId"
      class="editor-run-strip"
    >
      <button
        class="editor-button editor-button--secondary"
        type="button"
        :aria-expanded="monitorVisible"
        @click="monitorVisible = !monitorVisible"
      >
        {{ monitorVisible ? '收起运行状态' : '查看运行状态' }}
      </button>
      <WorkflowRunMonitor
        v-if="monitorVisible"
        :key="monitorScope"
        :workspace-id="workspace.currentWorkspaceId"
        :workflow-id="workflowId"
        :run-id="selectedRunId"
        :draft-revision="draft.revision"
        :dirty="isDirty"
        :can-run="canEditRole && !isMobile"
        :versions-signal="publishedVersionSignal"
        @select="selectRun"
        @overlay="runOverlay = $event"
      />
    </div>

    <div v-if="isMobile" class="editor-mobile-notice" role="status">
      窄屏下画布为只读查看模式。请在桌面端完成节点编辑。
    </div>

    <LoadingState v-if="loading" message="正在加载工作流草稿…" />
    <div v-else-if="error" class="editor-feedback">
      <ErrorState :description="error" @retry="load" />
    </div>

    <section
      v-else-if="workflow && draft"
      class="editor-workspace"
      :class="{
        'editor-workspace--no-palette': !paletteVisible || isMobile,
        'editor-workspace--no-inspector': !inspectorVisible || isMobile,
        'editor-workspace--no-sidebars':
          (!paletteVisible || isMobile) && (!inspectorVisible || isMobile),
      }"
      aria-label="工作流编辑器"
    >
      <NodePalette
        v-if="paletteVisible && !isMobile"
        :can-edit="canEditCanvas"
        @add="canvas?.addAtCenter($event)"
      />
      <div class="editor-canvas-column">
        <section v-if="pendingRecovery" class="editor-recovery" role="alert">
          <h2>发现未同步的本地草稿</h2>
          <p>
            此浏览器保存了一份尚未确认同步到服务器的编辑。选择恢复本地修改，或放弃本地副本并使用服务器草稿。
          </p>
          <p class="editor-recovery__privacy">
            本地恢复副本按账号、工作空间和工作流隔离，保存在当前浏览器的未加密存储中；共享设备上的业务文本可能被本机用户读取。
          </p>
          <p v-if="recoveryError" class="editor-save-feedback__message">{{ recoveryError }}</p>
          <div class="editor-recovery__actions">
            <button
              class="editor-button"
              type="button"
              :disabled="Boolean(recoveryError)"
              @click="resolveLocalRecovery"
            >
              恢复本地修改
            </button>
            <button
              class="editor-button editor-button--secondary"
              type="button"
              @click="reloadServerDraftAndDiscardLocal"
            >
              放弃本地副本
            </button>
            <button
              class="editor-button editor-button--secondary"
              type="button"
              @click="exportLocalDraft(pendingRecovery)"
            >
              下载本地副本
            </button>
          </div>
        </section>
        <section v-else-if="saveError" class="editor-save-feedback" role="alert">
          <p class="editor-save-feedback__message">{{ saveError }}</p>
          <p v-if="backupNotice" class="editor-save-feedback__message">{{ backupNotice }}</p>
          <div class="editor-recovery__actions">
            <button
              v-if="saveStatus === 'error'"
              class="editor-button"
              type="button"
              @click="saveImmediately"
            >
              重试保存
            </button>
            <button
              v-if="saveStatus === 'conflict' || saveStatus === 'forbidden'"
              class="editor-button editor-button--secondary"
              type="button"
              @click="exportLocalDraft()"
            >
              下载本地修改
            </button>
            <button
              v-if="saveStatus === 'conflict'"
              class="editor-button editor-button--secondary"
              type="button"
              @click="reloadServerDraftAndDiscardLocal"
            >
              放弃本地修改并加载服务器版本
            </button>
          </div>
        </section>
        <p v-if="actionFeedback" class="editor-action-feedback" role="status">
          {{ actionFeedback }}
        </p>
        <p
          v-if="backupNotice && !saveError && !pendingRecovery"
          class="editor-warning"
          role="status"
        >
          {{ backupNotice }}
        </p>
        <div class="editor-local-notice" role="note">
          <span>草稿自动保存</span>
          <span
            >画布修改将在短暂停顿后写入服务器；本地恢复副本未加密，请勿在共享设备编辑敏感文本。</span
          >
        </div>
        <p v-for="warning in layoutWarnings" :key="warning" class="editor-warning" role="status">
          {{ warning }}
        </p>
        <WorkflowCanvas
          ref="canvas"
          v-model:nodes="nodes"
          v-model:edges="edges"
          v-model:viewport="viewport"
          :can-edit="canEditCanvas"
          :graph-index="graphIndex"
          @create-node="createNode"
          @nodes-remove-start="beginNodeRemoval"
          @nodes-removed="finishNodeRemoval"
          @node-drag-start="beginNodeMove"
          @node-drag-stop="finishNodeMove"
        />
        <GraphValidationPanel
          v-if="graphPanelVisible && graphValidation"
          :result="graphValidation"
          :can-edit="canEditCanvas"
          @close="graphPanelVisible = false"
          @locate="locateGraphIssue"
          @remove-edge="removeGraphEdge"
        />
      </div>
      <NodeInspector
        v-if="inspectorVisible && !isMobile"
        :workflow-id="workflow.id"
        :node="selectedNode"
        :selected-count="selectionCount"
        :edges="edges"
        :can-edit="canEditCanvas"
        :model-profile-options="modelProfileOptions"
        :dataset-options="datasetOptions"
        :workflow-inputs="draft.definition.inputs"
        :variable-analysis="variableAnalysis"
        @apply-config="applyNodeConfig"
        @update-workflow-inputs="updateWorkflowInputs"
      />
    </section>
  </main>
</template>
