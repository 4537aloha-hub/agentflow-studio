import type { ComputedRef, InjectionKey } from 'vue';

export interface DryRunOverlay {
  active: boolean;
  runningNodeIds: ReadonlySet<string>;
  completedNodes: ReadonlyMap<string, number>;
  activeEdgeIds: ReadonlySet<string>;
  completedEdgeIds: ReadonlySet<string>;
}

export const dryRunOverlayKey: InjectionKey<ComputedRef<DryRunOverlay | null>> = Symbol(
  'agentflow-dry-run-overlay',
);

export const activeEdgeHandlesKey: InjectionKey<ComputedRef<ReadonlySet<string>>> = Symbol(
  'agentflow-active-edge-handles',
);
