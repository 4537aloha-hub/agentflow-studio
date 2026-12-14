import type { ComputedRef, InjectionKey } from 'vue';
import type { NodeRunStatus } from '@agentflow/shared-types';
import type { RunSummary } from './run-stream';

export interface RunOverlay {
  detail: RunSummary;
  nodes: ReadonlyMap<string, NodeRunStatus>;
}

export const runOverlayKey: InjectionKey<ComputedRef<RunOverlay | null>> = Symbol('runOverlay');
