import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import { compileWorkflow, executeWorkflow } from '../src/index.js';

const definition: WorkflowDefinition = {
  ...createEmptyWorkflowDefinition('demo'),
  inputs: {
    type: 'object',
    properties: { message: { type: 'string' }, score: { type: 'number' } },
    required: ['message', 'score'],
    additionalProperties: false,
  },
  nodes: [
    { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
    {
      id: 'template',
      type: 'core.template',
      definitionVersion: 1,
      config: { name: 'Template', template: 'Message: {{start.output.message}}' },
    },
    {
      id: 'check',
      type: 'core.condition',
      definitionVersion: 1,
      config: {
        name: 'Condition',
        expression: '{{start.output.score}}',
        operator: 'greater_than',
        compareValue: '5',
      },
    },
    {
      id: 'accepted',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'Accepted', resultTemplate: '{{template.output.text}}' },
    },
    {
      id: 'declined',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'Declined', resultTemplate: 'Below threshold' },
    },
  ],
  edges: [
    { id: 'e1', source: 'start', sourcePort: 'output', target: 'template', targetPort: 'input' },
    { id: 'e2', source: 'template', sourcePort: 'output', target: 'check', targetPort: 'input' },
    { id: 'e3', source: 'check', sourcePort: 'true', target: 'accepted', targetPort: 'input' },
    { id: 'e4', source: 'check', sourcePort: 'false', target: 'declined', targetPort: 'input' },
  ],
};

const compiled = compileWorkflow(definition);
if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
const options = { snapshotId: 'demo-v1' };
const results = [];
for (const [runId, input] of [
  ['success', { message: 'Hello', score: 8 }],
  ['failure', { message: 'Hello' }],
] as const) {
  results.push(await executeWorkflow(compiled.plan, input, { ...options, runId }));
}
const signal = AbortSignal.abort();
results.push(
  await executeWorkflow(
    compiled.plan,
    { message: 'Hello', score: 8 },
    { ...options, runId: 'canceled', signal },
  ),
);
console.log(JSON.stringify(results, null, 2));
