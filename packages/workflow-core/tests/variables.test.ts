import { describe, expect, it } from 'vitest';
import {
  AGENT_NODE_TYPE,
  CONDITION_NODE_TYPE,
  END_NODE_TYPE,
  LLM_NODE_TYPE,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
} from '@agentflow/node-contracts';
import type { JsonSchema } from '@agentflow/shared-types';
import type { WorkflowEdge, WorkflowNodeInstance } from '@agentflow/workflow-schema';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import {
  createVariableAnalysis,
  extractVariableReferences,
  formatVariableReference,
  getVariableCandidates,
  getVariableType,
  getDirectUpstreamNodeIds,
  getTransitiveUpstreamNodeIds,
  isLegalVariableSource,
  isVariableTypeCompatible,
  parseVariableReference,
  validateVariableReference,
  validateVariableText,
} from '../src/variables.js';
import type { VariableReference, VariableValueType } from '../src/variables.js';

function node(
  id: string,
  type: string,
  config: Record<string, unknown> = {},
): WorkflowNodeInstance {
  return { id, type, definitionVersion: 1, config: { name: id, ...config } };
}

function edge(
  id: string,
  source: string,
  target: string,
  sourcePort = 'output',
  targetPort = 'input',
): WorkflowEdge {
  return { id, source, sourcePort, target, targetPort };
}

function definition(
  nodes: WorkflowNodeInstance[],
  edges: WorkflowEdge[],
  inputs: JsonSchema = {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  },
) {
  const result = createEmptyWorkflowDefinition('workflow-test');
  result.nodes = nodes;
  result.edges = edges;
  result.inputs = inputs;
  return result;
}

const startInputs = {
  type: 'object' as const,
  properties: {
    message: { type: 'string' as const },
    userId: { type: 'integer' as const },
    enabled: { type: 'boolean' as const },
    profile: {
      type: 'object' as const,
      properties: {
        name: { type: 'string' as const },
        age: { type: 'number' as const },
      },
      required: ['name'],
      additionalProperties: false,
    },
    scores: { type: 'array' as const, items: { type: 'number' as const } },
    optionalProfile: {
      type: 'object' as const,
      properties: { alias: { type: 'string' as const } },
      required: ['alias'],
      additionalProperties: false,
    },
  },
  required: ['message', 'userId', 'enabled', 'profile', 'scores'],
  additionalProperties: false,
};

describe('variable reference syntax', () => {
  it('parses a single node output reference', () => {
    expect(parseVariableReference('{{start-1.output.message}}')).toEqual({
      success: true,
      reference: {
        nodeId: 'start-1',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'message' }],
      },
    });
  });

  it('extracts multiple references and keeps plain text with source positions', () => {
    const parsed = extractVariableReferences(
      'Hi {{start.output.message}}, user {{start.output.userId}}!',
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.references).toHaveLength(2);
    expect(parsed.references[0]).toMatchObject({
      start: 3,
      end: 27,
      nodeId: 'start',
      raw: '{{start.output.message}}',
    });
    expect(parsed.references[1]?.raw).toBe('{{start.output.userId}}');
  });

  it('parses nested object fields and numeric array indexes', () => {
    const parsed = parseVariableReference('{{node-123.output.results[0].profile.name}}');
    expect(parsed).toMatchObject({
      success: true,
      reference: {
        path: [
          { kind: 'property', name: 'results' },
          { kind: 'index', index: 0 },
          { kind: 'property', name: 'profile' },
          { kind: 'property', name: 'name' },
        ],
      },
    });
  });

  it('accepts a port root reference and round-trips through the formatter', () => {
    const reference: VariableReference = { nodeId: 'node_1', outputPort: 'output', path: [] };
    expect(parseVariableReference(formatVariableReference(reference))).toEqual({
      success: true,
      reference,
    });
  });

  it('rejects malformed and unclosed references without changing surrounding text', () => {
    expect(parseVariableReference('{{bad id.output.value}}').success).toBe(false);
    expect(extractVariableReferences('keep {{start.output')).toMatchObject({
      references: [],
      issues: [{ code: 'unclosed_reference', reference: { start: 5 } }],
    });
  });

  it.each(['__proto__', 'constructor', 'prototype'])(
    'rejects dangerous property %s',
    (property) => {
      expect(parseVariableReference(`{{start.output.${property}}}`)).toMatchObject({
        success: false,
        code: 'unsafe_path',
      });
    },
  );

  it('rejects unsupported punctuation in property names and array indexes', () => {
    expect(parseVariableReference('{{start.output.first-name}}').success).toBe(false);
    expect(parseVariableReference('{{start.output.items[-1]}}').success).toBe(false);
    expect(parseVariableReference('{{start.output.items[0.5]}}').success).toBe(false);
  });

  it('refuses to format unsafe fields or invalid array indexes', () => {
    expect(() =>
      formatVariableReference({
        nodeId: 'start',
        outputPort: 'output',
        path: [{ kind: 'property', name: '__proto__' }],
      }),
    ).toThrow();
    expect(() =>
      formatVariableReference({
        nodeId: 'start',
        outputPort: 'output',
        path: [{ kind: 'index', index: -1 }],
      }),
    ).toThrow();
  });
});

describe('workflow variable types and declarations', () => {
  const workflow = definition(
    [
      node('start', START_NODE_TYPE),
      node('template', TEMPLATE_NODE_TYPE),
      node('llm', LLM_NODE_TYPE),
    ],
    [edge('e1', 'start', 'template'), edge('e2', 'template', 'llm')],
    startInputs,
  );
  const analysis = createVariableAnalysis(workflow);

  it('derives Start input primitive, nested, optional, and array element types', () => {
    expect(
      getVariableType(analysis, {
        nodeId: 'start',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'message' }],
      }),
    ).toEqual({ kind: 'string', optional: false });
    expect(
      getVariableType(analysis, {
        nodeId: 'start',
        outputPort: 'output',
        path: [
          { kind: 'property', name: 'profile' },
          { kind: 'property', name: 'name' },
        ],
      }),
    ).toEqual({ kind: 'string', optional: false });
    expect(
      getVariableType(analysis, {
        nodeId: 'start',
        outputPort: 'output',
        path: [
          { kind: 'property', name: 'scores' },
          { kind: 'index', index: 0 },
        ],
      }),
    ).toEqual({ kind: 'number', optional: true });
    expect(
      getVariableType(analysis, {
        nodeId: 'start',
        outputPort: 'output',
        path: [
          { kind: 'property', name: 'optionalProfile' },
          { kind: 'property', name: 'alias' },
        ],
      }),
    ).toEqual({ kind: 'string', optional: true });
    expect(
      getVariableType(analysis, {
        nodeId: 'start',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'optionalField' }],
      }),
    ).toBeNull();
  });

  it('marks optional input properties and supports every base JSON type', () => {
    const optional = definition([node('start', START_NODE_TYPE)], [], {
      type: 'object',
      properties: { optionalName: { type: 'string' }, maybeNull: { type: 'null' } },
      required: ['maybeNull'],
    });
    const index = createVariableAnalysis(optional);
    expect(
      getVariableType(index, {
        nodeId: 'start',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'optionalName' }],
      }),
    ).toMatchObject({ kind: 'string', optional: true });
    expect(
      getVariableType(index, {
        nodeId: 'start',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'maybeNull' }],
      }),
    ).toMatchObject({ kind: 'null', optional: false });
  });

  it('declares only known LLM and Template text outputs', () => {
    expect(
      getVariableType(analysis, {
        nodeId: 'template',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'text' }],
      }),
    ).toMatchObject({ kind: 'string' });
    expect(
      getVariableType(analysis, {
        nodeId: 'llm',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'text' }],
      }),
    ).toMatchObject({ kind: 'string' });
    expect(
      getVariableType(analysis, {
        nodeId: 'llm',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'response' }],
      }),
    ).toBeNull();
  });

  it('keeps HTTP body, knowledge records, and Agent result statically unknown', () => {
    const index = createVariableAnalysis(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('http', 'core.http_request'),
          node('knowledge', 'core.knowledge_retrieval'),
          node('agent', AGENT_NODE_TYPE),
          node('condition', CONDITION_NODE_TYPE),
        ],
        [
          edge('e1', 'start', 'http'),
          edge('e2', 'http', 'knowledge'),
          edge('e3', 'knowledge', 'agent'),
          edge('e4', 'agent', 'condition'),
        ],
      ),
    );
    expect(
      getVariableType(index, {
        nodeId: 'http',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'statusCode' }],
      }),
    ).toMatchObject({ kind: 'number' });
    expect(
      getVariableType(index, {
        nodeId: 'http',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'body' }],
      }),
    ).toMatchObject({ kind: 'unknown' });
    expect(
      getVariableType(index, {
        nodeId: 'knowledge',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'context' }],
      }),
    ).toMatchObject({ kind: 'string' });
    expect(
      getVariableType(index, {
        nodeId: 'knowledge',
        outputPort: 'output',
        path: [
          { kind: 'property', name: 'results' },
          { kind: 'index', index: 0 },
        ],
      }),
    ).toMatchObject({ kind: 'object' });
    expect(
      getVariableType(index, {
        nodeId: 'knowledge',
        outputPort: 'output',
        path: [
          { kind: 'property', name: 'citations' },
          { kind: 'index', index: 0 },
          { kind: 'property', name: 'page' },
        ],
      }),
    ).toMatchObject({ kind: 'number', optional: true });
    expect(
      getVariableType(index, {
        nodeId: 'agent',
        outputPort: 'output',
        path: [{ kind: 'property', name: 'result' }],
      }),
    ).toMatchObject({ kind: 'unknown' });
    expect(
      getVariableType(index, {
        nodeId: 'condition',
        outputPort: 'true',
        path: [{ kind: 'property', name: 'result' }],
      }),
    ).toMatchObject({ kind: 'boolean' });
    expect(
      getVariableType(index, {
        nodeId: 'condition',
        outputPort: 'false',
        path: [{ kind: 'property', name: 'result' }],
      }),
    ).toMatchObject({ kind: 'boolean' });
  });

  it('compares string, number, boolean, object, array, null and unknown types explicitly', () => {
    const type = (kind: VariableValueType['kind']): VariableValueType => ({ kind });
    for (const kind of ['string', 'number', 'boolean', 'object', 'null'] as const) {
      expect(isVariableTypeCompatible(type(kind), type(kind))).toBe('compatible');
    }
    expect(
      isVariableTypeCompatible(
        { kind: 'array', items: { kind: 'number' } },
        { kind: 'array', items: { kind: 'number' } },
      ),
    ).toBe('compatible');
    expect(isVariableTypeCompatible(type('number'), type('string'))).toBe('incompatible');
    expect(isVariableTypeCompatible(type('unknown'), type('string'))).toBe('unknown');
    expect(isVariableTypeCompatible(type('unknown'), type('unknown'))).toBe('unknown');
    expect(isVariableTypeCompatible({ kind: 'string', optional: true }, { kind: 'string' })).toBe(
      'incompatible',
    );
    expect(
      isVariableTypeCompatible(
        { kind: 'string', optional: true },
        { kind: 'string', optional: true },
      ),
    ).toBe('compatible');
  });

  it('compares nested object properties and array item types', () => {
    const source: VariableValueType = {
      kind: 'object',
      properties: { profile: { kind: 'object', properties: { name: { kind: 'string' } } } },
    };
    const target: VariableValueType = {
      kind: 'object',
      properties: { profile: { kind: 'object', properties: { name: { kind: 'string' } } } },
    };
    expect(isVariableTypeCompatible(source, target)).toBe('compatible');
    expect(
      isVariableTypeCompatible(
        { kind: 'array', items: { kind: 'number' } },
        { kind: 'array', items: { kind: 'string' } },
      ),
    ).toBe('incompatible');
  });

  it('lists nested output paths with their static type and optional marker', () => {
    const candidates = getVariableCandidates(analysis, 'template', { kind: 'string' });
    expect(candidates).toContainEqual(
      expect.objectContaining({
        sourceNodeId: 'start',
        pathLabel: 'output.message',
        status: 'available',
        valueType: { kind: 'string', optional: false },
      }),
    );
    expect(candidates).toContainEqual(
      expect.objectContaining({
        sourceNodeId: 'template',
        pathLabel: 'output.text',
        status: 'self_reference',
      }),
    );
  });
});

describe('variable scope and validation', () => {
  const simpleWorkflow = () =>
    definition(
      [
        node('start', START_NODE_TYPE),
        node('template', TEMPLATE_NODE_TYPE),
        node('llm', LLM_NODE_TYPE),
        node('end', END_NODE_TYPE),
      ],
      [edge('e1', 'start', 'template'), edge('e2', 'template', 'llm'), edge('e3', 'llm', 'end')],
      startInputs,
    );

  it('accepts a direct upstream Start input', () => {
    const result = validateVariableText(
      createVariableAnalysis(simpleWorkflow()),
      'Hello {{start.output.message}}',
      'template',
      { kind: 'string' },
      'template',
    );
    expect(result.valid).toBe(true);
    expect(result.references).toHaveLength(1);
  });

  it('accepts a multi-hop upstream Template output', () => {
    const issue = validateVariableReference(
      createVariableAnalysis(simpleWorkflow()),
      { nodeId: 'template', outputPort: 'output', path: [{ kind: 'property', name: 'text' }] },
      'end',
      { kind: 'string' },
    );
    expect(issue).toBeNull();
  });

  it('keeps references stable when a source node display name changes', () => {
    const workflow = simpleWorkflow();
    const start = workflow.nodes.find((item) => item.id === 'start');
    if (!start) throw new Error('Expected Start node');
    start.config = { ...start.config, name: 'Renamed entry point', customMetadata: 'preserved' };
    const template = workflow.nodes.find((item) => item.id === 'template');
    if (!template) throw new Error('Expected Template node');
    template.config = { ...template.config, template: 'Hello {{start.output.message}}' };
    const originalTemplateConfig = structuredClone(template.config);

    const result = validateVariableText(
      createVariableAnalysis(workflow),
      String(template.config.template),
      'template',
      { kind: 'string' },
    );

    expect(result.valid).toBe(true);
    expect(result.references[0]?.nodeId).toBe('start');
    expect(workflow.nodes.find((item) => item.id === 'start')?.id).toBe('start');
    expect(workflow.nodes.find((item) => item.id === 'start')?.config).toMatchObject({
      name: 'Renamed entry point',
      customMetadata: 'preserved',
    });
    expect(template.config).toEqual(originalTemplateConfig);
  });

  it('exposes direct and transitive upstream node analysis from WorkflowDefinition edges', () => {
    const analysis = createVariableAnalysis(simpleWorkflow());
    expect(getDirectUpstreamNodeIds(analysis, 'template')).toEqual(['start']);
    expect(getTransitiveUpstreamNodeIds(analysis, 'llm')).toEqual(['start', 'template']);
    expect(isLegalVariableSource(analysis, 'start', 'llm')).toBe(true);
    expect(isLegalVariableSource(analysis, 'end', 'template')).toBe(false);
  });

  it('rejects a self reference', () => {
    const issue = validateVariableReference(
      createVariableAnalysis(simpleWorkflow()),
      { nodeId: 'template', outputPort: 'output', path: [{ kind: 'property', name: 'text' }] },
      'template',
      { kind: 'string' },
    );
    expect(issue?.code).toBe('self_reference');
  });

  it('rejects a downstream reference', () => {
    const issue = validateVariableReference(
      createVariableAnalysis(simpleWorkflow()),
      { nodeId: 'llm', outputPort: 'output', path: [{ kind: 'property', name: 'text' }] },
      'template',
      { kind: 'string' },
    );
    expect(issue?.code).toBe('downstream_reference');
  });

  it('rejects references to a deleted or nonexistent source node', () => {
    const issue = validateVariableText(
      createVariableAnalysis(simpleWorkflow()),
      'Still here: {{deleted.output.text}}',
      'template',
      { kind: 'string' },
    ).issues[0];
    expect(issue).toMatchObject({ code: 'missing_node', sourceNodeId: 'deleted' });
  });

  it('rejects missing output ports and fields', () => {
    const analysis = createVariableAnalysis(simpleWorkflow());
    expect(
      validateVariableReference(
        analysis,
        { nodeId: 'start', outputPort: 'bad', path: [] },
        'template',
      )?.code,
    ).toBe('invalid_port');
    expect(
      validateVariableReference(
        analysis,
        { nodeId: 'start', outputPort: 'output', path: [{ kind: 'property', name: 'absent' }] },
        'template',
      )?.code,
    ).toBe('field_not_found');
  });

  it('reports incompatible typed references rather than coercing them to strings', () => {
    const issue = validateVariableText(
      createVariableAnalysis(simpleWorkflow()),
      '{{start.output.userId}}',
      'template',
      { kind: 'string' },
      'template',
    ).issues[0];
    expect(issue).toMatchObject({
      code: 'type_mismatch',
      fieldPath: 'template',
      sourceNodeId: 'start',
    });
  });

  it('marks unknown output fields as unknown instead of inventing their shape', () => {
    const workflow = definition(
      [
        node('start', START_NODE_TYPE),
        node('agent', AGENT_NODE_TYPE),
        node('template', TEMPLATE_NODE_TYPE),
      ],
      [edge('e1', 'start', 'agent'), edge('e2', 'agent', 'template')],
    );
    const issue = validateVariableText(
      createVariableAnalysis(workflow),
      '{{agent.output.result.name}}',
      'template',
      { kind: 'string' },
    ).issues[0];
    expect(issue?.code).toBe('unknown_type');
  });

  it('rejects a reference after its upstream connection is removed', () => {
    const workflow = simpleWorkflow();
    workflow.edges = workflow.edges.filter((item) => item.id !== 'e1');
    const result = validateVariableText(
      createVariableAnalysis(workflow),
      '{{start.output.message}}',
      'template',
      { kind: 'string' },
    );
    expect(result.issues[0]?.code).toBe('unreachable');
    expect(result.references[0]?.raw).toBe('{{start.output.message}}');
  });

  it('rejects edges with ports that are not declared by node contracts', () => {
    const workflow = simpleWorkflow();
    workflow.edges[0] = edge('e1', 'start', 'template', 'invalid', 'input');
    const analysis = createVariableAnalysis(workflow);
    expect(analysis.validEdges).toHaveLength(2);
    expect(
      validateVariableText(analysis, '{{start.output.message}}', 'template', { kind: 'string' })
        .issues[0]?.code,
    ).toBe('unreachable');
  });

  it('marks mutually exclusive Condition branches and conditional joins conservatively', () => {
    const exclusive = definition(
      [
        node('start', START_NODE_TYPE),
        node('condition', CONDITION_NODE_TYPE),
        node('true-node', TEMPLATE_NODE_TYPE),
        node('false-node', TEMPLATE_NODE_TYPE),
      ],
      [
        edge('entry', 'start', 'condition'),
        edge('true', 'condition', 'true-node', 'true'),
        edge('false', 'condition', 'false-node', 'false'),
      ],
      startInputs,
    );
    const branchAnalysis = createVariableAnalysis(exclusive);
    expect(
      validateVariableText(branchAnalysis, '{{false-node.output.text}}', 'true-node', {
        kind: 'string',
      }).issues[0]?.code,
    ).toBe('branch_conflict');
    expect(
      validateVariableText(branchAnalysis, '{{condition.true.result}}', 'true-node', {
        kind: 'boolean',
      }).valid,
    ).toBe(true);
    expect(
      validateVariableText(branchAnalysis, '{{condition.true.result}}', 'false-node', {
        kind: 'boolean',
      }).issues[0]?.code,
    ).toBe('branch_conflict');
    expect(
      validateVariableText(branchAnalysis, '{{condition.false.result}}', 'true-node', {
        kind: 'boolean',
      }).issues[0]?.code,
    ).toBe('branch_conflict');
    expect(
      getVariableCandidates(branchAnalysis, 'false-node', { kind: 'boolean' }).find(
        (candidate) => candidate.formatted === '{{condition.true.result}}',
      )?.status,
    ).toBe('branch_conflict');
    expect(
      getVariableCandidates(branchAnalysis, 'true-node', { kind: 'string' }).find(
        (item) => item.sourceNodeId === 'false-node' && item.pathLabel === 'output.text',
      )?.status,
    ).toBe('branch_conflict');

    const joined = definition(
      [
        node('condition', CONDITION_NODE_TYPE),
        node('true-node', TEMPLATE_NODE_TYPE),
        node('false-node', TEMPLATE_NODE_TYPE),
        node('join', LLM_NODE_TYPE),
      ],
      [
        edge('true', 'condition', 'true-node', 'true'),
        edge('false', 'condition', 'false-node', 'false'),
        edge('join-true', 'true-node', 'join'),
        edge('join-false', 'false-node', 'join'),
      ],
    );
    expect(
      validateVariableText(createVariableAnalysis(joined), '{{true-node.output.text}}', 'join', {
        kind: 'string',
      }).issues[0]?.code,
    ).toBe('conditional');
    expect(
      validateVariableText(createVariableAnalysis(joined), '{{condition.true.result}}', 'join', {
        kind: 'boolean',
      }).issues[0]?.code,
    ).toBe('conditional');
  });

  it('classifies candidate types and availability with explicit reasons', () => {
    const candidates = getVariableCandidates(createVariableAnalysis(simpleWorkflow()), 'template', {
      kind: 'string',
    });
    expect(
      candidates.find(
        (item) => item.sourceNodeId === 'start' && item.pathLabel === 'output.userId',
      ),
    ).toMatchObject({ status: 'type_mismatch' });
    expect(
      candidates.find((item) => item.sourceNodeId === 'llm' && item.pathLabel === 'output.text'),
    ).toMatchObject({ status: 'downstream_reference' });
    expect(
      candidates.find(
        (item) => item.sourceNodeId === 'start' && item.pathLabel === 'output.message',
      )?.reason,
    ).toContain('合法上游');
  });

  it('marks a branch value conditional when the target also has a bypass route', () => {
    const workflow = definition(
      [
        node('start', START_NODE_TYPE),
        node('condition', CONDITION_NODE_TYPE),
        node('true-node', TEMPLATE_NODE_TYPE),
        node('false-node', TEMPLATE_NODE_TYPE),
        node('target', TEMPLATE_NODE_TYPE),
        node('end', END_NODE_TYPE),
      ],
      [
        edge('entry', 'start', 'condition'),
        edge('direct-target', 'start', 'target'),
        edge('true-branch', 'condition', 'true-node', 'true'),
        edge('false-branch', 'condition', 'false-node', 'false'),
        edge('true-target', 'true-node', 'target'),
        edge('false-end', 'false-node', 'end'),
        edge('target-end', 'target', 'end'),
      ],
      startInputs,
    );
    const result = validateVariableText(
      createVariableAnalysis(workflow),
      'from branch: {{true-node.output.text}}',
      'target',
      { kind: 'string' },
    );
    expect(result.issues[0]?.code).toBe('conditional');
    expect(result.references[0]?.raw).toBe('{{true-node.output.text}}');
  });

  it('does not recurse forever on legacy cyclic data', () => {
    const workflow = definition(
      [node('a', TEMPLATE_NODE_TYPE), node('b', TEMPLATE_NODE_TYPE), node('end', END_NODE_TYPE)],
      [edge('ab', 'a', 'b'), edge('ba', 'b', 'a'), edge('be', 'b', 'end')],
    );
    const analysis = createVariableAnalysis(workflow);
    expect(analysis.descendants.get('a')?.has('end')).toBe(true);
    expect(
      validateVariableText(analysis, '{{b.output.text}}', 'a', { kind: 'string' }).issues[0]?.code,
    ).toBe('cyclic_dependency');
  });

  it('integrates Start → Template → LLM → End references and preserves text after deletions', () => {
    const workflow = simpleWorkflow();
    workflow.nodes[1]!.config = {
      name: 'Template',
      template: 'Question: {{start.output.message}}',
    };
    workflow.nodes[2]!.config = { name: 'LLM', prompt: 'Answer: {{template.output.text}}' };
    let analysis = createVariableAnalysis(workflow);
    expect(
      validateVariableText(analysis, String(workflow.nodes[1]!.config.template), 'template', {
        kind: 'string',
      }).valid,
    ).toBe(true);
    expect(
      validateVariableText(analysis, String(workflow.nodes[2]!.config.prompt), 'llm', {
        kind: 'string',
      }).valid,
    ).toBe(true);

    workflow.nodes = workflow.nodes.filter((item) => item.id !== 'start');
    workflow.edges = workflow.edges.filter(
      (item) => item.source !== 'start' && item.target !== 'start',
    );
    analysis = createVariableAnalysis(workflow);
    const templateNode = workflow.nodes.find((item) => item.id === 'template');
    expect(templateNode?.config.template).toBe('Question: {{start.output.message}}');
    expect(
      validateVariableText(analysis, String(templateNode?.config.template), 'template', {
        kind: 'string',
      }).issues[0]?.code,
    ).toBe('missing_node');
  });

  it('keeps legacy placeholder output unknown and reports unknown node references', () => {
    const workflow = definition(
      [
        node('start', START_NODE_TYPE),
        node('legacy', 'core.placeholder'),
        node('custom', 'vendor.unknown'),
        node('end', END_NODE_TYPE),
      ],
      [edge('e1', 'start', 'legacy'), edge('e2', 'legacy', 'end')],
    );
    const analysis = createVariableAnalysis(workflow);
    expect(validateVariableText(analysis, '{{legacy.output.value}}', 'end').issues[0]?.code).toBe(
      'unknown_type',
    );
    expect(validateVariableText(analysis, '{{custom.output.value}}', 'end').issues[0]?.code).toBe(
      'unknown_node',
    );
  });
});
