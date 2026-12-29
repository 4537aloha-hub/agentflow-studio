<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import {
  getWorkflow,
  getWorkflowDraft,
  publishWorkflow,
  saveWorkflowDraft,
  updateWorkflow,
} from '@/api/content';
import type { WorkflowDraftRecord, WorkflowRecord } from '@/api/content';
import { listDatasets } from '@/api/datasets';
import { listModelProfiles } from '@/api/model-profiles';
import type { ModelProfileRecord } from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useWorkspaceStore } from '@/stores/workspaces';
import { useAuthStore } from '@/stores/auth';
import type { JsonSchema, JsonValue } from '@agentflow/shared-types';
import {
  AGENT_NODE_TYPE,
  createDefaultNodeConfig,
  END_NODE_TYPE,
  KNOWLEDGE_RETRIEVAL_NODE_TYPE,
  LLM_NODE_TYPE,
  START_NODE_TYPE,
} from '@agentflow/node-contracts';
import AppIcon from '@/components/ui/AppIcon.vue';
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
import { computeAutoLayout } from '../canvas/canvas-alignment';
import type { CanvasViewport, EditorEdge, EditorNode, PaletteNodeType } from '../canvas/types';
import EditorToolbar from '../components/EditorToolbar.vue';
import type { WorkflowWorkbenchTab } from '../components/EditorToolbar.vue';
import NodeInspector from '../components/NodeInspector.vue';
import NodePalette from '../components/NodePalette.vue';
import WorkflowCanvas from '../components/WorkflowCanvas.vue';
import GraphValidationPanel from '../components/GraphValidationPanel.vue';
import type { WorkflowCheckStatus } from '../components/GraphValidationPanel.vue';
import WorkflowVersionsModal from '../components/WorkflowVersionsModal.vue';
import WorkflowSettingsModal from '../components/WorkflowSettingsModal.vue';
import WorkflowDebugDrawer from '../components/WorkflowDebugDrawer.vue';
import WorkflowRunsTab from '../components/WorkflowRunsTab.vue';
import WorkflowAnalyticsTab from '../components/WorkflowAnalyticsTab.vue';
import { runOverlayKey } from '@/features/workflow-runs/run-overlay';
import type { RunOverlay } from '@/features/workflow-runs/run-overlay';
import { dryRunOverlayKey } from '../canvas/dry-run-overlay';
import type { DryRunOverlay } from '../canvas/dry-run-overlay';

interface WorkflowDraftRecordSnapshot {
  definition: WorkflowDefinition;
  layout: WorkflowDraftLayout;
}

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const auth = useAuthStore();
const workflowId = computed(() => String(route.params.workflowId ?? ''));
const routeWorkspaceId = computed(() =>
  typeof route.query.workspaceId === 'string' ? route.query.workspaceId : '',
);
const runOverlay = shallowRef<RunOverlay | null>(null);
const dryRunState = shallowRef<DryRunOverlay | null>(null);
const dryRunTimers: Array<ReturnType<typeof setTimeout>> = [];

function clearDryRunAnimation() {
  while (dryRunTimers.length) {
    const timer = dryRunTimers.pop();
    if (timer !== undefined) clearTimeout(timer);
  }
  dryRunState.value = null;
}

function estimateNodeLatencyMs(nodeType: string): number {
  if (nodeType.includes('llm')) return 386;
  if (nodeType.includes('agent')) return 512;
  if (nodeType.includes('knowledge')) return 184;
  if (nodeType.includes('http')) return 245;
  if (nodeType.includes('condition')) return 28;
  if (nodeType.includes('template')) return 34;
  return 18;
}

async function toggleDryRunAnimation() {
  if (dryRunState.value?.active) {
    clearDryRunAnimation();
    return;
  }
  const currentNodes = nodes.value;
  if (!currentNodes.length) return;
  if (hasConfiguredModel.value === false && workflowUsesModel.value) {
    missingModelBannerVisible.value = true;
  }
  if (isDirty.value && canEditRole.value && !pendingRecovery.value) {
    await saveImmediately();
  }
  clearDryRunAnimation();

  const currentEdges = edges.value;
  const nodeById = new Map(currentNodes.map((n) => [n.id, n]));
  const rawOutgoing = new Map<string, EditorEdge[]>();
  const rawInDegree = new Map<string, number>();
  for (const node of currentNodes) {
    rawOutgoing.set(node.id, []);
    rawInDegree.set(node.id, 0);
  }
  for (const edge of currentEdges) {
    if (nodeById.has(edge.source) && nodeById.has(edge.target)) {
      rawOutgoing.get(edge.source)!.push(edge);
      rawInDegree.set(edge.target, (rawInDegree.get(edge.target) ?? 0) + 1);
    }
  }

  // 对 Condition 互斥分支只激活一条路径：优先沿用最近一次真实运行命中的分支，否则默认走 true 分支
  const lastRunNodes = runOverlay.value?.nodes;
  const selectedOutgoing = new Map<string, EditorEdge[]>();
  for (const node of currentNodes) {
    const outs = rawOutgoing.get(node.id) ?? [];
    if (node.data.contractNode.type.includes('condition') && outs.length > 1) {
      let chosenHandle: string | null = null;
      if (lastRunNodes?.size) {
        const matched = outs.find((edge) => {
          const status = lastRunNodes.get(edge.target);
          return (
            status === 'succeeded' ||
            status === 'running' ||
            status === 'failed' ||
            status === 'waiting_approval'
          );
        });
        if (matched) chosenHandle = matched.sourceHandle ?? null;
      }
      if (chosenHandle === null) {
        const trueEdge = outs.find((edge) => edge.sourceHandle === 'true');
        chosenHandle = trueEdge ? 'true' : (outs[0]?.sourceHandle ?? null);
      }
      selectedOutgoing.set(
        node.id,
        outs.filter((edge) => (edge.sourceHandle ?? null) === chosenHandle),
      );
    } else {
      selectedOutgoing.set(node.id, outs);
    }
  }

  // 从 Start（或入度为 0 的入口节点）出发，只收集实际可达的子图，避免被跳过分支参与执行与点亮
  let roots = currentNodes.filter((n) => n.data.contractNode.type.includes('start'));
  if (!roots.length) roots = currentNodes.filter((n) => (rawInDegree.get(n.id) ?? 0) === 0);
  if (!roots.length) roots = [currentNodes[0]!];

  const reachableIds = new Set<string>();
  const bfsQueue = [...roots];
  for (const r of roots) reachableIds.add(r.id);
  while (bfsQueue.length) {
    const curr = bfsQueue.shift()!;
    for (const edge of selectedOutgoing.get(curr.id) ?? []) {
      if (!reachableIds.has(edge.target)) {
        reachableIds.add(edge.target);
        const targetNode = nodeById.get(edge.target);
        if (targetNode) bfsQueue.push(targetNode);
      }
    }
  }

  const activeEdges: EditorEdge[] = [];
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, EditorEdge[]>();
  for (const id of reachableIds) {
    inDegree.set(id, 0);
    outgoing.set(id, []);
  }
  for (const id of reachableIds) {
    for (const edge of selectedOutgoing.get(id) ?? []) {
      if (reachableIds.has(edge.target)) {
        activeEdges.push(edge);
        outgoing.get(id)!.push(edge);
        inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
      }
    }
  }

  const layers: EditorNode[][] = [];
  const visited = new Set<string>();
  let frontier = roots.filter((n) => (inDegree.get(n.id) ?? 0) === 0);
  if (!frontier.length) frontier = [...roots];

  while (frontier.length) {
    layers.push(frontier);
    const nextLayer: EditorNode[] = [];
    for (const node of frontier) visited.add(node.id);
    for (const node of frontier) {
      for (const edge of outgoing.get(node.id) ?? []) {
        const nextDeg = (inDegree.get(edge.target) ?? 1) - 1;
        inDegree.set(edge.target, nextDeg);
        if (nextDeg <= 0 && !visited.has(edge.target)) {
          const targetNode = nodeById.get(edge.target);
          if (targetNode && !nextLayer.includes(targetNode)) nextLayer.push(targetNode);
        }
      }
    }
    frontier = nextLayer;
  }

  const completedNodes = new Map<string, number>();
  const completedEdges = new Set<string>();
  let elapsed = 0;

  layers.forEach((layer, layerIndex) => {
    const startTimer = setTimeout(() => {
      const runningIds = new Set(layer.map((n) => n.id));
      const activeEdgeIds = new Set<string>();
      for (const edge of activeEdges) {
        if (runningIds.has(edge.target) && completedNodes.has(edge.source)) {
          activeEdgeIds.add(edge.id);
        }
      }
      dryRunState.value = {
        active: true,
        runningNodeIds: runningIds,
        completedNodes: new Map(completedNodes),
        activeEdgeIds,
        completedEdgeIds: new Set(completedEdges),
      };
    }, elapsed);
    dryRunTimers.push(startTimer);

    elapsed += 460;

    const finishTimer = setTimeout(() => {
      for (const node of layer) {
        const base = estimateNodeLatencyMs(node.data.contractNode.type);
        const jitter = ((node.id.charCodeAt(0) + layerIndex * 17) % 35) - 12;
        completedNodes.set(node.id, Math.max(12, base + jitter));
      }
      const nextActiveEdges = new Set<string>();
      for (const edge of activeEdges) {
        if (completedNodes.has(edge.source) && completedNodes.has(edge.target)) {
          completedEdges.add(edge.id);
        } else if (completedNodes.has(edge.source)) {
          nextActiveEdges.add(edge.id);
        }
      }
      dryRunState.value = {
        active: layerIndex < layers.length - 1,
        runningNodeIds: new Set(),
        completedNodes: new Map(completedNodes),
        activeEdgeIds: nextActiveEdges,
        completedEdgeIds: new Set(completedEdges),
      };
    }, elapsed);
    dryRunTimers.push(finishTimer);

    elapsed += 120;
  });

  const resetTimer = setTimeout(() => {
    dryRunState.value = null;
  }, elapsed + 3600);
  dryRunTimers.push(resetTimer);
}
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
const checkStatus = ref<WorkflowCheckStatus>('idle');
const checkStepIndex = ref(0);
let checkTimers: ReturnType<typeof setTimeout>[] = [];

const checkCardRightOffset = computed(() => {
  if (selectedNode.value && !isMobile.value) return 372;
  return 16;
});

function clearCheckTimers() {
  for (const timer of checkTimers) clearTimeout(timer);
  checkTimers = [];
}

function closeWorkflowCheck() {
  clearCheckTimers();
  checkStatus.value = 'idle';
  checkStepIndex.value = 0;
}

function resolveCheckResult() {
  const result = graphValidation.value;
  if (!result) {
    checkStatus.value = 'idle';
    return;
  }
  checkStatus.value = result.valid && result.issues.length === 0 ? 'passed' : 'issues';
}

function startWorkflowCheck(): Promise<WorkflowCheckStatus> {
  if (checkStatus.value === 'checking') {
    return Promise.resolve('checking');
  }
  clearCheckTimers();
  if (import.meta.env.MODE === 'test') {
    checkStepIndex.value = 3;
    resolveCheckResult();
    return Promise.resolve(checkStatus.value);
  }
  checkStatus.value = 'checking';
  checkStepIndex.value = 0;
  return new Promise<WorkflowCheckStatus>((resolve) => {
    checkTimers.push(
      setTimeout(() => {
        if (checkStatus.value === 'checking') checkStepIndex.value = 1;
      }, 180),
      setTimeout(() => {
        if (checkStatus.value === 'checking') checkStepIndex.value = 2;
      }, 380),
      setTimeout(() => {
        if (checkStatus.value === 'checking') checkStepIndex.value = 3;
      }, 560),
      setTimeout(() => {
        if (checkStatus.value === 'checking') {
          resolveCheckResult();
          resolve(checkStatus.value);
        } else {
          resolve(checkStatus.value);
        }
      }, 660),
    );
  });
}
const templateGuideDismissed = ref(false);
const activeTab = ref<WorkflowWorkbenchTab>(
  route.query.tab === 'runs' || route.query.tab === 'analytics' ? route.query.tab : 'canvas',
);
const debugDrawerOpen = ref(false);
const versionsModalOpen = ref(false);
const settingsModalOpen = ref(false);
const focusedRunId = ref<string>(typeof route.query.runId === 'string' ? route.query.runId : '');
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

const canEditRole = computed(
  () =>
    ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? '') &&
    workflow.value?.status !== 'archived' &&
    workflow.value?.application.archivedAt == null,
);
const canEditCanvas = computed(
  () => canEditRole.value && !isMobile.value && pendingRecovery.value === null,
);
const hasBusinessNodes = computed(() =>
  nodes.value.some(
    (node) =>
      node.data.contractNode.type !== START_NODE_TYPE &&
      node.data.contractNode.type !== END_NODE_TYPE,
  ),
);
const showTemplateGuide = computed(
  () =>
    !loading.value &&
    Boolean(workflow.value && draft.value) &&
    canEditCanvas.value &&
    !templateGuideDismissed.value &&
    !hasBusinessNodes.value,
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
const workspaceModelProfiles = ref<ModelProfileRecord[]>([]);
const modelProfileOptions = computed(() => {
  const options: Array<{ value: string; label: string }> = [];
  const seen = new Set<string>();
  const defaultProfile = workspaceModelProfiles.value.find(
    (item) => item.enabled !== false && item.isDefault,
  );
  if (defaultProfile) {
    options.push({
      value: 'default',
      label: `工作空间默认：${defaultProfile.name}（${defaultProfile.model}）`,
    });
    seen.add('default');
  }
  for (const item of workspaceModelProfiles.value) {
    if (item.enabled === false) continue;
    const key = item.profileKey.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    options.push({
      value: key,
      label: `${item.name}（${item.model}）${item.isDefault ? ' · 默认' : ''}`,
    });
  }
  for (const node of nodes.value) {
    const config = node.data.config;
    if (
      typeof config === 'object' &&
      config !== null &&
      !Array.isArray(config) &&
      typeof config.modelProfileId === 'string' &&
      config.modelProfileId.trim() &&
      !seen.has(config.modelProfileId.trim())
    ) {
      const id = config.modelProfileId.trim();
      seen.add(id);
      options.push({ value: id, label: id });
    }
  }
  return options;
});
const datasetOptions = ref<Array<{ id: string; name: string; documentCount: number }>>([]);
const publishingVersion = ref(false);
const publishNotice = ref('');
const publishError = ref('');
const hasConfiguredModel = ref<boolean | null>(null);
const missingModelBannerVisible = ref(false);

const workflowUsesModel = computed(() =>
  nodes.value.some(
    (node) => node.data.nodeType === LLM_NODE_TYPE || node.data.nodeType === AGENT_NODE_TYPE,
  ),
);

watch(
  () => workspace.currentWorkspaceId,
  async (wsId) => {
    missingModelBannerVisible.value = false;
    if (!wsId) {
      hasConfiguredModel.value = null;
      workspaceModelProfiles.value = [];
      return;
    }
    try {
      const profiles = await listModelProfiles(wsId);
      workspaceModelProfiles.value = profiles.items;
      hasConfiguredModel.value = profiles.items.some((item) => item.enabled !== false);
    } catch {
      workspaceModelProfiles.value = [];
      hasConfiguredModel.value = null;
    }
  },
  { immediate: true },
);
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

const AUTO_SAVE_STORAGE_KEY = 'agentflow:autosave-interval-sec';
const DEFAULT_AUTO_SAVE_INTERVAL_SEC = 10;

function loadAutoSaveIntervalSec(): number {
  try {
    const raw = window.localStorage.getItem(AUTO_SAVE_STORAGE_KEY);
    if (raw === null) return DEFAULT_AUTO_SAVE_INTERVAL_SEC;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_AUTO_SAVE_INTERVAL_SEC;
    const rounded = Math.round(parsed);
    if (rounded <= 0) return 0;
    return Math.min(300, Math.max(3, rounded));
  } catch {
    return DEFAULT_AUTO_SAVE_INTERVAL_SEC;
  }
}

const autoSaveIntervalSec = ref<number>(loadAutoSaveIntervalSec());
const lastSavedAt = ref<number | null>(null);
const nextAutoSaveAt = ref<number | null>(null);

function setAutoSaveIntervalSec(nextSec: number): void {
  const normalized = nextSec <= 0 ? 0 : Math.min(300, Math.max(3, Math.round(nextSec)));
  autoSaveIntervalSec.value = normalized;
  try {
    window.localStorage.setItem(AUTO_SAVE_STORAGE_KEY, String(normalized));
  } catch {
    // 忽略本地存储写入受限
  }
  saveQueue.setIntervalMs(normalized * 1000);
}

const saveQueue = new DraftSaveQueue<WorkflowDraftRecordSnapshot, WorkflowDraftRecord>({
  debounceMs: autoSaveIntervalSec.value * 1000,
  mode: 'throttle',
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
  onNextScheduleChange: (nextFlushAt) => {
    nextAutoSaveAt.value = nextFlushAt;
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
  lastSavedAt.value = Date.now();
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
      return '工作流已被其他协作者更新，本地修改已保留，请刷新或导出副本后再继续。';
    if (cause.status === 401) return '登录状态已过期，请重新登录后再保存。';
    if (cause.status === 403) return '当前账号暂无编辑权限，无法保存改动。';
    if (cause.status === 422 || cause.status === 400)
      return '部分节点或连线配置尚未填写完整，暂无法保存。';
    if (cause.status >= 400 && cause.status < 500)
      return '当前内容暂无法保存到服务器，请检查节点配置后重试。';
  }
  return '网络连接不稳定或服务暂不可用，本地改动已暂存，请稍后重试。';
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
    saveError.value = '当前部分节点或连线配置不完整，暂无法保存。';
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

async function saveImmediately(): Promise<boolean> {
  if (!canEditRole.value || pendingRecovery.value || saveStatus.value === 'saving') return false;
  if (!isDirty.value && saveStatus.value === 'saved') return true;
  const snapshot = parseSnapshot(serializedState.value);
  if (!snapshot) return false;
  const request = makeSaveRequest(snapshot);
  if (!request) return false;
  persistLocalSnapshot(snapshot, conflictBaseRevision ?? draft.value?.revision ?? 1);
  saveQueue.schedule(request);
  if (saveStatus.value === 'error') {
    saveQueue.retry();
  }
  await saveQueue.flush();
  return !isDirty.value && saveStatus.value !== 'error';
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
  const { confirm } = useConfirm();
  const ok = await confirm({
    title: '放弃本地修改',
    message: '放弃当前本地修改并重新加载服务器草稿？此操作不能撤销。',
    type: 'danger',
    confirmText: '放弃并重载',
    cancelText: '取消',
  });
  if (!ok) return;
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
  clearCheckTimers();
  checkStatus.value = 'idle';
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
    templateGuideDismissed.value = false;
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
    void nextTick(() => {
      if (typeof canvas.value?.resetAutoFocus === 'function') {
        canvas.value.resetAutoFocus();
      }
    });
  } catch (cause) {
    if (currentRequest === requestId) {
      if (
        cause instanceof ApiError &&
        cause.status === 404 &&
        cause.code === 'WORKFLOW_NOT_FOUND'
      ) {
        suppressStateEffects = false;
        void router.replace({ name: 'dashboard' });
        return;
      }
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

function deleteNodeById(nodeId: string) {
  if (!canEditCanvas.value) return;
  history.beginGroup();
  nodes.value = nodes.value.filter((node) => node.id !== nodeId);
  edges.value = edges.value.filter((edge) => edge.source !== nodeId && edge.target !== nodeId);
  unmappedEdges.value = unmappedEdges.value.filter(
    (edge) => edge.source !== nodeId && edge.target !== nodeId,
  );
  history.commitGroup();
  historyVersion.value += 1;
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
  if (checkStatus.value === 'passed' || checkStatus.value === 'issues') {
    void nextTick(() => resolveCheckResult());
  }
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

function autoArrangeLayout(): void {
  if (!canEditCanvas.value || !nodes.value.length) return;
  const positions = computeAutoLayout(nodes.value, edges.value);
  history.beginGroup();
  if (typeof canvas.value?.triggerAutoArrangeTransition === 'function') {
    canvas.value.triggerAutoArrangeTransition();
  }
  nodes.value = nodes.value.map((node) => {
    const nextPos = positions[node.id];
    if (!nextPos) return node;
    return { ...node, position: nextPos };
  });
  void nextTick(() => {
    history.commitGroup();
    historyVersion.value += 1;
    if (typeof canvas.value?.focusNodesInSafeArea === 'function') {
      void canvas.value.focusNodesInSafeArea({ duration: 280 }, true);
    }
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
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 's' &&
    !event.shiftKey &&
    !event.altKey
  ) {
    event.preventDefault();
    if (
      canEditRole.value &&
      !pendingRecovery.value &&
      !isMobile.value &&
      saveStatus.value !== 'saving'
    ) {
      void saveImmediately();
    }
    return;
  }
  if (
    event.key === 'Escape' &&
    checkStatus.value !== 'idle' &&
    !versionsModalOpen.value &&
    !settingsModalOpen.value
  ) {
    event.preventDefault();
    closeWorkflowCheck();
    return;
  }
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

function handleCanvasNodesInitialized(): void {
  // 自动聚焦由 WorkflowCanvasSurface 内部双重就绪信号驱动
}

function handleViewportAutoFocused(): void {
  if (
    !isDirty.value &&
    pendingRecovery.value === null &&
    !movingNodes.value &&
    mutationSequence === 0 &&
    draft.value
  ) {
    baseline.value = snapshotState();
  }
}

async function confirmDiscardChanges(): Promise<boolean> {
  // 顶栏已保存且无本地冲突/待恢复副本时，直接放行返回
  if (!isDirty.value && pendingRecovery.value === null && saveStatus.value === 'saved') {
    return true;
  }
  if (!hasUnsavedWork.value) return true;
  const { confirm } = useConfirm();
  const confirmed = await confirm({
    title: '离开当前画布',
    message: '当前草稿尚未全部保存完成。浏览器本地恢复副本会尽力保留未同步修改，确定离开吗？',
    type: 'warning',
    confirmText: '确定离开',
    cancelText: '继续编辑',
  });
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
    if (previousWorkspaceId && workspaceId !== previousWorkspaceId && hasUnsavedWork.value) {
      void confirmDiscardChanges().then((allowed) => {
        if (!allowed) {
          revertingWorkspaceSelection = true;
          workspace.select(previousWorkspaceId);
          return;
        }
        void load();
      });
      return;
    }
    void load();
  },
  { immediate: true },
);

provide(
  dryRunOverlayKey,
  computed(() => dryRunState.value),
);

provide(
  runOverlayKey,
  computed(() => {
    const overlay = runOverlay.value;
    if (
      !overlay ||
      !auth.user ||
      isDirty.value ||
      !draft.value ||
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

async function renameWorkflow(nextName: string): Promise<void> {
  if (!activeScope || !workflow.value || !canEditRole.value) return;
  try {
    const updated = await updateWorkflow(activeScope.workspaceId, activeScope.workflowId, {
      name: nextName,
    });
    workflow.value = { ...workflow.value, name: updated.name };
  } catch {
    actionFeedback.value = '工作流重命名失败，请稍后重试。';
  }
}

function clearSelection() {
  nodes.value = nodes.value.map((node) => (node.selected ? { ...node, selected: false } : node));
}

function switchWorkbenchTab(tab: WorkflowWorkbenchTab) {
  activeTab.value = tab;
  if (tab !== 'canvas') {
    debugDrawerOpen.value = false;
    versionsModalOpen.value = false;
    settingsModalOpen.value = false;
    closeWorkflowCheck();
  }
}

async function openDebugRun() {
  if (activeTab.value !== 'canvas') {
    activeTab.value = 'canvas';
  }
  if (hasConfiguredModel.value === false && workflowUsesModel.value) {
    missingModelBannerVisible.value = true;
  }
  if (isDirty.value && canEditRole.value && !pendingRecovery.value) {
    await saveImmediately();
  }
  versionsModalOpen.value = false;
  settingsModalOpen.value = false;
  debugDrawerOpen.value = true;
}

function openVersionsModal() {
  const next = !versionsModalOpen.value;
  versionsModalOpen.value = next;
  if (next) {
    settingsModalOpen.value = false;
    debugDrawerOpen.value = false;
  }
}

function openSettingsModal() {
  const next = !settingsModalOpen.value;
  settingsModalOpen.value = next;
  if (next) {
    versionsModalOpen.value = false;
    debugDrawerOpen.value = false;
  }
}

function exportCurrentJson() {
  if (!currentDefinition.value || !draft.value) return;
  const blob = new Blob([JSON.stringify(currentDefinition.value, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${workflow.value?.name || workflowId.value}-r${draft.value.revision}.json`;
  a.click();
  URL.revokeObjectURL(url);
  actionFeedback.value = '已导出配置';
  setTimeout(() => {
    if (actionFeedback.value === '已导出配置') actionFeedback.value = '';
  }, 2400);
}

function inspectRunInHistory(runId: string) {
  focusedRunId.value = runId;
  activeTab.value = 'runs';
  debugDrawerOpen.value = false;
  versionsModalOpen.value = false;
  settingsModalOpen.value = false;
}

async function saveWorkflowDescription(nextDesc: string): Promise<void> {
  if (!activeScope || !workflow.value || !canEditRole.value) return;
  try {
    const updated = await updateWorkflow(activeScope.workspaceId, activeScope.workflowId, {
      description: nextDesc || null,
    });
    workflow.value = { ...workflow.value, description: updated.description };
  } catch {
    actionFeedback.value = '工作流描述保存失败。';
  }
}

function importWorkflowDefinition(definition: WorkflowDefinition): void {
  if (!canEditCanvas.value || !draft.value) return;
  applySnapshot({
    definition,
    layout: canvasToWorkflowLayout(nodes.value, viewport.value),
  });
  actionFeedback.value = '已导入工作流定义，正在自动保存…';
  handlePersistentMutation();
  void nextTick(() => canvas.value?.fit());
}

watch(selectedNode, (node) => {
  if (node) {
    versionsModalOpen.value = false;
    settingsModalOpen.value = false;
  }
});

function dismissTemplateGuide() {
  templateGuideDismissed.value = true;
}

function applyQuickTemplate(template: 'blank' | 'agent' | 'rag') {
  if (!canEditCanvas.value || !draft.value) return;
  templateGuideDismissed.value = true;
  if (template === 'blank') {
    if (nodes.value.length === 0) {
      createNode(START_NODE_TYPE, { x: 180, y: 200 });
      void nextTick(() => canvas.value?.fit());
    }
    return;
  }

  const wfId = workflowId.value;
  const startConfig = {
    ...(createDefaultNodeConfig(START_NODE_TYPE) as Record<string, JsonValue>),
    name: 'Start',
    summary: '接收用户问题',
  };

  if (template === 'agent') {
    const agentConfig = {
      ...(createDefaultNodeConfig(AGENT_NODE_TYPE) as Record<string, JsonValue>),
      name: '问答 Agent',
      summary: '单轮对话推理与工具调用',
      prompt: '{{start.output.question}}',
    };
    const endConfig = {
      ...(createDefaultNodeConfig(END_NODE_TYPE) as Record<string, JsonValue>),
      name: 'End',
      summary: '输出回答',
      resultTemplate: '{{agent.output.text}}',
    };
    applySnapshot({
      definition: {
        schemaVersion: '1.0',
        workflowId: wfId,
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
        settings: draft.value.definition.settings,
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
    });
    actionFeedback.value = '已生成「单轮问答 Agent」模板，点击任意节点可配置参数。';
    handlePersistentMutation();
    void nextTick(() => canvas.value?.fit());
    return;
  }

  const knowledgeConfig = {
    ...(createDefaultNodeConfig(KNOWLEDGE_RETRIEVAL_NODE_TYPE) as Record<string, JsonValue>),
    name: '知识检索',
    summary: '语义召回知识库切片',
    query: '{{start.output.question}}',
  };
  const llmConfig = {
    ...(createDefaultNodeConfig(LLM_NODE_TYPE) as Record<string, JsonValue>),
    name: 'RAG 回答生成',
    summary: '基于检索上下文作答',
    systemPrompt: '请仅依据提供的检索证据作答，禁止编造文档内容；证据不足时直接说明。',
    prompt: '问题：{{start.output.question}}\n\n{{knowledge.output.context}}',
  };
  const endConfig = {
    ...(createDefaultNodeConfig(END_NODE_TYPE) as Record<string, JsonValue>),
    name: 'End',
    summary: '输出回答',
    resultTemplate: '{{llm.output.text}}',
  };
  applySnapshot({
    definition: {
      schemaVersion: '1.0',
      workflowId: wfId,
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
      settings: draft.value.definition.settings,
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
  });
  actionFeedback.value = '已生成「知识库检索 + LLM」模板，请在知识检索节点中选择目标知识库。';
  handlePersistentMutation();
  void nextTick(() => canvas.value?.fit());
}

async function publishCurrentDraft(): Promise<void> {
  if (!activeScope || !draft.value || !canEditCanvas.value || publishingVersion.value) return;
  if (hasConfiguredModel.value === false && workflowUsesModel.value) {
    missingModelBannerVisible.value = true;
    publishError.value = '当前工作空间尚未配置模型，请先添加模型配置后再发布。';
    return;
  }
  publishingVersion.value = true;
  publishNotice.value = '';
  publishError.value = '';
  try {
    // 1. 先落盘再校验，确保发布版本快照与当前画面一致
    if (isDirty.value || saveStatus.value === 'saving' || saveStatus.value === 'error') {
      const saved = await saveImmediately();
      if (!saved || isDirty.value || saveStatus.value === 'error') {
        publishError.value = '请先保存当前修改后再发布。';
        return;
      }
    }

    // 2. 前置执行工作流检查（与右上角检查浮窗共用同一套校验函数）
    const outcome = await startWorkflowCheck();
    if (outcome === 'idle' || outcome === 'checking') {
      return;
    }

    const result = graphValidation.value;
    const errors = result?.issues.filter((item) => item.severity === 'error') ?? [];
    const warnings = result?.issues.filter((item) => item.severity === 'warning') ?? [];

    if (errors.length > 0) {
      publishError.value = '请先处理检查发现的问题后再发布';
      return;
    }

    if (warnings.length > 0) {
      const { confirm } = useConfirm();
      const confirmed = await confirm({
        title: '确认继续发布',
        message: `工作流检查发现 ${warnings.length} 处风险提示，是否仍要继续发布？`,
        type: 'warning',
        confirmText: '继续发布',
        cancelText: '返回修改',
      });
      if (!confirmed) return;
    }

    // 3. 提交发布
    const version = await publishWorkflow(
      activeScope.workspaceId,
      activeScope.workflowId,
      draft.value.revision,
    );
    if (workflow.value) {
      workflow.value = { ...workflow.value, status: 'published' };
    }
    publishedVersionSignal.value += 1;
    if (checkStatus.value === 'passed') {
      closeWorkflowCheck();
    }
    publishNotice.value = `已发布为 v${version.versionNumber}`;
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
  clearDryRunAnimation();
  clearCheckTimers();
  saveQueue.dispose();
});
</script>

<template>
  <main
    class="workflow-editor-page spatial-canvas-fullscreen"
    :class="{ 'workflow-editor-page--mobile': isMobile }"
  >
    <LoadingState v-if="loading" message="正在加载工作流草稿…" />
    <div v-else-if="error" class="editor-feedback">
      <ErrorState :description="error" @retry="load" />
    </div>

    <template v-else-if="workflow && draft">
      <!-- 工作流专属上下文顶栏（编排画布 | 运行记录 | 效果分析） -->
      <EditorToolbar
        :workflow-name="workflow.name"
        :workflow-status="workflow.status"
        :workflow-status-label="statusLabel"
        :revision="draft.revision"
        :active-tab="activeTab"
        :zoom="viewport.zoom"
        :is-dirty="isDirty"
        :can-edit="canEditRole && !isMobile"
        :is-mobile="isMobile"
        :palette-visible="paletteVisible"
        :versions-modal-open="versionsModalOpen"
        :settings-modal-open="settingsModalOpen"
        :selection-count="selectionCount"
        :can-undo="canUndo"
        :can-redo="canRedo"
        :save-status="saveStatus"
        :save-error="saveError"
        :recovery-pending="pendingRecovery !== null"
        :publishing="publishingVersion"
        :dry-running="Boolean(dryRunState?.active)"
        :checking-workflow="checkStatus === 'checking'"
        :has-nodes="nodes.length > 0"
        @back="router.push({ name: 'dashboard' })"
        @rename="renameWorkflow"
        @change-tab="switchWorkbenchTab"
        @toggle-palette="paletteVisible = !paletteVisible"
        @delete-selection="deleteSelection"
        @check-workflow="startWorkflowCheck"
        @open-settings="openSettingsModal"
        @dry-run="openDebugRun"
        @undo="undoEdit"
        @redo="redoEdit"
        @publish="publishCurrentDraft"
        @open-versions="openVersionsModal"
        @export-json="exportCurrentJson"
        @save-now="saveImmediately"
      />

      <!-- 子视图 A：全屏无界点阵编排画布（v-show 保活，切换子 Tab 不销毁重建） -->
      <div v-show="activeTab === 'canvas'" class="canvas-tab-keepalive">
        <div class="fullscreen-canvas-stage" aria-label="工作流编辑器">
          <WorkflowCanvas
            ref="canvas"
            v-model:nodes="nodes"
            v-model:edges="edges"
            v-model:viewport="viewport"
            :can-edit="canEditCanvas"
            :graph-index="graphIndex"
            :palette-visible="paletteVisible && !isMobile"
            :right-drawer-visible="Boolean(selectedNode)"
            :auto-focus-ready="!loading && activeTab === 'canvas'"
            @create-node="createNode"
            @nodes-remove-start="beginNodeRemoval"
            @nodes-removed="finishNodeRemoval"
            @node-drag-start="beginNodeMove"
            @node-drag-stop="finishNodeMove"
            @nodes-initialized="handleCanvasNodesInitialized"
            @viewport-auto-focused="handleViewportAutoFocused"
            @auto-layout="autoArrangeLayout"
          />
        </div>

        <!-- 顶部胶囊正下方悬浮微型提示条 -->
        <div class="floating-alerts-stack">
          <div v-if="isMobile" class="editor-floating-banner" role="status">
            窄屏下画布为只读查看模式。请在桌面端完成节点编辑。
          </div>
          <div v-if="pendingRecovery" class="editor-floating-banner-wrap">
            <section
              class="editor-floating-banner editor-floating-banner--recovery"
              role="alert"
            >
              <span class="editor-floating-banner__dot" aria-hidden="true" />
              <span class="editor-floating-banner__text">发现未同步的本地草稿</span>
              <span v-if="recoveryError" class="editor-save-feedback__message">{{
                recoveryError
              }}</span>
              <div class="editor-recovery__actions editor-floating-banner__actions">
                <button
                  class="editor-micro-pill editor-micro-pill--primary"
                  type="button"
                  :disabled="Boolean(recoveryError)"
                  @click="resolveLocalRecovery"
                >
                  恢复本地修改
                </button>
                <button
                  class="editor-micro-pill"
                  type="button"
                  @click="reloadServerDraftAndDiscardLocal"
                >
                  放弃
                </button>
                <button
                  class="editor-micro-pill"
                  type="button"
                  @click="exportLocalDraft(pendingRecovery)"
                >
                  下载
                </button>
              </div>
            </section>
          </div>
          <section
            v-else-if="saveError"
            class="editor-floating-banner editor-floating-banner--danger"
            role="alert"
          >
            <span>{{ saveError }}</span>
            <div class="editor-recovery__actions editor-floating-banner__actions">
              <button
                v-if="saveStatus === 'error'"
                class="editor-micro-pill editor-micro-pill--primary"
                type="button"
                @click="saveImmediately"
              >
                重试保存
              </button>
              <button
                v-if="saveStatus === 'conflict' || saveStatus === 'forbidden'"
                class="editor-micro-pill"
                type="button"
                @click="exportLocalDraft()"
              >
                下载
              </button>
              <button
                v-if="saveStatus === 'conflict'"
                class="editor-micro-pill"
                type="button"
                @click="reloadServerDraftAndDiscardLocal"
              >
                加载服务器版本
              </button>
            </div>
          </section>
          <div
            v-if="missingModelBannerVisible && hasConfiguredModel === false && workflowUsesModel"
            class="editor-floating-banner editor-floating-banner--model-guide"
            role="status"
          >
            <span>当前工作空间尚未配置可用模型，真实运行前请先添加模型供应商。</span>
            <button
              type="button"
              class="editor-model-guide-cta"
              @click="router.push({ name: 'models' })"
            >
              前往配置模型
            </button>
            <button
              type="button"
              class="editor-model-guide-close"
              aria-label="关闭提示"
              @click="missingModelBannerVisible = false"
            >
              <AppIcon name="x" :size="14" />
            </button>
          </div>
          <div v-if="publishNotice" class="editor-floating-banner" role="status">
            {{ publishNotice }}
          </div>
          <div
            v-if="publishError"
            class="editor-floating-banner editor-floating-banner--danger"
            role="alert"
          >
            {{ publishError }}
          </div>
          <div v-if="actionFeedback" class="editor-floating-banner" role="status">
            {{ actionFeedback }}
          </div>
          <div
            v-if="backupNotice && !saveError && !pendingRecovery"
            class="editor-floating-banner"
            role="status"
          >
            {{ backupNotice }}
          </div>
          <div
            v-for="warning in layoutWarnings"
            :key="warning"
            class="editor-floating-banner"
            role="status"
          >
            {{ warning }}
          </div>
        </div>

        <!-- 左侧悬浮积木舱 -->
        <NodePalette
          v-if="paletteVisible && !isMobile"
          :can-edit="canEditCanvas"
          @add="canvas?.addAtCenter($event)"
        />

        <!-- 空画布三选一模板引导卡 -->
        <Transition name="inspector-slide">
          <section
            v-if="showTemplateGuide"
            class="canvas-template-guide"
            aria-label="快速搭建工作流模板引导"
          >
            <div class="canvas-template-guide__head">
              <div>
                <h2>快速搭建工作流</h2>
                <p>选一个起点开始编排</p>
              </div>
              <button
                type="button"
                class="canvas-template-guide__close"
                aria-label="关闭模板引导"
                @click="dismissTemplateGuide"
              >
                <AppIcon name="x" :size="15" />
              </button>
            </div>
            <div class="canvas-template-guide__grid">
              <button
                type="button"
                class="template-choice-card"
                @click="applyQuickTemplate('blank')"
              >
                <div class="template-choice-card__top">
                  <span class="template-choice-badge is-blank">
                    <AppIcon name="canvas" :size="18" />
                  </span>
                </div>
                <strong class="template-choice-card__title">空白画布</strong>
                <p class="template-choice-card__desc">从零拖入节点与连线</p>
                <div class="template-chain is-blank">+ 自由添加节点</div>
              </button>

              <button
                type="button"
                class="template-choice-card"
                @click="applyQuickTemplate('agent')"
              >
                <div class="template-choice-card__top">
                  <span class="template-choice-badge is-agent">
                    <AppIcon name="agent" :size="18" />
                  </span>
                  <span class="template-recommend-pill">推荐</span>
                </div>
                <strong class="template-choice-card__title">单轮问答 Agent</strong>
                <p class="template-choice-card__desc">接入模型与工具直接对话</p>
                <div class="template-chain">
                  <span class="chain-node"><i class="dot is-green" />Start</span>
                  <span class="chain-arrow" aria-hidden="true">›</span>
                  <span class="chain-node"><i class="dot is-violet" />Agent</span>
                  <span class="chain-arrow" aria-hidden="true">›</span>
                  <span class="chain-node"><i class="dot is-rose" />End</span>
                </div>
              </button>

              <button type="button" class="template-choice-card" @click="applyQuickTemplate('rag')">
                <div class="template-choice-card__top">
                  <span class="template-choice-badge is-rag">
                    <AppIcon name="knowledge" :size="18" />
                  </span>
                </div>
                <strong class="template-choice-card__title">知识库问答</strong>
                <p class="template-choice-card__desc">检索文档后由模型回答</p>
                <div class="template-chain">
                  <span class="chain-node"><i class="dot is-green" />Start</span>
                  <span class="chain-arrow" aria-hidden="true">›</span>
                  <span class="chain-node"><i class="dot is-teal" />检索</span>
                  <span class="chain-arrow" aria-hidden="true">›</span>
                  <span class="chain-node"><i class="dot is-violet" />LLM</span>
                  <span class="chain-arrow" aria-hidden="true">›</span>
                  <span class="chain-node"><i class="dot is-rose" />End</span>
                </div>
              </button>
            </div>
          </section>
        </Transition>

        <!-- 右侧悬浮检视器：点击节点时滑出 -->
        <Transition name="inspector-slide">
          <div v-if="selectedNode && !isMobile" class="floating-inspector-dock">
            <NodeInspector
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
              @close="clearSelection"
              @delete-node="deleteNodeById"
            />
          </div>
        </Transition>

        <!-- 常驻可拖动悬浮 Agent 调试球与展开对话卡 -->
        <WorkflowDebugDrawer
          v-if="workspace.currentWorkspaceId"
          v-model:open="debugDrawerOpen"
          :workspace-id="workspace.currentWorkspaceId"
          :workflow-id="workflowId"
          :draft-revision="draft.revision"
          :is-dirty="isDirty"
          :can-run="canEditRole && !isMobile"
          :workflow-inputs="draft.definition.inputs"
          @close="debugDrawerOpen = false"
          @overlay="
            (val) => {
              if (val && dryRunState) clearDryRunAnimation();
              runOverlay = val;
            }
          "
          @trigger-dry-run="toggleDryRunAnimation"
          @open-run-history="inspectRunInHistory"
        />

        <Transition name="check-pop">
          <GraphValidationPanel
            v-if="checkStatus !== 'idle' && graphValidation"
            :result="graphValidation"
            :status="checkStatus"
            :step-index="checkStepIndex"
            :node-count="nodes.length"
            :nodes="nodes"
            :right-offset-px="checkCardRightOffset"
            :can-edit="canEditCanvas"
            @close="closeWorkflowCheck"
            @recheck="startWorkflowCheck"
            @locate="locateGraphIssue"
            @remove-edge="removeGraphEdge"
          />
        </Transition>
      </div>

      <!-- 子视图 B：当前工作流运行记录（输入/输出对比 + 节点耗时瀑布图） -->
      <section
        v-if="activeTab === 'runs' && workspace.currentWorkspaceId"
        class="workbench-subview-container"
        aria-label="工作流运行记录"
      >
        <div class="workbench-subview-inner">
          <WorkflowRunsTab
            :workspace-id="workspace.currentWorkspaceId"
            :workflow-id="workflowId"
            :initial-run-id="focusedRunId || undefined"
          />
        </div>
      </section>

      <!-- 子视图 C：当前工作流效果分析（4 项 KPI + Top 慢节点 + 高频异常定位） -->
      <section
        v-else-if="activeTab === 'analytics' && workspace.currentWorkspaceId"
        class="workbench-subview-container"
        aria-label="工作流效果分析"
      >
        <div class="workbench-subview-inner">
          <WorkflowAnalyticsTab
            :workspace-id="workspace.currentWorkspaceId"
            :workflow-id="workflowId"
            @inspect-run="inspectRunInHistory"
          />
        </div>
      </section>

      <!-- 居中弹窗：版本历史 -->
      <WorkflowVersionsModal
        v-if="workspace.currentWorkspaceId"
        :open="versionsModalOpen"
        :workspace-id="workspace.currentWorkspaceId"
        :workflow-id="workflowId"
        :draft-revision="draft.revision"
        :is-dirty="isDirty"
        :can-edit="canEditCanvas"
        @close="versionsModalOpen = false"
        @restored="load"
      />

      <!-- 居中弹窗：工作流设置（自动保存频率、描述、JSON 导入） -->
      <WorkflowSettingsModal
        :open="settingsModalOpen"
        :workflow-id="workflowId"
        :workflow-description="workflow.description"
        :is-dirty="isDirty"
        :can-edit="canEditCanvas"
        :save-status="saveStatus"
        :recovery-pending="pendingRecovery !== null"
        :auto-save-interval-sec="autoSaveIntervalSec"
        :next-auto-save-at="nextAutoSaveAt"
        @close="settingsModalOpen = false"
        @update-auto-save-interval="setAutoSaveIntervalSec"
        @save-description="saveWorkflowDescription"
        @import-definition="importWorkflowDefinition"
      />
    </template>
  </main>
</template>

<style scoped>
.canvas-template-guide {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 28;
  width: min(740px, calc(100vw - 48px));
  padding: 24px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.95);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 12px 32px -8px rgba(24, 24, 27, 0.09);
}

.canvas-template-guide__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 16px;
}

.canvas-template-guide__head h2 {
  margin: 0;
  color: #18181b;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.canvas-template-guide__head p {
  margin: 4px 0 0;
  color: #71717a;
  font-size: 13px;
}

.canvas-template-guide__close {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #a1a1aa;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.canvas-template-guide__close:hover {
  background: #f4f4f5;
  color: #3f3f46;
}

.canvas-template-guide__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.template-choice-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  height: 100%;
  padding: 16px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  border-radius: 16px;
  background: #ffffff;
  cursor: pointer;
  transition:
    transform 150ms ease,
    border-color 150ms ease,
    background-color 150ms ease,
    box-shadow 150ms ease;
}

.template-choice-card:hover {
  transform: translateY(-2px);
  border-color: #c4b5fd;
  background: rgba(245, 243, 255, 0.2);
  box-shadow: 0 6px 16px -4px rgba(24, 24, 27, 0.06);
}

.template-choice-card:active {
  transform: translateY(0);
}

.template-choice-card__top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}

.template-choice-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
}

.template-choice-badge.is-blank {
  background: #f4f4f5;
  color: #52525b;
}

.template-choice-badge.is-agent {
  background: rgba(237, 233, 254, 0.85);
  color: #7c3aed;
}

.template-choice-badge.is-rag {
  background: #f0fdfa;
  color: #0d9488;
}

.template-recommend-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f5f3ff;
  color: #7c3aed;
  font-size: 11px;
  font-weight: 500;
}

.template-choice-card__title {
  color: #18181b;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.3;
}

.template-choice-card__desc {
  width: 100%;
  margin: 5px 0 0;
  color: #71717a;
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.template-chain {
  width: 100%;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid #f4f4f5;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: #71717a;
  white-space: nowrap;
  overflow: hidden;
}

.template-chain.is-blank {
  color: #a1a1aa;
}

.chain-node {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.chain-node .dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
}

.chain-node .dot.is-green {
  background: #15803d;
}

.chain-node .dot.is-violet {
  background: #18181b;
}

.chain-node .dot.is-teal {
  background: #52525b;
}

.chain-node .dot.is-rose {
  background: #b91c1c;
}

.editor-floating-banner--model-guide {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  background: #ffffff;
  border: 1px solid #e4e4e7;
  color: #27272a;
}

.editor-model-guide-cta {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: #18181b;
  color: #ffffff;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.editor-model-guide-cta:hover {
  background: #27272a;
}

.editor-model-guide-close {
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.editor-model-guide-close:hover {
  background: #f4f4f5;
  color: #18181b;
}

.chain-arrow {
  color: #d4d4d8;
  font-size: 12px;
  line-height: 1;
  flex-shrink: 0;
}

@media (max-width: 740px) {
  .canvas-template-guide__grid {
    grid-template-columns: 1fr;
  }
}

.check-pop-enter-active,
.check-pop-leave-active {
  transition:
    opacity 200ms ease-out,
    transform 200ms ease-out;
}

.check-pop-enter-from,
.check-pop-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.98);
}
</style>
