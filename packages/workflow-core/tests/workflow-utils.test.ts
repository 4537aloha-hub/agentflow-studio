import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import { hasUniqueNodeIds, listNodeIds } from '../src/index.js';

const definition: WorkflowDefinition = {
  schemaVersion: '1.0',
  workflowId: 'smoke-workflow',
  inputs: { type: 'object', properties: {} },
  outputs: { type: 'object', properties: {} },
  nodes: [
    { id: 'start', type: 'core.start', definitionVersion: 1, config: {} },
    { id: 'end', type: 'core.end', definitionVersion: 1, config: {} },
  ],
  edges: [],
  settings: { timeoutMs: 30_000, maxSteps: 20 },
};

describe('workflow-core starter utilities', () => {
  it('imports the shared workflow contract and returns its node ids', () => {
    expect(listNodeIds(definition)).toEqual(['start', 'end']);
  });

  it('detects duplicate node ids without running a graph engine', () => {
    const duplicateDefinition: WorkflowDefinition = {
      ...definition,
      nodes: [
        ...definition.nodes,
        { id: 'start', type: 'core.template', definitionVersion: 1, config: {} },
      ],
    };

    expect(hasUniqueNodeIds(definition)).toBe(true);
    expect(hasUniqueNodeIds(duplicateDefinition)).toBe(false);
  });
});
