import { describe, expect, it } from 'vitest';
import {
  END_NODE_TYPE,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
  CONDITION_NODE_TYPE,
  getNodeDefinition,
  createNodeRegistry,
} from '@agentflow/node-contracts';
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNodeInstance,
} from '@agentflow/workflow-schema';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import {
  analyzeConditionBranches,
  classifyJoinReadiness,
  createWorkflowGraphIndex,
  detectCycles,
  getReachableNodeIds,
  topologicalSort,
  validateWorkflowGraph,
  wouldCreateCycle,
} from '../src/index.js';

function node(id: string, type: string): WorkflowNodeInstance {
  return {
    id,
    type,
    definitionVersion: getNodeDefinition(type)?.version ?? 1,
    config: { name: id },
  };
}

function edge(
  source: string,
  target: string,
  sourcePort = 'output',
  targetPort = 'input',
  id = `${source}-${sourcePort}-${target}-${targetPort}`,
): WorkflowEdge {
  return { id, source, sourcePort, target, targetPort };
}

function definition(nodes: WorkflowNodeInstance[], edges: WorkflowEdge[] = []): WorkflowDefinition {
  return { ...createEmptyWorkflowDefinition('graph-test'), nodes, edges };
}

describe('workflow graph analysis', () => {
  it.each([
    ['empty graph', [], [], 'START_MISSING'],
    ['single start node', [node('start', START_NODE_TYPE)], [], 'END_MISSING'],
    ['missing start', [node('end', END_NODE_TYPE)], [], 'START_MISSING'],
    ['missing end', [node('start', START_NODE_TYPE)], [], 'END_MISSING'],
    [
      'isolated added node warns while editing',
      [node('start', START_NODE_TYPE), node('end', END_NODE_TYPE), node('x', TEMPLATE_NODE_TYPE)],
      [edge('start', 'end')],
      'NODE_UNREACHABLE',
    ],
  ])('%s', (_name, nodes, edges, expectedCode) => {
    const result = validateWorkflowGraph(definition(nodes, edges));
    expect(result.issues.some((item) => item.code === expectedCode)).toBe(true);
  });

  it('accepts Start → End and returns a topological order', () => {
    const result = validateWorkflowGraph(
      definition(
        [node('start', START_NODE_TYPE), node('end', END_NODE_TYPE)],
        [edge('start', 'end', 'output', 'input')],
      ),
    );
    expect(result.valid).toBe(true);
    expect(result.topologicalOrder).toEqual(['start', 'end']);
  });

  it('accepts the Start → Template → LLM → End dependency chain', () => {
    const result = validateWorkflowGraph(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('template', TEMPLATE_NODE_TYPE),
          node('llm', 'core.llm'),
          node('end', END_NODE_TYPE),
        ],
        [edge('start', 'template'), edge('template', 'llm'), edge('llm', 'end')],
      ),
    );
    expect(result.valid).toBe(true);
    expect(result.topologicalOrder).toEqual(['start', 'template', 'llm', 'end']);
  });

  it.each([
    [
      'self loop',
      [node('start', START_NODE_TYPE), node('end', END_NODE_TYPE)],
      [edge('start', 'start', 'output', 'input', 'self')],
    ],
    [
      'two node loop',
      [node('start', START_NODE_TYPE), node('end', END_NODE_TYPE)],
      [edge('start', 'end'), edge('end', 'start', 'output', 'input', 'back')],
    ],
    [
      'three node loop',
      [
        node('start', START_NODE_TYPE),
        node('template', TEMPLATE_NODE_TYPE),
        node('end', END_NODE_TYPE),
      ],
      [
        edge('start', 'template'),
        edge('template', 'end'),
        edge('end', 'start', 'output', 'input', 'back'),
      ],
    ],
    [
      'disconnected local loop',
      [
        node('start', START_NODE_TYPE),
        node('end', END_NODE_TYPE),
        node('a', TEMPLATE_NODE_TYPE),
        node('b', TEMPLATE_NODE_TYPE),
      ],
      [edge('start', 'end'), edge('a', 'b'), edge('b', 'a', 'output', 'input', 'back')],
    ],
    [
      'cycle with downstream tail',
      [
        node('start', START_NODE_TYPE),
        node('end', END_NODE_TYPE),
        node('a', TEMPLATE_NODE_TYPE),
        node('b', TEMPLATE_NODE_TYPE),
        node('tail', TEMPLATE_NODE_TYPE),
      ],
      [
        edge('start', 'end'),
        edge('a', 'b'),
        edge('b', 'a', 'output', 'input', 'back'),
        edge('b', 'tail'),
      ],
    ],
  ])('detects %s', (_name, nodes, edges) => {
    const graph = createWorkflowGraphIndex(definition(nodes, edges));
    const cycles = detectCycles(graph);
    expect(cycles.length).toBeGreaterThan(0);
    expect(cycles[0]?.path[0]).toBe(cycles[0]?.path.at(-1));
    expect(topologicalSort(graph).success).toBe(false);
  });

  it('detects more than one independent cycle component', () => {
    const graph = createWorkflowGraphIndex(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('end', END_NODE_TYPE),
          node('a', TEMPLATE_NODE_TYPE),
          node('b', TEMPLATE_NODE_TYPE),
          node('c', TEMPLATE_NODE_TYPE),
          node('d', TEMPLATE_NODE_TYPE),
        ],
        [
          edge('start', 'end'),
          edge('a', 'b'),
          edge('b', 'a', 'output', 'input', 'ab-back'),
          edge('c', 'd'),
          edge('d', 'c', 'output', 'input', 'cd-back'),
        ],
      ),
    );
    expect(detectCycles(graph)).toHaveLength(2);
  });

  it('computes forward and reverse reachability without using node positions', () => {
    const graph = createWorkflowGraphIndex(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('a', TEMPLATE_NODE_TYPE),
          node('end', END_NODE_TYPE),
          node('other', TEMPLATE_NODE_TYPE),
        ],
        [edge('start', 'a'), edge('a', 'end')],
      ),
    );
    expect([...getReachableNodeIds(graph, ['start'])].sort()).toEqual(['a', 'end', 'start']);
    expect([...getReachableNodeIds(graph, ['end'], { direction: 'reverse' })].sort()).toEqual([
      'a',
      'end',
      'start',
    ]);
    expect(
      validateWorkflowGraph(graph.definition).issues.some(
        (item) => item.nodeId === 'other' && item.code === 'NODE_UNREACHABLE',
      ),
    ).toBe(true);
  });

  it('topologically sorts a branching DAG with deterministic tie breaking and no mutation', () => {
    const nodes = [
      node('z-start', START_NODE_TYPE),
      node('b', TEMPLATE_NODE_TYPE),
      node('a', TEMPLATE_NODE_TYPE),
      node('join', TEMPLATE_NODE_TYPE),
      node('end', END_NODE_TYPE),
    ];
    const edges = [
      edge('z-start', 'b'),
      edge('z-start', 'a'),
      edge('b', 'join'),
      edge('a', 'join'),
      edge('join', 'end'),
    ];
    const snapshot = structuredClone({ nodes, edges });
    const first = topologicalSort(createWorkflowGraphIndex(definition(nodes, edges)));
    const second = topologicalSort(
      createWorkflowGraphIndex(definition([...nodes].reverse(), [...edges].reverse())),
    );
    expect(first.success).toBe(true);
    expect(first.order).toEqual(second.order);
    expect(first.order.indexOf('a')).toBeLessThan(first.order.indexOf('join'));
    expect(first.order.indexOf('b')).toBeLessThan(first.order.indexOf('join'));
    expect({ nodes, edges }).toEqual(snapshot);
  });

  it('validates missing endpoints, invalid handles, wrong handle direction and duplicate connections', () => {
    const graph = validateWorkflowGraph(
      definition(
        [node('start', START_NODE_TYPE), node('end', END_NODE_TYPE)],
        [
          edge('missing', 'end', 'output', 'input', 'missing-source'),
          edge('start', 'missing', 'output', 'input', 'missing-target'),
          edge('start', 'end', 'nope', 'input', 'bad-source-handle'),
          edge('start', 'end', 'output', 'output', 'bad-target-handle'),
          edge('start', 'end', 'output', 'input', 'good'),
          edge('start', 'end', 'output', 'input', 'duplicate'),
        ],
      ),
    );
    const codes = graph.issues.map((item) => item.code);
    expect(codes).toContain('EDGE_SOURCE_NOT_FOUND');
    expect(codes).toContain('EDGE_TARGET_NOT_FOUND');
    expect(codes.filter((code) => code === 'EDGE_INVALID_HANDLE')).toHaveLength(2);
    expect(codes).toContain('EDGE_DUPLICATE');
  });

  it('reports duplicate node IDs and edge IDs structurally', () => {
    const duplicateStart = node('start', START_NODE_TYPE);
    const result = validateWorkflowGraph(
      definition(
        [duplicateStart, { ...duplicateStart }, node('end', END_NODE_TYPE)],
        [
          edge('start', 'end', 'output', 'input', 'same'),
          edge('start', 'end', 'output', 'input', 'same'),
        ],
      ),
    );
    expect(result.issues.map((item) => item.code)).toContain('NODE_DUPLICATE_ID');
    expect(result.issues.map((item) => item.code)).toContain('EDGE_ID_DUPLICATE');
  });

  it('warns for unknown node types and keeps their raw structural graph data', () => {
    const result = validateWorkflowGraph(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('legacy-unknown', 'custom.not-installed'),
          node('end', END_NODE_TYPE),
        ],
        [edge('start', 'legacy-unknown'), edge('legacy-unknown', 'end')],
      ),
    );
    expect(
      result.issues.some(
        (item) => item.code === 'NODE_UNKNOWN_TYPE' && item.severity === 'warning',
      ),
    ).toBe(true);
    expect(result.graphSummary.nodeCount).toBe(3);
    expect(result.graphSummary.edgeCount).toBe(2);
    expect(result.issues.some((item) => item.code === 'END_UNREACHABLE')).toBe(false);
  });

  it('reports unsupported historical node versions without dropping the node', () => {
    const old = { ...node('legacy', TEMPLATE_NODE_TYPE), definitionVersion: 999 };
    const result = validateWorkflowGraph(
      definition(
        [node('start', START_NODE_TYPE), old, node('end', END_NODE_TYPE)],
        [edge('start', 'legacy'), edge('legacy', 'end')],
      ),
    );
    expect(result.issues.some((item) => item.code === 'NODE_VERSION_UNSUPPORTED')).toBe(true);
    expect(result.graphSummary.nodeCount).toBe(3);
  });

  it('honors an explicit single-connection port limit only when declared', () => {
    const start = getNodeDefinition(START_NODE_TYPE);
    const end = getNodeDefinition(END_NODE_TYPE);
    if (!start || !end) throw new Error('Built-in node definitions should exist.');
    const registry = createNodeRegistry([
      {
        ...start,
        type: 'custom.source',
        title: 'Custom Source',
        inputs: [],
        outputs: [{ id: 'out', label: '输出', direction: 'output', allowMultiple: false }],
      },
      { ...end, type: 'custom.target-a', title: 'Custom Target A' },
      { ...end, type: 'custom.target-b', title: 'Custom Target B' },
    ]);
    const nodes = [
      node('source', 'custom.source'),
      node('a', 'custom.target-a'),
      node('b', 'custom.target-b'),
    ];
    const graph = createWorkflowGraphIndex(
      definition(nodes, [edge('source', 'a', 'out'), edge('source', 'b', 'out')]),
      registry,
    );
    expect(graph.issues.some((item) => item.code === 'EDGE_PORT_LIMIT')).toBe(true);
    expect(graph.validEdges).toHaveLength(1);
  });

  it('allows the existing built-in ports to keep multiple connections', () => {
    const graph = createWorkflowGraphIndex(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('a', TEMPLATE_NODE_TYPE),
          node('b', TEMPLATE_NODE_TYPE),
          node('end', END_NODE_TYPE),
        ],
        [edge('start', 'a'), edge('start', 'b'), edge('a', 'end'), edge('b', 'end')],
      ),
    );
    expect(graph.issues.some((item) => item.code === 'EDGE_PORT_LIMIT')).toBe(false);
  });

  it('rejects a new connection that closes a cycle while allowing acyclic additions', () => {
    const graph = createWorkflowGraphIndex(
      definition(
        [node('start', START_NODE_TYPE), node('a', TEMPLATE_NODE_TYPE), node('end', END_NODE_TYPE)],
        [edge('start', 'a')],
      ),
    );
    expect(wouldCreateCycle(graph, 'a', 'start')).toBe(true);
    expect(wouldCreateCycle(graph, 'a', 'end')).toBe(false);
    expect(wouldCreateCycle(graph, 'end', 'end')).toBe(true);
  });

  it('validates Start/End reachability, multiple Starts and dead ends separately', () => {
    const result = validateWorkflowGraph(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('second-start', START_NODE_TYPE),
          node('dead', TEMPLATE_NODE_TYPE),
          node('end', END_NODE_TYPE),
        ],
        [edge('start', 'dead')],
      ),
    );
    expect(
      result.issues.some((item) => item.code === 'START_MULTIPLE' && item.severity === 'error'),
    ).toBe(true);
    expect(result.issues.some((item) => item.code === 'END_UNREACHABLE')).toBe(true);
    expect(
      result.issues.some((item) => item.code === 'NODE_NO_END_PATH' && item.nodeId === 'dead'),
    ).toBe(true);
  });

  it('warns for an extra End that is disconnected when another End is reachable', () => {
    const result = validateWorkflowGraph(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('reachable-end', END_NODE_TYPE),
          node('unused-end', END_NODE_TYPE),
        ],
        [edge('start', 'reachable-end')],
      ),
    );
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: 'END_UNREACHABLE',
        severity: 'warning',
        nodeId: 'unused-end',
      }),
    );
  });

  it('analyzes Condition True/False sets and their join candidates', () => {
    const graph = createWorkflowGraphIndex(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('condition', CONDITION_NODE_TYPE),
          node('true-node', TEMPLATE_NODE_TYPE),
          node('false-node', TEMPLATE_NODE_TYPE),
          node('join', TEMPLATE_NODE_TYPE),
          node('end', END_NODE_TYPE),
        ],
        [
          edge('start', 'condition'),
          edge('condition', 'true-node', 'true'),
          edge('condition', 'false-node', 'false'),
          edge('true-node', 'join'),
          edge('false-node', 'join'),
          edge('join', 'end'),
        ],
      ),
    );
    const branch = analyzeConditionBranches(graph)[0];
    expect(branch?.trueOnlyNodeIds.has('true-node')).toBe(true);
    expect(branch?.falseOnlyNodeIds.has('false-node')).toBe(true);
    expect(branch?.joinNodeIds.has('join')).toBe(true);
    const result = validateWorkflowGraph(graph.definition);
    expect(
      result.issues.some(
        (item) => item.code === 'BRANCH_JOIN_CONDITIONAL' && item.nodeId === 'join',
      ),
    ).toBe(true);
  });

  it('warns when either Condition branch is not connected and reports source handles', () => {
    const result = validateWorkflowGraph(
      definition(
        [
          node('start', START_NODE_TYPE),
          node('condition', CONDITION_NODE_TYPE),
          node('end', END_NODE_TYPE),
        ],
        [edge('start', 'condition'), edge('condition', 'end', 'true')],
      ),
    );
    expect(
      result.issues.some(
        (item) => item.code === 'BRANCH_OUTPUT_MISSING' && item.sourceHandle === 'false',
      ),
    ).toBe(true);
  });

  it.each([
    [['pending', 'pending'], 'waiting'],
    [['succeeded', 'skipped'], 'ready'],
    [['skipped', 'skipped'], 'skipped'],
    [['failed', 'pending'], 'failed'],
  ] as const)('classifies future join input states %j as %s', (states, expected) => {
    expect(classifyJoinReadiness(states)).toBe(expected);
  });

  it('reports error locations with edge IDs, handles, and a closed cycle path', () => {
    const result = validateWorkflowGraph(
      definition(
        [node('start', START_NODE_TYPE), node('end', END_NODE_TYPE)],
        [edge('start', 'end'), edge('end', 'start', 'output', 'input', 'back')],
      ),
    );
    const cycle = result.issues.find((item) => item.code === 'GRAPH_CYCLE');
    expect(cycle?.cyclePath?.[0]).toBe(cycle?.cyclePath?.at(-1));
    expect(cycle?.relatedIds).toContain('start');
  });

  it('recomputes diagnostics from a newly built index after removing an invalid edge', () => {
    const initial = definition(
      [node('start', START_NODE_TYPE), node('end', END_NODE_TYPE)],
      [edge('start', 'end'), edge('end', 'start', 'output', 'input', 'back')],
    );
    expect(validateWorkflowGraph(initial).issues.some((item) => item.code === 'GRAPH_CYCLE')).toBe(
      true,
    );
    const repaired = { ...initial, edges: initial.edges.slice(0, 1) };
    expect(validateWorkflowGraph(repaired).issues.some((item) => item.code === 'GRAPH_CYCLE')).toBe(
      false,
    );
  });

  it('does not recurse on deep malformed historical graphs', () => {
    const nodes = Array.from({ length: 12_000 }, (_, index) =>
      node(
        `n${index}`,
        index === 0 ? START_NODE_TYPE : index === 11_999 ? END_NODE_TYPE : TEMPLATE_NODE_TYPE,
      ),
    );
    const edges = nodes.slice(0, -1).map((item, index) => edge(item.id, nodes[index + 1]!.id));
    edges.push(edge('n11999', 'n6000', 'output', 'input', 'deep-back-edge'));
    const cycles = detectCycles(createWorkflowGraphIndex(definition(nodes, edges)));
    expect(cycles.length).toBe(1);
    expect(cycles[0]?.nodeIds.length).toBeGreaterThan(5_000);
  });
});
