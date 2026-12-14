import type { WorkflowDefinition } from '@agentflow/workflow-schema';

export * from './variables.js';
export * from './graph.js';
export * from './diff.js';
export * from './engine/types.js';
export { compileWorkflow } from './engine/compiler.js';
export { executeWorkflow } from './engine/runtime.js';
export { acceptsInput as validateExecutionInput } from './engine/values.js';

export function listNodeIds(definition: WorkflowDefinition): string[] {
  return definition.nodes.map((node) => node.id);
}

export function hasUniqueNodeIds(definition: WorkflowDefinition): boolean {
  const ids = listNodeIds(definition);
  return new Set(ids).size === ids.length;
}
