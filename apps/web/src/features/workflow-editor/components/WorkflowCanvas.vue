<script setup lang="ts">
import { ref } from 'vue';
import { VueFlowProvider } from '@xyflow/vue';
import WorkflowCanvasSurface from './WorkflowCanvasSurface.vue';
import type { PaletteNodeType } from '../canvas/types';
import type { CanvasViewport, EditorEdge, EditorNode } from '../canvas/types';
import type { WorkflowGraphIndex } from '@agentflow/workflow-core';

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

const surface = ref<InstanceType<typeof WorkflowCanvasSurface> | null>(null);

async function fit(options?: { compensatePalette?: boolean; duration?: number }) {
  await surface.value?.fit(options);
}
function resetAutoFocus() {
  surface.value?.resetAutoFocus();
}
function triggerAutoArrangeTransition() {
  surface.value?.triggerAutoArrangeTransition();
}
async function focusNodesInSafeArea(options?: { duration?: number }, allowFallbackSize = false) {
  return await surface.value?.focusNodesInSafeArea(options, allowFallbackSize);
}
function zoomIn() {
  surface.value?.zoomIn();
}
function zoomOut() {
  surface.value?.zoomOut();
}
function addAtCenter(type: PaletteNodeType) {
  surface.value?.addAtCenter(type);
}
function focusNode(nodeId: string) {
  surface.value?.focusNode(nodeId);
}

defineExpose({
  fit,
  resetAutoFocus,
  triggerAutoArrangeTransition,
  focusNodesInSafeArea,
  focusNode,
  zoomIn,
  zoomOut,
  addAtCenter,
});
</script>

<template>
  <VueFlowProvider>
    <WorkflowCanvasSurface
      ref="surface"
      v-model:nodes="nodes"
      v-model:edges="edges"
      v-model:viewport="viewport"
      :can-edit="props.canEdit"
      :graph-index="props.graphIndex ?? null"
      :palette-visible="props.paletteVisible"
      :right-drawer-visible="props.rightDrawerVisible"
      :auto-focus-ready="props.autoFocusReady"
      @create-node="(type, position) => emit('createNode', type, position)"
      @nodes-removed="(nodeIds) => emit('nodesRemoved', nodeIds)"
      @nodes-remove-start="emit('nodesRemoveStart')"
      @node-drag-start="emit('nodeDragStart')"
      @node-drag-stop="emit('nodeDragStop')"
      @nodes-initialized="emit('nodesInitialized')"
      @viewport-auto-focused="(vp) => emit('viewportAutoFocused', vp)"
      @auto-layout="emit('autoLayout')"
    />
  </VueFlowProvider>
</template>
