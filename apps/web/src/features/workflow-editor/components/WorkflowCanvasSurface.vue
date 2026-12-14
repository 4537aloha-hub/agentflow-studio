<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Background, Controls, MiniMap, VueFlow, useVueFlow } from '@xyflow/vue';
import type { Connection, EdgeChangeset, IsValidConnection, NodeChangeset } from '@xyflow/vue';
import { isPaletteNodeType } from '@agentflow/node-contracts';
import { wouldCreateCycle } from '@agentflow/workflow-core';
import type { WorkflowGraphIndex } from '@agentflow/workflow-core';
import {
  createCanvasEdge,
  createStableNodeId,
  isValidCanvasGraphConnection,
  mapScreenPointToFlowPoint,
} from '../canvas/adapters/workflow-canvas';
import type { PaletteNodeType } from '../canvas/types';
import type { CanvasViewport, EditorEdge, EditorNode } from '../canvas/types';
import { workflowNodeComponents } from '../registry/node-components';

const props = defineProps<{ canEdit: boolean; graphIndex?: WorkflowGraphIndex | null }>();
const nodes = defineModel<EditorNode[]>('nodes', { required: true });
const edges = defineModel<EditorEdge[]>('edges', { required: true });
const viewport = defineModel<CanvasViewport>('viewport', { required: true });
const emit = defineEmits<{
  createNode: [type: PaletteNodeType, position: { x: number; y: number }];
  nodesRemoved: [nodeIds: string[]];
  nodesRemoveStart: [];
  nodeDragStart: [];
  nodeDragStop: [];
}>();

const canvasElement = ref<HTMLElement | null>(null);
const hasRealViewport = ref(false);
const connectionHint = ref('');
const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useVueFlow<EditorNode, EditorEdge>();
const nodeTypes = workflowNodeComponents;
const onlyRenderVisible = computed(() => hasRealViewport.value && nodes.value.length >= 25);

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
});
onBeforeUnmount(() => {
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
      ? '这条连线会形成循环依赖，请调整连接方向。'
      : '请从输出端口连接至输入端口，并避免重复或自连接。';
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

function addAtCenter(type: PaletteNodeType) {
  if (!props.canEdit || !canvasElement.value) return;
  const bounds = canvasElement.value.getBoundingClientRect();
  const position = mapScreenPointToFlowPoint(
    { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 },
    screenToFlowPosition,
  );
  emit('createNode', type, position);
}

function fit() {
  void fitView({ padding: 0.2, duration: 180 });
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

defineExpose({ fit, focusNode, zoomIn: zoomInOneStep, zoomOut: zoomOutOneStep, addAtCenter });
</script>

<template>
  <div ref="canvasElement" class="workflow-canvas-surface" @dragover="onDragOver" @drop="onDrop">
    <VueFlow
      v-model:viewport="viewport"
      :nodes="nodes"
      :edges="edges"
      :node-types="nodeTypes"
      :nodes-draggable="canEdit"
      :nodes-connectable="canEdit"
      :elements-selectable="true"
      :only-render-visible-elements="onlyRenderVisible"
      :is-valid-connection="isValid"
      pan-on-drag
      selection-key-code="Shift"
      @nodes-change="onNodesChange"
      @edges-change="onEdgesChange"
      @connect="onConnect"
      @node-drag-start="emit('nodeDragStart')"
      @node-drag-stop="emit('nodeDragStop')"
    >
      <Background variant="dots" :gap="22" :size="1" color="#d8dee8" />
      <Controls position="bottom-left" :show-interactive="canEdit" />
      <MiniMap position="bottom-right" pannable zoomable />
    </VueFlow>
    <p v-if="connectionHint" class="workflow-canvas-hint" role="status">
      {{ connectionHint }}
    </p>
  </div>
</template>
