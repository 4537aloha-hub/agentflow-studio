import { describe, expect, it } from 'vitest';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import { diffWorkflowDefinitions } from '../src/index.js';

describe('diffWorkflowDefinitions', () => {
  it('computes structural diffs across nodes, node configs, edges, inputs, and settings', () => {
    const v1 = createEmptyWorkflowDefinition('wf-1');
    v1.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    };
    v1.nodes = [
      { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'tpl',
        type: 'core.template',
        definitionVersion: 1,
        config: { name: 'Prompt', template: 'Hello {{start.output.message}}' },
      },
      {
        id: 'end',
        type: 'core.end',
        definitionVersion: 1,
        config: { name: 'End', resultTemplate: '{{tpl.output.text}}' },
      },
    ];
    v1.edges = [
      { id: 'e1', source: 'start', sourcePort: 'output', target: 'tpl', targetPort: 'input' },
      { id: 'e2', source: 'tpl', sourcePort: 'output', target: 'end', targetPort: 'input' },
    ];

    const v2 = structuredClone(v1);
    v2.nodes = [
      v1.nodes[0]!,
      {
        id: 'tpl',
        type: 'core.template',
        definitionVersion: 1,
        config: { name: 'Prompt v2', template: 'Hi {{start.output.message}}!' },
      },
      {
        id: 'llm',
        type: 'core.llm',
        definitionVersion: 1,
        config: { name: 'LLM', modelProfileId: 'default', prompt: '{{tpl.output.text}}' },
      },
    ];
    v2.edges = [
      { id: 'e1', source: 'start', sourcePort: 'output', target: 'tpl', targetPort: 'input' },
      { id: 'e2', source: 'tpl', sourcePort: 'output', target: 'llm', targetPort: 'input' },
    ];
    v2.settings.timeoutMs = 45_000;

    const diff = diffWorkflowDefinitions(v1, v2);
    expect(diff.hasChanges).toBe(true);
    expect(diff.summary).toEqual({
      totalChanges: 5,
      nodesAdded: 1,
      nodesRemoved: 1,
      nodesModified: 1,
      edgesAdded: 0,
      edgesRemoved: 0,
      edgesModified: 1,
      inputsChanged: false,
      outputsChanged: false,
      settingsChanged: 1,
    });
    expect(diff.nodes.added[0]).toMatchObject({ nodeId: 'llm', type: 'core.llm' });
    expect(diff.nodes.removed[0]).toMatchObject({ nodeId: 'end', type: 'core.end' });
    expect(diff.nodes.modified[0]?.configChanges).toEqual([
      { key: 'name', kind: 'changed', before: 'Prompt', after: 'Prompt v2' },
      {
        key: 'template',
        kind: 'changed',
        before: 'Hello {{start.output.message}}',
        after: 'Hi {{start.output.message}}!',
      },
    ]);
    expect(diff.edges.modified[0]).toMatchObject({
      edgeId: 'e2',
      before: { target: 'end' },
      after: { target: 'llm' },
    });
    expect(diff.settingsChanges).toEqual([{ key: 'timeoutMs', before: 30_000, after: 45_000 }]);
  });

  it('reports no changes for identical definitions regardless of key order', () => {
    const a = createEmptyWorkflowDefinition('wf-same');
    a.nodes = [{ id: 'n1', type: 'core.start', definitionVersion: 1, config: { a: 1, b: 2 } }];
    const b = createEmptyWorkflowDefinition('wf-same');
    b.nodes = [{ id: 'n1', type: 'core.start', definitionVersion: 1, config: { b: 2, a: 1 } }];

    const diff = diffWorkflowDefinitions(a, b);
    expect(diff.hasChanges).toBe(false);
    expect(diff.summary.totalChanges).toBe(0);
  });
});
