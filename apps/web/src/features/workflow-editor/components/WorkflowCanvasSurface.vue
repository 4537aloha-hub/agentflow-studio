<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import { Background, MiniMap, VueFlow, useVueFlow } from '@xyflow/vue';
import type {
  Connection,
  EdgeChangeset,
  IsValidConnection,
  NodeChangeset,
  NodeDragEvent,
} from '@xyflow/vue';
import { isPaletteNodeType } from '@agentflow/node-contracts';
import { wouldCreateCycle } from '@agentflow/workflow-core';
import type { WorkflowGraphIndex } from '@agentflow/workflow-core';
import {
  computeDragAlignment,
  computeNextNodePosition,
  type AlignmentGuide,
} from '../canvas/canvas-alignment';
import {
  createCanvasEdge,
  createStableNodeId,
  isValidCanvasGraphConnection,
  mapScreenPointToFlowPoint,
} from '../canvas/adapters/workflow-canvas';
import { activeEdgeHandlesKey, dryRunOverlayKey } from '../canvas/dry-run-overlay';
import { runOverlayKey } from '@/features/workflow-runs/run-overlay';
import type { PaletteNodeType } from '../canvas/types';
import type { CanvasViewport, EditorEdge, EditorNode } from '../canvas/types';
import { workflowNodeComponents } from '../registry/node-components';
import { getNodeTheme } from '../theme/NODE_THEME_MAP';
import AppIcon from '@/components/ui/AppIcon.vue';

const props = withDefaults(
  defineProps<{
    canEdit: boolean;
    graphIndex?: WorkflowGraphIndex | null;
    paletteVisible?: boolean | undefined;
    rightDrawerVisible?: boolean | undefined;
    autoFocusReady?: boolean | undefined;
  }>(),
  {
    rightDrawerVisible: false,
    autoFocusReady: true,
  },
);
const nodes = defineModel<EditorNode[]>('nodes', { required: true });
const edges = defineModel<EditorEdge[]>('edges', { required: true });
const viewport = defineModel<CanvasViewport>('viewport', { required: true });
const emit = defineEmits<{
  createNode: [type: PaletteNodeType, position: { x: number; y: number }];
  nodesRemoved: [nodeIds: string[]];
  nodesRemoveStart: [];
  nodeDragStart: [];
  nodeDragStop: [];
  nodesInitialized: [];
  viewportAutoFocused: [viewport: CanvasViewport];
  autoLayout: [];
}>();

const canvasElement = ref<HTMLElement | null>(null);
const hasRealViewport = ref(false);
const connectionHint = ref('');
const MINIMAP_STORAGE_KEY = 'af_canvas_minimap_open';
const minimapOpen = ref(
  typeof window !== 'undefined' && window.localStorage?.getItem(MINIMAP_STORAGE_KEY) === 'true',
);
const { screenToFlowPosition, fitView, zoomIn, zoomOut, zoomTo, getNodes, setViewport } =
  useVueFlow<EditorNode, EditorEdge>();

const hasAutoFocused = ref(false);
const isViewportReady = ref(nodes.value.length === 0);
let fallbackFocusTimer: ReturnType<typeof setTimeout> | null = null;
let rafFocusToken = 0;

function clearFocusTimers() {
  rafFocusToken += 1;
  if (fallbackFocusTimer !== null) {
    clearTimeout(fallbackFocusTimer);
    fallbackFocusTimer = null;
  }
}

function revealViewportAfterPaint(token: number) {
  const reveal = () => {
    if (token !== rafFocusToken) return;
    isViewportReady.value = true;
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(reveal);
  } else {
    void nextTick(reveal);
  }
}

const zoomPercent = computed(() => `${Math.round((viewport.value.zoom ?? 1) * 100)}%`);
const dockLeftPx = computed(() => (props.paletteVisible ? 276 : 16));

function toggleMinimap() {
  const next = !minimapOpen.value;
  minimapOpen.value = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(MINIMAP_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage quota errors.
    }
  }
}
const nodeTypes = workflowNodeComponents;
const onlyRenderVisible = computed(() => hasRealViewport.value && nodes.value.length >= 25);
const dryRunOverlay = inject(dryRunOverlayKey, undefined);
const runOverlay = inject(runOverlayKey, undefined);
const hoveredEdgeId = ref<string | null>(null);

const activeEdgeHandles = computed<ReadonlySet<string>>(() => {
  const set = new Set<string>();
  const hovered = hoveredEdgeId.value;
  for (const edge of edges.value) {
    if (edge.selected || (hovered !== null && edge.id === hovered)) {
      set.add(`${edge.source}:output:${edge.sourceHandle ?? 'output'}`);
      set.add(`${edge.target}:input:${edge.targetHandle ?? 'input'}`);
    }
  }
  return set;
});

provide(activeEdgeHandlesKey, activeEdgeHandles);

function handleEdgeMouseEnter(event: { edge?: { id?: string } }) {
  hoveredEdgeId.value = event.edge?.id ?? null;
}

function handleEdgeMouseLeave() {
  hoveredEdgeId.value = null;
}

const renderedEdges = computed<EditorEdge[]>(() => {
  const dry = dryRunOverlay?.value;
  if (dry) {
    return edges.value.map((edge) => {
      const className = dry.activeEdgeIds.has(edge.id)
        ? 'af-edge--pulse'
        : dry.completedEdgeIds.has(edge.id)
          ? 'af-edge--done'
          : undefined;
      if (!className) return edge;
      return { ...edge, class: className };
    });
  }
  const real = runOverlay?.value;
  if (!real) return edges.value;
  return edges.value.map((edge) => {
    const srcStatus = real.nodes.get(edge.source);
    const dstStatus = real.nodes.get(edge.target);
    const className =
      srcStatus === 'succeeded' && dstStatus === 'running'
        ? 'af-edge--pulse'
        : srcStatus === 'succeeded' &&
            (dstStatus === 'succeeded' ||
              dstStatus === 'failed' ||
              dstStatus === 'waiting_approval')
          ? 'af-edge--done'
          : undefined;
    if (!className) return edge;
    return { ...edge, class: className };
  });
});

let resizeObserver: ResizeObserver | null = null;
function syncViewportAvailability() {
  const el = canvasElement.value;
  hasRealViewport.value = Boolean(el && el.clientWidth > 0 && el.clientHeight > 0);
}
onMounted(() => {
  syncViewportAvailability();
  if (typeof ResizeObserver !== 'undefined' && canvasElement.value) {
    resizeObserver = new ResizeObserver(syncViewportAvailability);
    resizeObserver.observe(canvasElement.value);
  }
  canvasElement.value?.addEventListener('wheel', onCanvasCtrlWheel, { passive: false });
  window.addEventListener('keydown', onCanvasKeydown);
});
onBeforeUnmount(() => {
  clearFocusTimers();
  canvasElement.value?.removeEventListener('wheel', onCanvasCtrlWheel);
  window.removeEventListener('keydown', onCanvasKeydown);
  resizeObserver?.disconnect();
  resizeObserver = null;
});

function onNodesChange(changes: NodeChangeset<EditorNode>) {
  const current = nodes.value;
  const next = changes.applyTo(current);
  let removedIds: string[] = [];
  if (props.canEdit && next.length < current.length) {
    const nextIds = new Set(next.map((node) => node.id));
    removedIds = current.filter((node) => !nextIds.has(node.id)).map((node) => node.id);
    if (removedIds.length) emit('nodesRemoveStart');
  }
  if (props.canEdit) {
    nodes.value = next;
  } else {
    const selectedById = new Map(next.map((node) => [node.id, Boolean(node.selected)]));
    let changed = false;
    const updated = current.map((node) => {
      const nextSelected = selectedById.get(node.id) ?? false;
      if (Boolean(node.selected) === nextSelected) return node;
      changed = true;
      return { ...node, selected: nextSelected };
    });
    if (changed) nodes.value = updated;
  }
  if (removedIds.length) {
    const removed = new Set(removedIds);
    edges.value = edges.value.filter(
      (edge) => !removed.has(edge.source) && !removed.has(edge.target),
    );
    emit('nodesRemoved', removedIds);
  }
}

function onEdgesChange(changes: EdgeChangeset<EditorEdge>) {
  const current = edges.value;
  const next = changes.applyTo(current);
  if (props.canEdit) {
    edges.value = next;
  } else {
    const selectedById = new Map(next.map((edge) => [edge.id, Boolean(edge.selected)]));
    let changed = false;
    const updated = current.map((edge) => {
      const nextSelected = selectedById.get(edge.id) ?? false;
      if (Boolean(edge.selected) === nextSelected) return edge;
      changed = true;
      return { ...edge, selected: nextSelected };
    });
    if (changed) edges.value = updated;
  }
}

function isValid(connection: Parameters<IsValidConnection>[0]): boolean {
  const hasCycle =
    props.graphIndex !== undefined &&
    props.graphIndex !== null &&
    typeof connection.source === 'string' &&
    typeof connection.target === 'string' &&
    wouldCreateCycle(props.graphIndex, connection.source, connection.target);
  const valid =
    props.canEdit &&
    props.graphIndex !== undefined &&
    props.graphIndex !== null &&
    isValidCanvasGraphConnection(
      connection,
      nodes.value,
      edges.value,
      props.graphIndex,
      'id' in connection ? connection.id : undefined,
    );
  connectionHint.value = valid
    ? ''
    : hasCycle
      ? '这条连线会形成循环依赖，请调整方向。'
      : '请从输出端口连接至输入端口，避免重复或自连接。';
  return valid;
}

function onConnect(connection: Connection) {
  if (
    !props.canEdit ||
    !props.graphIndex ||
    !isValidCanvasGraphConnection(connection, nodes.value, edges.value, props.graphIndex)
  ) {
    connectionHint.value = '此连线无效、已存在或会形成循环依赖。';
    return;
  }
  let edgeId = createStableNodeId();
  while (edges.value.some((edge) => edge.id === edgeId)) edgeId = createStableNodeId();
  const edge = createCanvasEdge(connection, edgeId);
  if (edge) {
    edges.value = [...edges.value, edge];
    connectionHint.value = '';
  }
}

function draggedNodeType(event: DragEvent): PaletteNodeType | null {
  const type = event.dataTransfer?.getData('application/x-agentflow-node');
  return type && isPaletteNodeType(type) ? type : null;
}

function onDragOver(event: DragEvent) {
  if (!props.canEdit || !event.dataTransfer?.types.includes('application/x-agentflow-node')) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
}

function onDrop(event: DragEvent) {
  const type = draggedNodeType(event);
  if (!props.canEdit || !type || !canvasElement.value) return;
  event.preventDefault();
  const position = mapScreenPointToFlowPoint(
    { x: event.clientX, y: event.clientY },
    screenToFlowPosition,
  );
  emit('createNode', type, position);
}

const isAutoArranging = ref(false);
const isViewportInteracting = ref(false);
const activeGuides = ref<AlignmentGuide[]>([]);
let dragStartState: { nodeId: string; startPos: { x: number; y: number } } | null = null;
let autoArrangeTimer: ReturnType<typeof setTimeout> | null = null;
let handleOffsetsCache: Record<string, Record<string, number>> = {};

function collectHandleOffsets(): Record<string, Record<string, number>> {
  const map: Record<string, Record<string, number>> = {};
  const el = canvasElement.value;
  if (!el) return map;
  const zoom = viewport.value.zoom || 1;
  const nodeEls = el.querySelectorAll<HTMLElement>('.vue-flow__node[data-id]');
  for (const nodeEl of nodeEls) {
    const nodeId = nodeEl.dataset.id;
    if (!nodeId) continue;
    const nodeRect = nodeEl.getBoundingClientRect();
    const handles = nodeEl.querySelectorAll<HTMLElement>('.vue-flow__handle[data-handleid]');
    if (!handles.length) continue;
    const perNode: Record<string, number> = {};
    for (const hEl of handles) {
      const hid = hEl.dataset.handleid;
      if (!hid) continue;
      const hRect = hEl.getBoundingClientRect();
      perNode[hid] = (hRect.top + hRect.height / 2 - nodeRect.top) / zoom;
    }
    map[nodeId] = perNode;
  }
  return map;
}

function triggerAutoArrangeTransition() {
  isAutoArranging.value = true;
  if (autoArrangeTimer !== null) clearTimeout(autoArrangeTimer);
  autoArrangeTimer = setTimeout(() => {
    isAutoArranging.value = false;
    autoArrangeTimer = null;
  }, 280);
}

function handleNodeDragStart(evt: NodeDragEvent) {
  isViewportInteracting.value = true;
  const node = evt.node;
  if (node) {
    dragStartState = {
      nodeId: node.id,
      startPos: { x: node.position.x, y: node.position.y },
    };
    handleOffsetsCache = collectHandleOffsets();
  }
  activeGuides.value = [];
  emit('nodeDragStart');
}

function handleNodeDrag(evt: NodeDragEvent) {
  const dragged = evt.node;
  if (!dragged || !props.canEdit) return;
  const rawEvent = evt.event as MouseEvent | TouchEvent | undefined;
  const shiftActive = Boolean(rawEvent && 'shiftKey' in rawEvent && rawEvent.shiftKey);
  const shiftLock =
    dragStartState && dragStartState.nodeId === dragged.id
      ? { startPos: dragStartState.startPos, active: shiftActive }
      : null;

  const instanceNodes = getNodes?.value?.length ? getNodes.value : nodes.value;
  const result = computeDragAlignment({
    draggedNode: dragged as EditorNode,
    allNodes: instanceNodes as EditorNode[],
    allEdges: edges.value,
    threshold: 10,
    shiftLock,
    handleOffsets: handleOffsetsCache,
  });

  activeGuides.value = result.guides;
  if (result.x !== dragged.position.x || result.y !== dragged.position.y) {
    dragged.position.x = result.x;
    dragged.position.y = result.y;
    nodes.value = nodes.value.map((n) =>
      n.id === dragged.id ? { ...n, position: { x: result.x, y: result.y } } : n,
    );
  }
}

function handleNodeDragStop() {
  isViewportInteracting.value = false;
  dragStartState = null;
  activeGuides.value = [];
  emit('nodeDragStop');
}

function handleMoveStart() {
  isViewportInteracting.value = true;
}

function handleMoveEnd() {
  isViewportInteracting.value = false;
}

function addAtCenter(type: PaletteNodeType) {
  if (!props.canEdit || !canvasElement.value) return;
  const selected = nodes.value.find((n) => n.selected);
  const anchor = selected ?? nodes.value[nodes.value.length - 1];
  if (anchor) {
    const pos = computeNextNodePosition(anchor, nodes.value);
    emit('createNode', type, pos);
    return;
  }
  const bounds = canvasElement.value.getBoundingClientRect();
  const position = mapScreenPointToFlowPoint(
    { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 },
    screenToFlowPosition,
  );
  emit('createNode', type, position);
}

const DEFAULT_NODE_W = 220;
const DEFAULT_NODE_H = 84;

function measureSafeAreaInsets(el: HTMLElement): {
  leftInset: number;
  rightInset: number;
  topInset: number;
  bottomInset: number;
} {
  const canvasRect = el.getBoundingClientRect();

  let leftInset = props.paletteVisible ? 276 : 32;
  const paletteEl = document.querySelector<HTMLElement>(
    '.editor-palette-dock, .floating-node-dock, [aria-label="节点面板"]',
  );
  if (paletteEl) {
    const r = paletteEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      leftInset = Math.max(32, r.right - canvasRect.left + 28);
    }
  }

  let rightInset = props.rightDrawerVisible ? 380 : 40;
  const rightEls = document.querySelectorAll<HTMLElement>(
    '.inspector-floating-card, .node-inspector-card, [aria-label="节点属性检视"]',
  );
  for (const rEl of rightEls) {
    const r = rEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      rightInset = Math.max(rightInset, canvasRect.right - r.left + 36);
    }
  }

  let topInset = 96;
  const topEl = document.querySelector<HTMLElement>('.editor-floating-topbar, .floating-topbar');
  if (topEl) {
    const r = topEl.getBoundingClientRect();
    if (r.height > 0) {
      topInset = Math.max(72, r.bottom - canvasRect.top + 28);
    }
  }

  return { leftInset, rightInset, topInset, bottomInset: 96 };
}

function computeSafeAreaViewport(allowFallbackSize = false): CanvasViewport | null {
  const el = canvasElement.value;
  if (!el) return null;
  const canvasW = el.clientWidth;
  const canvasH = el.clientHeight;
  if (canvasW <= 0 || canvasH <= 0) return null;

  const instanceNodes = getNodes?.value?.length ? getNodes.value : nodes.value;
  if (!instanceNodes.length) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of instanceNodes) {
    const dims = (node as { dimensions?: { width?: number; height?: number } }).dimensions;
    const hasMeasured = Boolean(dims && (dims.width ?? 0) > 0 && (dims.height ?? 0) > 0);
    if (!hasMeasured && !allowFallbackSize) {
      return null;
    }
    const w = hasMeasured ? dims!.width! : DEFAULT_NODE_W;
    const h = hasMeasured ? dims!.height! : DEFAULT_NODE_H;
    const nx = node.position?.x ?? 0;
    const ny = node.position?.y ?? 0;
    if (nx < minX) minX = nx;
    if (ny < minY) minY = ny;
    if (nx + w > maxX) maxX = nx + w;
    if (ny + h > maxY) maxY = ny + h;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const boxW = Math.max(1, maxX - minX);
  const boxH = Math.max(1, maxY - minY);
  const centerX = minX + boxW / 2;
  const centerY = minY + boxH / 2;

  const { leftInset, rightInset, topInset, bottomInset } = measureSafeAreaInsets(el);
  const availW = Math.max(200, canvasW - leftInset - rightInset);
  const availH = Math.max(200, canvasH - topInset - bottomInset);

  const rawZoom = Math.min((availW * 0.9) / boxW, (availH * 0.9) / boxH);
  const zoom = Math.min(1.0, Math.max(0.45, rawZoom));
  const safeCenterX = leftInset + availW / 2;
  const safeCenterY = topInset + availH / 2;
  const targetX = safeCenterX - centerX * zoom;
  const targetY = safeCenterY - centerY * zoom;

  return { x: targetX, y: targetY, zoom };
}

const precomputedDefaultViewport = computed<CanvasViewport>(() => {
  return computeSafeAreaViewport(true) ?? viewport.value;
});

async function focusNodesInSafeArea(
  options?: { duration?: number },
  allowFallbackSize = false,
): Promise<boolean> {
  const nextVp = computeSafeAreaViewport(allowFallbackSize);
  if (!nextVp) return false;
  if (typeof setViewport === 'function') {
    await setViewport(nextVp, { duration: options?.duration ?? 0 });
  } else {
    viewport.value = nextVp;
  }
  return true;
}

function scheduleAutoFocus(allowFallbackSize = false) {
  if (
    hasAutoFocused.value ||
    !props.autoFocusReady ||
    !hasRealViewport.value ||
    !nodes.value.length
  ) {
    return;
  }
  const token = ++rafFocusToken;
  const execute = async () => {
    if (token !== rafFocusToken || hasAutoFocused.value || !props.autoFocusReady) return;
    const focused = await focusNodesInSafeArea({ duration: 0 }, allowFallbackSize);
    if (focused) {
      hasAutoFocused.value = true;
      if (fallbackFocusTimer !== null) {
        clearTimeout(fallbackFocusTimer);
        fallbackFocusTimer = null;
      }
      emit('viewportAutoFocused', { ...viewport.value });
      revealViewportAfterPaint(token);
    }
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        void execute();
      });
    });
  } else {
    void nextTick(() => void execute());
  }
}

function triggerInitialAutoFocus() {
  if (nodes.value.length === 0) {
    isViewportReady.value = true;
    return;
  }
  if (hasAutoFocused.value || !props.autoFocusReady || !hasRealViewport.value) {
    return;
  }
  const estimated = computeSafeAreaViewport(true);
  if (estimated && typeof setViewport === 'function') {
    void setViewport(estimated, { duration: 0 });
  }
  scheduleAutoFocus(false);
  if (fallbackFocusTimer === null) {
    fallbackFocusTimer = setTimeout(() => {
      fallbackFocusTimer = null;
      if (!hasAutoFocused.value) {
        scheduleAutoFocus(true);
      }
    }, 150);
  }
}

function resetAutoFocus() {
  hasAutoFocused.value = false;
  isViewportReady.value = nodes.value.length === 0;
  clearFocusTimers();
  void nextTick(() => triggerInitialAutoFocus());
}

const measuredDimensionsKey = computed(() => {
  const list = getNodes?.value?.length ? getNodes.value : nodes.value;
  return list
    .map((n) => {
      const dims = (n as { dimensions?: { width?: number; height?: number } }).dimensions;
      return `${n.id}:${dims?.width ?? 0}x${dims?.height ?? 0}`;
    })
    .join('|');
});

watch(
  () =>
    [
      props.autoFocusReady,
      hasRealViewport.value,
      nodes.value.length,
      measuredDimensionsKey.value,
    ] as const,
  ([ready, realVp, len]) => {
    if (len === 0) {
      isViewportReady.value = true;
      return;
    }
    if (ready && realVp && !hasAutoFocused.value) {
      triggerInitialAutoFocus();
    }
  },
  { immediate: true },
);

async function fit(options?: { compensatePalette?: boolean; duration?: number }) {
  const ok = await focusNodesInSafeArea({ duration: options?.duration ?? 240 }, true);
  if (!ok) {
    await fitView({
      padding: 0.25,
      maxZoom: 1,
      minZoom: 0.45,
      duration: options?.duration ?? 240,
    });
  }
}

function onNodesInitialized() {
  emit('nodesInitialized');
  scheduleAutoFocus(false);
}
function focusNode(nodeId: string) {
  if (!nodes.value.some((node) => node.id === nodeId)) return;
  void fitView({ nodes: [{ id: nodeId }], padding: 0.65, duration: 240 });
}
function zoomInOneStep() {
  void zoomIn({ duration: 120 });
}
function zoomOutOneStep() {
  void zoomOut({ duration: 120 });
}
function resetZoom() {
  if (typeof zoomTo === 'function') {
    void zoomTo(1, { duration: 150 });
  } else if (typeof setViewport === 'function') {
    void setViewport({ x: viewport.value.x, y: viewport.value.y, zoom: 1 }, { duration: 150 });
  }
}

function onCanvasCtrlWheel(event: WheelEvent) {
  if (!(event.ctrlKey || event.metaKey)) return;
  const el = canvasElement.value;
  if (!el) return;
  // 阻止浏览器整页缩放，接管为画布以指针为中心的平滑缩放
  event.preventDefault();
  event.stopPropagation();

  const rect = el.getBoundingClientRect();
  const pointerX = event.clientX - rect.left;
  const pointerY = event.clientY - rect.top;
  const cur = viewport.value;
  const curZoom = cur.zoom || 1;
  const factor = Math.exp(-event.deltaY * 0.0025);
  const nextZoom = Math.min(2, Math.max(0.25, curZoom * factor));
  if (Math.abs(nextZoom - curZoom) < 0.0001) return;

  const flowX = (pointerX - cur.x) / curZoom;
  const flowY = (pointerY - cur.y) / curZoom;
  const nextX = pointerX - flowX * nextZoom;
  const nextY = pointerY - flowY * nextZoom;

  if (typeof setViewport === 'function') {
    void setViewport({ x: nextX, y: nextY, zoom: nextZoom }, { duration: 0 });
  } else {
    viewport.value = { x: nextX, y: nextY, zoom: nextZoom };
  }
}

function onCanvasKeydown(event: KeyboardEvent) {
  if (!props.autoFocusReady) return;
  const target = event.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  ) {
    return;
  }
  if (event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyL') {
    if (props.canEdit) {
      event.preventDefault();
      emit('autoLayout');
    }
    return;
  }
  if (!(event.ctrlKey || event.metaKey)) return;
  if (event.key === '=' || event.key === '+' || event.code === 'NumpadAdd') {
    event.preventDefault();
    zoomInOneStep();
  } else if (event.key === '-' || event.code === 'NumpadSubtract') {
    event.preventDefault();
    zoomOutOneStep();
  } else if (event.key === '0' || event.code === 'Numpad0') {
    event.preventDefault();
    resetZoom();
  }
}

function miniMapNodeColor(node: {
  type?: string | undefined;
  data?: Record<string, unknown>;
}): string {
  const def = node.data?.nodeDefinition;
  const icon =
    def && typeof def === 'object' && 'icon' in def && typeof def.icon === 'string'
      ? def.icon
      : undefined;
  const contractType =
    node.data?.contractNode &&
    typeof node.data.contractNode === 'object' &&
    'type' in node.data.contractNode &&
    typeof node.data.contractNode.type === 'string'
      ? node.data.contractNode.type
      : node.type;
  return getNodeTheme(icon ?? contractType).minimapColor;
}

defineExpose({
  fit,
  focusNode,
  focusNodesInSafeArea,
  resetAutoFocus,
  triggerAutoArrangeTransition,
  zoomIn: zoomInOneStep,
  zoomOut: zoomOutOneStep,
  addAtCenter,
});
</script>

<template>
  <div ref="canvasElement" class="workflow-canvas-surface" @dragover="onDragOver" @drop="onDrop">
    <VueFlow
      v-model:viewport="viewport"
      :default-viewport="precomputedDefaultViewport"
      :class="{
        'is-viewport-booting': !isViewportReady,
        'is-auto-arranging': isAutoArranging,
        'is-viewport-interacting': isViewportInteracting,
      }"
      :nodes="nodes"
      :edges="renderedEdges"
      :node-types="nodeTypes"
      :nodes-draggable="canEdit"
      :nodes-connectable="canEdit"
      :elements-selectable="true"
      :only-render-visible-elements="onlyRenderVisible"
      :is-valid-connection="isValid"
      :attribution-options="{ hideAttribution: true }"
      :snap-to-grid="true"
      :snap-grid="[10, 10]"
      pan-on-drag
      selection-key-code="Shift"
      @nodes-change="onNodesChange"
      @edges-change="onEdgesChange"
      @edge-mouse-enter="handleEdgeMouseEnter"
      @edge-mouse-leave="handleEdgeMouseLeave"
      @connect="onConnect"
      @node-drag-start="handleNodeDragStart"
      @node-drag="handleNodeDrag"
      @node-drag-stop="handleNodeDragStop"
      @move-start="handleMoveStart"
      @move-end="handleMoveEnd"
      @nodes-initialized="onNodesInitialized"
    >
      <Background
        variant="dots"
        :gap="22"
        :size="1"
        color="rgba(58, 53, 46, 0.12)"
        bg-color="#e8e5de"
      />
      <MiniMap
        v-if="minimapOpen"
        position="bottom-left"
        pannable
        zoomable
        :width="204"
        :height="122"
        :node-border-radius="8"
        node-stroke-color="transparent"
        :node-stroke-width="0"
        mask-color="rgba(35, 33, 30, 0.085)"
        mask-stroke-color="rgba(35, 33, 30, 0.32)"
        :mask-stroke-width="1.5"
        :node-color="miniMapNodeColor"
        :style="{ left: `${dockLeftPx}px` }"
      />
    </VueFlow>

    <!-- 拖拽智能磁吸参考线覆盖层 -->
    <svg v-if="activeGuides.length" class="alignment-guides-svg" aria-hidden="true">
      <template v-for="(g, idx) in activeGuides" :key="`${g.orientation}-${idx}`">
        <line
          v-if="g.orientation === 'horizontal'"
          x1="0"
          x2="100%"
          :y1="g.coord * (viewport.zoom || 1) + viewport.y"
          :y2="g.coord * (viewport.zoom || 1) + viewport.y"
          stroke="#818CF8"
          stroke-width="1"
          stroke-dasharray="4 4"
        />
        <line
          v-else
          y1="0"
          y2="100%"
          :x1="g.coord * (viewport.zoom || 1) + viewport.x"
          :x2="g.coord * (viewport.zoom || 1) + viewport.x"
          stroke="#818CF8"
          stroke-width="1"
          stroke-dasharray="4 4"
        />
      </template>
    </svg>

    <!-- 左下角横向悬浮缩放与小地图控制胶囊 -->
    <div
      class="vue-flow__controls canvas-zoom-island"
      :style="{ left: `${dockLeftPx}px` }"
      role="group"
      aria-label="画布缩放与雷达控制"
    >
      <button
        type="button"
        class="canvas-zoom-btn"
        title="缩小"
        aria-label="缩小画布"
        @click="zoomOutOneStep"
      >
        <AppIcon name="minus" :size="14" />
      </button>
      <button
        type="button"
        class="canvas-zoom-pct tabular-nums"
        title="重置为 100%"
        aria-label="重置画布缩放为 100%"
        @click="resetZoom"
      >
        {{ zoomPercent }}
      </button>
      <button
        type="button"
        class="canvas-zoom-btn"
        title="放大"
        aria-label="放大画布"
        @click="zoomInOneStep"
      >
        <AppIcon name="plus" :size="14" />
      </button>
      <span class="canvas-zoom-sep" aria-hidden="true" />
      <button
        type="button"
        class="canvas-zoom-btn"
        title="适应画布"
        aria-label="适应画布"
        @click="focusNodesInSafeArea({ duration: 240 }, true)"
      >
        <AppIcon name="maximize" :size="14" />
      </button>
      <button
        v-if="canEdit"
        type="button"
        class="canvas-zoom-btn"
        title="一键整理布局（Shift+L）"
        aria-label="一键整理布局"
        @click="emit('autoLayout')"
      >
        <AppIcon name="layers" :size="14" />
      </button>
      <button
        type="button"
        class="canvas-zoom-btn"
        :class="{ 'canvas-zoom-btn--active': minimapOpen }"
        :aria-pressed="minimapOpen"
        title="显示/隐藏小地图"
        aria-label="显示或隐藏小地图"
        @click="toggleMinimap"
      >
        <AppIcon name="map" :size="14" />
      </button>
    </div>

    <p v-if="connectionHint" class="workflow-canvas-hint" role="status">
      {{ connectionHint }}
    </p>
  </div>
</template>

<style scoped>
:deep(.vue-flow__viewport),
:deep(.vue-flow__minimap) {
  opacity: 1;
  transition: opacity 150ms ease-out;
}

:deep(.is-viewport-booting .vue-flow__viewport),
:deep(.is-viewport-booting .vue-flow__minimap) {
  opacity: 0 !important;
  pointer-events: none;
  transition: none;
}

:deep(.is-viewport-interacting .vue-flow__viewport),
:deep(.is-viewport-interacting .vue-flow__minimap),
:deep(.is-viewport-interacting .vue-flow__minimap *) {
  transition: none !important;
}

:deep(.is-auto-arranging .vue-flow__node) {
  transition: transform 260ms ease-out;
}

.alignment-guides-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 15;
}
</style>
