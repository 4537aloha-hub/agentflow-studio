import { describe, expect, it } from 'vitest';
import { createWorkflowGraphIndex } from '@agentflow/workflow-core';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
} from '@agentflow/workflow-schema';
import {
  BUILT_IN_NODE_DEFINITIONS,
  CONDITION_NODE_TYPE,
  END_NODE_TYPE,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
} from '@agentflow/node-contracts';
import {
  canvasToWorkflowDefinition,
  canvasToWorkflowLayout,
  createCanvasEdge,
  createCanvasNode,
  createStableNodeId,
  isValidCanvasConnection,
  isValidCanvasGraphConnection,
  mapScreenPointToFlowPoint,
  removeCanvasNode,
  renameCanvasNode,
  updateCanvasNodeConfig,
  workflowDefinitionToCanvas,
} from './workflow-canvas';
import type { EditorEdge, EditorNode } from '../types';
import { PLACEHOLDER_NODE_TYPE } from '../types';

function makeFlow() {
  const definition = createEmptyWorkflowDefinition('workflow-a');
  definition.nodes = [
    { id: 'start-1', type: START_NODE_TYPE, definitionVersion: 1, config: { name: '入口' } },
    { id: 'task-1', type: PLACEHOLDER_NODE_TYPE, definitionVersion: 1, config: { name: '任务' } },
    { id: 'end-1', type: END_NODE_TYPE, definitionVersion: 1, config: { name: '结束' } },
  ];
  definition.edges = [
    {
      id: 'edge-1',
      source: 'start-1',
      sourcePort: 'output',
      target: 'task-1',
      targetPort: 'input',
    },
  ];
  const layout = createEmptyWorkflowLayout();
  layout.positions = {
    'start-1': { x: 100, y: 80 },
    'task-1': { x: 360, y: 80 },
    'end-1': { x: 620, y: 80 },
  };
  return { definition, layout };
}

describe('workflow canvas contract adapter', () => {
  it('maps nodes, valid edges, layout positions, viewport, and unknown node types', () => {
    const { definition, layout } = makeFlow();
    definition.nodes.push({
      id: 'legacy-1',
      type: 'vendor.custom',
      definitionVersion: 7,
      config: { value: 1 },
    });
    definition.edges.push({
      id: 'broken',
      source: 'missing',
      sourcePort: 'out',
      target: 'end-1',
      targetPort: 'in',
    });
    layout.viewport = { x: -80, y: 22, zoom: 0.8 };

    const mapped = workflowDefinitionToCanvas(definition, layout);

    expect(mapped.nodes).toHaveLength(4);
    expect(mapped.nodes[3]?.data.unknownType).toBe(true);
    expect(mapped.nodes[3]?.position).toEqual({ x: 100, y: 250 });
    expect(mapped.edges.map((edge) => edge.id)).toEqual(['edge-1']);
    expect(mapped.viewport).toEqual(layout.viewport);
    expect(mapped.warnings).toContain('未在画布渲染无效连线（原数据已保留）：broken');
    expect(mapped.unmappedEdges).toEqual([expect.objectContaining({ id: 'broken' })]);
  });

  it('uses a non-overlapping default layout and empty arrays for an empty workflow', () => {
    const empty = createEmptyWorkflowDefinition('workflow-empty');
    const mapped = workflowDefinitionToCanvas(empty, createEmptyWorkflowLayout());
    expect(mapped.nodes).toEqual([]);
    expect(mapped.edges).toEqual([]);

    const { definition } = makeFlow();
    const fallback = workflowDefinitionToCanvas(definition, {
      layoutVersion: 1,
      positions: {},
      viewport: {},
    });
    expect(fallback.nodes.map((node) => node.position)).toEqual([
      { x: 100, y: 80 },
      { x: 380, y: 80 },
      { x: 660, y: 80 },
    ]);
    expect(fallback.warnings).toHaveLength(1);
  });

  it('prevents connections that close a cycle while preserving valid acyclic connections', () => {
    const { definition } = makeFlow();
    const graph = createWorkflowGraphIndex(definition);
    const nodes = [
      createCanvasNode(START_NODE_TYPE, { x: 0, y: 0 }, 'start-1'),
      createCanvasNode(PLACEHOLDER_NODE_TYPE, { x: 200, y: 0 }, 'task-1'),
      createCanvasNode(END_NODE_TYPE, { x: 400, y: 0 }, 'end-1'),
    ];
    expect(
      isValidCanvasGraphConnection(
        { source: 'task-1', sourceHandle: 'output', target: 'start-1', targetHandle: 'input' },
        nodes,
        [],
        graph,
      ),
    ).toBe(false);
    expect(
      isValidCanvasGraphConnection(
        { source: 'task-1', sourceHandle: 'output', target: 'end-1', targetHandle: 'input' },
        nodes,
        [],
        graph,
      ),
    ).toBe(true);
  });

  it('serializes contract definition separately from canvas coordinates and viewport', () => {
    const { definition, layout } = makeFlow();
    const mapped = workflowDefinitionToCanvas(definition, layout);
    const moved: EditorNode[] = mapped.nodes.map((node) =>
      node.id === 'task-1' ? { ...node, position: { x: 420, y: 140 }, selected: true } : node,
    );
    const serializedDefinition = canvasToWorkflowDefinition(definition, moved, mapped.edges);
    const serializedLayout = canvasToWorkflowLayout(moved, { x: -20, y: 10, zoom: 1.2 });

    expect(serializedDefinition.nodes[1]).toEqual(definition.nodes[1]);
    expect(serializedDefinition.edges).toEqual(definition.edges);
    expect(serializedDefinition.nodes[1]).not.toHaveProperty('position');
    expect(serializedDefinition.edges[0]).not.toHaveProperty('sourceHandle');
    expect(serializedLayout.positions['task-1']).toEqual({ x: 420, y: 140 });
    expect(serializedLayout.viewport).toEqual({ x: -20, y: 10, zoom: 1.2 });
  });

  it('creates unique node IDs and node IDs remain stable in canvas objects', () => {
    const ids = new Set(Array.from({ length: 80 }, () => createStableNodeId()));
    expect(ids.size).toBe(80);
    const node = createCanvasNode(PLACEHOLDER_NODE_TYPE, { x: 15, y: 30 }, 'node-unique');
    expect(node.id).toBe(node.data.contractNode.id);
  });

  it('creates correct defaults and direction-specific ports for Start, End, and Condition', () => {
    const start = createCanvasNode(START_NODE_TYPE, { x: 0, y: 0 }, 'start-new');
    const end = createCanvasNode(END_NODE_TYPE, { x: 0, y: 0 }, 'end-new');
    const condition = createCanvasNode(CONDITION_NODE_TYPE, { x: 0, y: 0 }, 'condition-new');

    expect(start.data.inputPorts).toEqual([]);
    expect(start.data.outputPorts.map((port) => port.id)).toEqual(['output']);
    expect(end.data.inputPorts.map((port) => port.id)).toEqual(['input']);
    expect(end.data.outputPorts).toEqual([]);
    expect(condition.data.inputPorts.map((port) => port.id)).toEqual(['input']);
    expect(condition.data.outputPorts.map((port) => port.id)).toEqual(['true', 'false']);
    expect(condition.data.config).toMatchObject({
      name: 'Condition',
      expression: '',
      operator: 'is_empty',
      compareValue: '',
    });
    expect(condition.data.contractNode.definitionVersion).toBe(1);
  });

  it('maps all eight registered types without changing WorkflowDefinition 1.0', () => {
    expect(BUILT_IN_NODE_DEFINITIONS).toHaveLength(8);
    const definition = createEmptyWorkflowDefinition('workflow-node-types');
    definition.nodes = BUILT_IN_NODE_DEFINITIONS.map(
      (nodeDefinition, index) =>
        createCanvasNode(nodeDefinition.type, { x: index * 100, y: 10 }, `node-${index}`).data
          .contractNode,
    );
    const mapped = workflowDefinitionToCanvas(definition, createEmptyWorkflowLayout());
    const result = canvasToWorkflowDefinition(definition, mapped.nodes, mapped.edges);

    expect(result.schemaVersion).toBe('1.0');
    expect(result.nodes.map((node) => node.type)).toEqual(
      BUILT_IN_NODE_DEFINITIONS.map((nodeDefinition) => nodeDefinition.type),
    );
    expect(mapped.nodes.every((node) => !node.data.unknownType)).toBe(true);
  });

  it('keeps the existing Start to End draft compatible with direction-specific ports', () => {
    const definition = createEmptyWorkflowDefinition('workflow-start-end');
    definition.nodes = [
      { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: { name: 'Start' } },
      { id: 'end', type: END_NODE_TYPE, definitionVersion: 1, config: { name: 'End' } },
    ];
    definition.edges = [
      { id: 'edge', source: 'start', sourcePort: 'output', target: 'end', targetPort: 'input' },
    ];

    const mapped = workflowDefinitionToCanvas(definition, createEmptyWorkflowLayout());

    expect(mapped.nodes[0]?.data.inputPorts).toEqual([]);
    expect(mapped.nodes[1]?.data.outputPorts).toEqual([]);
    expect(mapped.edges).toHaveLength(1);
    expect(mapped.warnings).toEqual(['2 个节点缺少保存位置，已使用默认网格位置。']);
  });

  it('preserves Condition True and False source ports in serialized edges', () => {
    const definition = createEmptyWorkflowDefinition('workflow-branches');
    definition.nodes = [
      {
        id: 'condition',
        type: CONDITION_NODE_TYPE,
        definitionVersion: 1,
        config: { name: 'Branch' },
      },
      { id: 'end-true', type: END_NODE_TYPE, definitionVersion: 1, config: { name: 'True end' } },
      { id: 'end-false', type: END_NODE_TYPE, definitionVersion: 1, config: { name: 'False end' } },
    ];
    const nodes = definition.nodes.map((node, index) =>
      createCanvasNode(node.type, { x: index * 100, y: 10 }, node.id),
    );
    const trueEdge = createCanvasEdge(
      { source: 'condition', sourceHandle: 'true', target: 'end-true', targetHandle: 'input' },
      'edge-true',
    );
    const falseEdge = createCanvasEdge(
      { source: 'condition', sourceHandle: 'false', target: 'end-false', targetHandle: 'input' },
      'edge-false',
    );
    const result = canvasToWorkflowDefinition(definition, nodes, [trueEdge!, falseEdge!]);

    expect(result.edges.map((edge) => edge.sourcePort)).toEqual(['true', 'false']);
  });

  it('keeps unknown node data and inferred handles in the compatibility view', () => {
    const definition = createEmptyWorkflowDefinition('workflow-unknown');
    definition.nodes = [
      {
        id: 'vendor-node',
        type: 'vendor.custom',
        definitionVersion: 7,
        config: { nested: { retained: true }, name: 'Custom' },
      },
      { id: 'end', type: END_NODE_TYPE, definitionVersion: 1, config: { name: 'End' } },
    ];
    definition.edges = [
      {
        id: 'vendor-edge',
        source: 'vendor-node',
        sourcePort: 'custom-output',
        target: 'end',
        targetPort: 'input',
      },
    ];
    const mapped = workflowDefinitionToCanvas(definition, createEmptyWorkflowLayout());
    const result = canvasToWorkflowDefinition(definition, mapped.nodes, mapped.edges);

    expect(mapped.nodes[0]?.data.unknownType).toBe(true);
    expect(mapped.nodes[0]?.type).toBe('unknown');
    expect(mapped.nodes[0]?.data.outputPorts.map((port) => port.id)).toEqual([
      'output',
      'custom-output',
    ]);
    expect(result.nodes[0]).toEqual(definition.nodes[0]);
    expect(result.edges).toEqual(definition.edges);
  });

  it('renders an unsupported version of a known node as unknown without rewriting its contract', () => {
    const definition = createEmptyWorkflowDefinition('workflow-unknown-version');
    definition.nodes = [
      { id: 'start-v9', type: START_NODE_TYPE, definitionVersion: 9, config: { payload: 'keep' } },
    ];
    const mapped = workflowDefinitionToCanvas(definition, createEmptyWorkflowLayout());
    const result = canvasToWorkflowDefinition(definition, mapped.nodes, mapped.edges);

    expect(mapped.nodes[0]?.data.unknownType).toBe(true);
    expect(result.nodes).toEqual(definition.nodes);
  });

  it('cleans all attached edges when a node is removed', () => {
    const { definition, layout } = makeFlow();
    const mapped = workflowDefinitionToCanvas(definition, layout);
    const detachedEdge: EditorEdge = {
      id: 'edge-2',
      source: 'task-1',
      sourceHandle: 'output',
      target: 'end-1',
      targetHandle: 'input',
    };
    const cleaned = removeCanvasNode(mapped.nodes, [...mapped.edges, detachedEdge], 'task-1');
    expect(cleaned.nodes.map((node) => node.id)).not.toContain('task-1');
    expect(cleaned.edges).toEqual([]);
  });

  it('rejects missing nodes, wrong handle direction, self-links, and duplicate connections', () => {
    const { definition, layout } = makeFlow();
    const mapped = workflowDefinitionToCanvas(definition, layout);
    const base = {
      source: 'start-1',
      sourceHandle: 'output',
      target: 'task-1',
      targetHandle: 'input',
    };
    expect(isValidCanvasConnection(base, mapped.nodes, mapped.edges)).toBe(false);
    expect(
      isValidCanvasConnection({ ...base, target: 'missing' }, mapped.nodes, mapped.edges),
    ).toBe(false);
    expect(
      isValidCanvasConnection(
        { ...base, source: 'task-1', sourceHandle: 'input' },
        mapped.nodes,
        mapped.edges,
      ),
    ).toBe(false);
    expect(
      isValidCanvasConnection(
        { ...base, target: 'start-1', targetHandle: 'input' },
        mapped.nodes,
        mapped.edges,
      ),
    ).toBe(false);
    expect(
      isValidCanvasConnection(
        { ...base, target: 'task-1', targetHandle: 'unknown' },
        mapped.nodes,
        mapped.edges,
      ),
    ).toBe(false);
  });

  it('accepts a unique output-to-input connection and serializes stable port IDs', () => {
    const { definition, layout } = makeFlow();
    const mapped = workflowDefinitionToCanvas(definition, layout);
    const connection = {
      source: 'task-1',
      sourceHandle: 'output',
      target: 'end-1',
      targetHandle: 'input',
    };
    expect(isValidCanvasConnection(connection, mapped.nodes, mapped.edges)).toBe(true);
    const edge = createCanvasEdge(connection, 'edge-unique');
    expect(edge).not.toBeNull();
    const result = canvasToWorkflowDefinition(definition, mapped.nodes, [...mapped.edges, edge!]);
    expect(result.edges.at(-1)).toEqual({
      id: 'edge-unique',
      source: 'task-1',
      sourcePort: 'output',
      target: 'end-1',
      targetPort: 'input',
    });
  });

  it('does not reject a newly added edge while Vue Flow validates that edge against controlled state', () => {
    const { definition, layout } = makeFlow();
    const mapped = workflowDefinitionToCanvas(definition, layout);
    const connection = {
      source: 'task-1',
      sourceHandle: 'output',
      target: 'end-1',
      targetHandle: 'input',
    };
    const edge = createCanvasEdge(connection, 'edge-new');
    expect(edge).not.toBeNull();

    expect(isValidCanvasConnection(edge!, mapped.nodes, [edge!], edge!.id)).toBe(true);
    expect(
      isValidCanvasConnection(
        { ...edge!, id: 'edge-duplicate' },
        mapped.nodes,
        [edge!],
        'edge-duplicate',
      ),
    ).toBe(false);
  });

  it('updates node display names without changing the workflow node identity', () => {
    const node = createCanvasNode(PLACEHOLDER_NODE_TYPE, { x: 1, y: 2 }, 'task-1');
    const renamed = renameCanvasNode([node], 'task-1', '  新名称  ')[0];
    expect(renamed?.data.name).toBe('新名称');
    expect(renamed?.data.config).toEqual({ name: '新名称', summary: '画布交互占位节点' });
    expect(renamed?.data.contractNode.id).toBe('task-1');
    expect(renamed?.data.contractNode.config).toEqual(renamed?.data.config);
  });

  it('applies configuration immutably to canvas and workflow contract state', () => {
    const original = createCanvasNode(TEMPLATE_NODE_TYPE, { x: 10, y: 20 }, 'template-config');
    const config = {
      name: 'Reply template',
      summary: 'Updated summary',
      template: 'Hello {{input.name}}',
    };
    const updated = updateCanvasNodeConfig([original], original.id, config)[0];

    expect(updated).not.toBe(original);
    expect(updated?.data).not.toBe(original.data);
    expect(original.data.config).toMatchObject({ template: '' });
    expect(updated?.data.config).toEqual(config);
    expect(updated?.data.contractNode.config).toEqual(config);
    expect(updated?.data.name).toBe('Reply template');
    expect(updated?.data.summary).toBe('Updated summary');
    expect(
      canvasToWorkflowDefinition(createEmptyWorkflowDefinition('wf'), [updated!], []).nodes[0]
        ?.config,
    ).toEqual(config);
  });

  it('passes screen coordinates through Vue Flow viewport conversion for zoom-aware drop placement', () => {
    const screenToFlowPosition = (point: { x: number; y: number }) => ({
      x: (point.x + 50) / 2,
      y: (point.y - 10) / 2,
    });
    expect(mapScreenPointToFlowPoint({ x: 450, y: 290 }, screenToFlowPosition)).toEqual({
      x: 250,
      y: 140,
    });
  });
});
