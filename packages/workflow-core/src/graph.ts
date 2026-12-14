import {
  CONDITION_NODE_TYPE,
  END_NODE_TYPE,
  START_NODE_TYPE,
  nodeRegistry,
} from '@agentflow/node-contracts';
import type { NodeRegistry } from '@agentflow/node-contracts';
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNodeInstance,
} from '@agentflow/workflow-schema';

export type GraphIssueSeverity = 'error' | 'warning';
export type GraphIssueCode =
  | 'GRAPH_CYCLE'
  | 'NODE_DUPLICATE_ID'
  | 'NODE_UNKNOWN_TYPE'
  | 'NODE_VERSION_UNSUPPORTED'
  | 'NODE_UNREACHABLE'
  | 'NODE_NO_END_PATH'
  | 'NODE_ISOLATED'
  | 'EDGE_ID_DUPLICATE'
  | 'EDGE_SOURCE_NOT_FOUND'
  | 'EDGE_TARGET_NOT_FOUND'
  | 'EDGE_INVALID_HANDLE'
  | 'EDGE_DUPLICATE'
  | 'EDGE_SELF_CONNECTION'
  | 'EDGE_PORT_LIMIT'
  | 'START_MISSING'
  | 'START_MULTIPLE'
  | 'END_MISSING'
  | 'END_UNREACHABLE'
  | 'BRANCH_OUTPUT_MISSING'
  | 'BRANCH_JOIN_CONDITIONAL';

export interface GraphValidationIssue {
  readonly code: GraphIssueCode;
  readonly severity: GraphIssueSeverity;
  readonly message: string;
  readonly nodeId?: string;
  readonly edgeId?: string;
  readonly sourceHandle?: string;
  readonly targetHandle?: string;
  readonly relatedIds?: readonly string[];
  readonly cyclePath?: readonly string[];
}

export interface WorkflowGraphIndex {
  readonly definition: WorkflowDefinition;
  /** First occurrence is retained for diagnostics; duplicate IDs are never considered usable. */
  readonly nodesById: ReadonlyMap<string, WorkflowNodeInstance>;
  readonly duplicateNodeIds: ReadonlySet<string>;
  /** Edges with resolvable endpoints, including bad ports, so legacy cycles remain detectable. */
  readonly structuralEdges: readonly WorkflowEdge[];
  /** Edges usable for flow reachability; unknown node ports stay opaque but diagnosable. */
  readonly controlFlowEdges: readonly WorkflowEdge[];
  readonly controlFlowEdgeSet: ReadonlySet<WorkflowEdge>;
  /** Edges with unique IDs/connections, known node versions and declared output/input ports. */
  readonly validEdges: readonly WorkflowEdge[];
  readonly validEdgeSet: ReadonlySet<WorkflowEdge>;
  readonly outgoing: ReadonlyMap<string, readonly WorkflowEdge[]>;
  readonly incoming: ReadonlyMap<string, readonly WorkflowEdge[]>;
  readonly issues: readonly GraphValidationIssue[];
}

export interface CycleDiagnostic {
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
  /** Closed path: the first node is repeated at the end. */
  readonly path: readonly string[];
}

export interface TopologicalSortResult {
  readonly success: boolean;
  readonly order: readonly string[];
  readonly cycleNodeIds: readonly string[];
}

export interface ConditionBranchAnalysis {
  readonly conditionNodeId: string;
  readonly trueNodeIds: ReadonlySet<string>;
  readonly falseNodeIds: ReadonlySet<string>;
  readonly trueOnlyNodeIds: ReadonlySet<string>;
  readonly falseOnlyNodeIds: ReadonlySet<string>;
  /** Full intersection of descendants from both mutually exclusive outputs. */
  readonly commonNodeIds: ReadonlySet<string>;
  /** First common nodes reached before another common node, useful as join candidates. */
  readonly joinNodeIds: ReadonlySet<string>;
}

export interface GraphSummary {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly startNodeIds: readonly string[];
  readonly endNodeIds: readonly string[];
  readonly cyclicNodeIds: readonly string[];
  readonly unreachableNodeIds: readonly string[];
  readonly nodesWithoutEndPath: readonly string[];
}

export interface GraphValidationResult {
  readonly valid: boolean;
  readonly issues: readonly GraphValidationIssue[];
  readonly topologicalOrder: readonly string[] | null;
  readonly graphSummary: GraphSummary;
  readonly branchAnalysis: readonly ConditionBranchAnalysis[];
}

function issue(
  code: GraphIssueCode,
  severity: GraphIssueSeverity,
  message: string,
  fields: Omit<GraphValidationIssue, 'code' | 'severity' | 'message'> = {},
): GraphValidationIssue {
  return { code, severity, message, ...fields };
}

function isKnownVersion(node: WorkflowNodeInstance, registry: Pick<NodeRegistry, 'get'>) {
  return registry.get(node.type)?.version === node.definitionVersion;
}

function edgeConnectionKey(edge: WorkflowEdge) {
  return `${edge.source}\u0000${edge.sourcePort}\u0000${edge.target}\u0000${edge.targetPort}`;
}

export function createWorkflowGraphIndex(
  definition: WorkflowDefinition,
  registry: Pick<NodeRegistry, 'get'> = nodeRegistry,
): WorkflowGraphIndex {
  const issues: GraphValidationIssue[] = [];
  const nodesById = new Map<string, WorkflowNodeInstance>();
  const duplicateNodeIds = new Set<string>();
  for (const node of definition.nodes) {
    if (nodesById.has(node.id)) {
      duplicateNodeIds.add(node.id);
      issues.push(
        issue('NODE_DUPLICATE_ID', 'error', `节点 ID 重复：${node.id}。`, { nodeId: node.id }),
      );
    } else {
      nodesById.set(node.id, node);
    }
    const nodeDefinition = registry.get(node.type);
    if (!nodeDefinition) {
      issues.push(
        issue(
          'NODE_UNKNOWN_TYPE',
          'warning',
          `节点类型“${node.type}”未知，保留原始节点并跳过端口语义校验。`,
          { nodeId: node.id },
        ),
      );
    } else if (nodeDefinition.version !== node.definitionVersion) {
      issues.push(
        issue(
          'NODE_VERSION_UNSUPPORTED',
          'warning',
          `节点 ${node.id} 的定义版本 ${node.definitionVersion} 当前不受支持。`,
          { nodeId: node.id },
        ),
      );
    }
  }

  const structuralEdges: WorkflowEdge[] = [];
  const controlFlowEdges: WorkflowEdge[] = [];
  const validEdges: WorkflowEdge[] = [];
  const outgoing = new Map<string, WorkflowEdge[]>();
  const incoming = new Map<string, WorkflowEdge[]>();
  for (const nodeId of nodesById.keys()) {
    outgoing.set(nodeId, []);
    incoming.set(nodeId, []);
  }
  const seenEdgeIds = new Set<string>();
  const seenConnections = new Set<string>();
  const outputUse = new Map<string, WorkflowEdge[]>();
  const inputUse = new Map<string, WorkflowEdge[]>();
  const edgeValidity = new Map<WorkflowEdge, boolean>();

  for (const edge of definition.edges) {
    let valid = true;
    let controlFlowValid = true;
    if (seenEdgeIds.has(edge.id)) {
      valid = false;
      controlFlowValid = false;
      issues.push(
        issue('EDGE_ID_DUPLICATE', 'error', `连线 ID 重复：${edge.id}。`, { edgeId: edge.id }),
      );
    } else seenEdgeIds.add(edge.id);

    const connectionKey = edgeConnectionKey(edge);
    if (seenConnections.has(connectionKey)) {
      valid = false;
      controlFlowValid = false;
      issues.push(
        issue('EDGE_DUPLICATE', 'error', '存在完全重复的连线。', {
          edgeId: edge.id,
          sourceHandle: edge.sourcePort,
          targetHandle: edge.targetPort,
        }),
      );
    } else seenConnections.add(connectionKey);

    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    if (!source) {
      valid = false;
      controlFlowValid = false;
      issues.push(
        issue('EDGE_SOURCE_NOT_FOUND', 'error', `连线 ${edge.id} 的来源节点不存在。`, {
          edgeId: edge.id,
          sourceHandle: edge.sourcePort,
          targetHandle: edge.targetPort,
        }),
      );
    }
    if (!target) {
      valid = false;
      controlFlowValid = false;
      issues.push(
        issue('EDGE_TARGET_NOT_FOUND', 'error', `连线 ${edge.id} 的目标节点不存在。`, {
          edgeId: edge.id,
          sourceHandle: edge.sourcePort,
          targetHandle: edge.targetPort,
        }),
      );
    }
    if (source && duplicateNodeIds.has(source.id)) {
      valid = false;
      controlFlowValid = false;
    }
    if (target && duplicateNodeIds.has(target.id)) {
      valid = false;
      controlFlowValid = false;
    }

    if (source && target && !duplicateNodeIds.has(source.id) && !duplicateNodeIds.has(target.id)) {
      structuralEdges.push(edge);
      outgoing.get(source.id)?.push(edge);
      incoming.get(target.id)?.push(edge);
      if (source.id === target.id) {
        valid = false;
        issues.push(
          issue('EDGE_SELF_CONNECTION', 'error', '节点不能连接到自身。', {
            nodeId: source.id,
            edgeId: edge.id,
            sourceHandle: edge.sourcePort,
            targetHandle: edge.targetPort,
          }),
        );
      }

      const sourceDefinition = registry.get(source.type);
      const targetDefinition = registry.get(target.type);
      const sourceKnown = sourceDefinition?.version === source.definitionVersion;
      const targetKnown = targetDefinition?.version === target.definitionVersion;
      if (sourceKnown && !sourceDefinition.outputs.some((port) => port.id === edge.sourcePort)) {
        valid = false;
        controlFlowValid = false;
        issues.push(
          issue(
            'EDGE_INVALID_HANDLE',
            'error',
            `来源端口“${edge.sourcePort}”不存在或不是输出端口。`,
            {
              edgeId: edge.id,
              nodeId: source.id,
              sourceHandle: edge.sourcePort,
              targetHandle: edge.targetPort,
            },
          ),
        );
      }
      if (targetKnown && !targetDefinition.inputs.some((port) => port.id === edge.targetPort)) {
        valid = false;
        controlFlowValid = false;
        issues.push(
          issue(
            'EDGE_INVALID_HANDLE',
            'error',
            `目标端口“${edge.targetPort}”不存在或不是输入端口。`,
            {
              edgeId: edge.id,
              nodeId: target.id,
              sourceHandle: edge.sourcePort,
              targetHandle: edge.targetPort,
            },
          ),
        );
      }
      if (!sourceKnown || !targetKnown) valid = false;
      if (sourceKnown && sourceDefinition.outputs.some((port) => port.id === edge.sourcePort)) {
        const key = `${source.id}\u0000${edge.sourcePort}`;
        outputUse.set(key, [...(outputUse.get(key) ?? []), edge]);
      }
      if (targetKnown && targetDefinition.inputs.some((port) => port.id === edge.targetPort)) {
        const key = `${target.id}\u0000${edge.targetPort}`;
        inputUse.set(key, [...(inputUse.get(key) ?? []), edge]);
      }
      if (controlFlowValid) controlFlowEdges.push(edge);
    }
    edgeValidity.set(edge, valid);
  }

  for (const [key, uses] of outputUse) {
    const separator = key.indexOf('\u0000');
    const nodeId = key.slice(0, separator);
    const portId = key.slice(separator + 1);
    const node = nodesById.get(nodeId);
    const port = node && registry.get(node.type)?.outputs.find((item) => item.id === portId);
    if (port?.allowMultiple === false && uses.length > 1) {
      for (const edge of uses.slice(1)) {
        edgeValidity.set(edge, false);
        issues.push(
          issue('EDGE_PORT_LIMIT', 'error', `输出端口“${port.label}”只允许一条连线。`, {
            nodeId,
            edgeId: edge.id,
            sourceHandle: portId,
          }),
        );
      }
    }
  }
  for (const [key, uses] of inputUse) {
    const separator = key.indexOf('\u0000');
    const nodeId = key.slice(0, separator);
    const portId = key.slice(separator + 1);
    const node = nodesById.get(nodeId);
    const port = node && registry.get(node.type)?.inputs.find((item) => item.id === portId);
    if (port?.allowMultiple === false && uses.length > 1) {
      for (const edge of uses.slice(1)) {
        edgeValidity.set(edge, false);
        issues.push(
          issue('EDGE_PORT_LIMIT', 'error', `输入端口“${port.label}”只允许一条连线。`, {
            nodeId,
            edgeId: edge.id,
            targetHandle: portId,
          }),
        );
      }
    }
  }

  for (const edge of definition.edges) if (edgeValidity.get(edge)) validEdges.push(edge);
  const sortEdges = (edges: WorkflowEdge[]) => edges.sort((a, b) => a.id.localeCompare(b.id));
  for (const edges of outgoing.values()) sortEdges(edges);
  for (const edges of incoming.values()) sortEdges(edges);

  return {
    definition,
    nodesById,
    duplicateNodeIds,
    structuralEdges,
    controlFlowEdges,
    controlFlowEdgeSet: new Set(controlFlowEdges),
    validEdges,
    validEdgeSet: new Set(validEdges),
    outgoing,
    incoming,
    issues,
  };
}

export function getReachableNodeIds(
  graph: WorkflowGraphIndex,
  startIds: readonly string[],
  options: {
    readonly direction?: 'forward' | 'reverse';
    readonly excludeEdgeId?: string;
    readonly excludeEdgeIds?: ReadonlySet<string>;
    readonly blockedNodeIds?: ReadonlySet<string>;
    readonly edgeKind?: 'valid' | 'controlFlow';
  } = {},
): Set<string> {
  const direction = options.direction ?? 'forward';
  const visited = new Set<string>();
  const queue = [...startIds].filter(
    (id) => graph.nodesById.has(id) && !options.blockedNodeIds?.has(id),
  );
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const id = queue[cursor];
    if (!id || visited.has(id)) continue;
    visited.add(id);
    const edges = direction === 'forward' ? graph.outgoing.get(id) : graph.incoming.get(id);
    for (const edge of edges ?? []) {
      if (
        edge.id === options.excludeEdgeId ||
        options.excludeEdgeIds?.has(edge.id) ||
        !(options.edgeKind === 'controlFlow' ? graph.controlFlowEdgeSet : graph.validEdgeSet).has(
          edge,
        )
      )
        continue;
      const nextId = direction === 'forward' ? edge.target : edge.source;
      if (options.blockedNodeIds?.has(nextId)) continue;
      if (!visited.has(nextId)) queue.push(nextId);
    }
  }
  return visited;
}

export function getGraphTransitiveUpstreamNodeIds(
  graph: WorkflowGraphIndex,
  targetNodeId: string,
): string[] {
  const upstream = getReachableNodeIds(graph, [targetNodeId], { direction: 'reverse' });
  upstream.delete(targetNodeId);
  return [...upstream].sort((a, b) => a.localeCompare(b));
}

function findCyclePath(
  graph: WorkflowGraphIndex,
  component: ReadonlySet<string>,
): { path: string[]; edgeIds: string[] } {
  const color = new Map<string, 0 | 1 | 2>();
  const parent = new Map<string, { nodeId: string; edgeId: string }>();
  for (const root of [...component].sort((a, b) => a.localeCompare(b))) {
    if (color.get(root)) continue;
    color.set(root, 1);
    const stack: Array<{ nodeId: string; edges: readonly WorkflowEdge[]; next: number }> = [
      {
        nodeId: root,
        edges: (graph.outgoing.get(root) ?? []).filter((edge) => component.has(edge.target)),
        next: 0,
      },
    ];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (!frame) break;
      if (frame.next >= frame.edges.length) {
        color.set(frame.nodeId, 2);
        stack.pop();
        continue;
      }
      const edge = frame.edges[frame.next];
      frame.next += 1;
      if (!edge) continue;
      const state = color.get(edge.target) ?? 0;
      if (state === 0) {
        parent.set(edge.target, { nodeId: frame.nodeId, edgeId: edge.id });
        color.set(edge.target, 1);
        stack.push({
          nodeId: edge.target,
          edges: (graph.outgoing.get(edge.target) ?? []).filter((next) =>
            component.has(next.target),
          ),
          next: 0,
        });
      } else if (state === 1) {
        const reverseNodes = [frame.nodeId];
        const reverseEdges = [edge.id];
        let current = frame.nodeId;
        while (current !== edge.target) {
          const previous = parent.get(current);
          if (!previous) break;
          reverseEdges.push(previous.edgeId);
          current = previous.nodeId;
          reverseNodes.push(current);
        }
        const path = reverseNodes.reverse();
        const edgeIds = reverseEdges.reverse();
        path.push(edge.target);
        return { path, edgeIds };
      }
    }
  }
  return { path: [], edgeIds: [] };
}

export function detectCycles(graph: WorkflowGraphIndex): readonly CycleDiagnostic[] {
  // Iterative Kosaraju keeps stack usage bounded for deeply nested or corrupt historical drafts.
  const visited = new Set<string>();
  const finished: string[] = [];
  for (const root of [...graph.nodesById.keys()].sort((a, b) => a.localeCompare(b))) {
    if (visited.has(root)) continue;
    visited.add(root);
    const stack: Array<{ nodeId: string; next: number; edges: readonly WorkflowEdge[] }> = [
      { nodeId: root, next: 0, edges: graph.outgoing.get(root) ?? [] },
    ];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (!frame) break;
      if (frame.next < frame.edges.length) {
        const edge = frame.edges[frame.next];
        frame.next += 1;
        if (edge && !visited.has(edge.target)) {
          visited.add(edge.target);
          stack.push({
            nodeId: edge.target,
            next: 0,
            edges: graph.outgoing.get(edge.target) ?? [],
          });
        }
      } else {
        finished.push(frame.nodeId);
        stack.pop();
      }
    }
  }

  const assigned = new Set<string>();
  const cycles: CycleDiagnostic[] = [];
  for (const root of finished.reverse()) {
    if (assigned.has(root)) continue;
    const component = new Set<string>();
    const stack = [root];
    assigned.add(root);
    while (stack.length) {
      const id = stack.pop();
      if (!id) continue;
      component.add(id);
      for (const edge of graph.incoming.get(id) ?? []) {
        if (!assigned.has(edge.source)) {
          assigned.add(edge.source);
          stack.push(edge.source);
        }
      }
    }
    const hasCycle =
      component.size > 1 || (graph.outgoing.get(root) ?? []).some((edge) => edge.target === root);
    if (!hasCycle) continue;
    const path = findCyclePath(graph, component);
    cycles.push({
      nodeIds: [...component].sort((a, b) => a.localeCompare(b)),
      edgeIds: path.edgeIds,
      path: path.path,
    });
  }
  return cycles;
}

function heapPush(heap: string[], value: string) {
  heap.push(value);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if ((heap[parent] ?? '').localeCompare(value) <= 0) break;
    heap[index] = heap[parent] ?? value;
    index = parent;
  }
  heap[index] = value;
}

function heapPop(heap: string[]): string | undefined {
  const first = heap[0];
  const last = heap.pop();
  if (heap.length && last !== undefined) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= heap.length) break;
      const child =
        right < heap.length && (heap[right] ?? '').localeCompare(heap[left] ?? '') < 0
          ? right
          : left;
      if ((heap[child] ?? '').localeCompare(last) >= 0) break;
      heap[index] = heap[child] ?? last;
      index = child;
    }
    heap[index] = last;
  }
  return first;
}

export function topologicalSort(graph: WorkflowGraphIndex): TopologicalSortResult {
  const indegree = new Map<string, number>([...graph.nodesById.keys()].map((id) => [id, 0]));
  for (const edge of graph.structuralEdges)
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  const ready: string[] = [];
  for (const [id, degree] of indegree) if (degree === 0) heapPush(ready, id);
  const order: string[] = [];
  while (ready.length) {
    const id = heapPop(ready);
    if (!id) continue;
    order.push(id);
    for (const edge of graph.outgoing.get(id) ?? []) {
      const degree = (indegree.get(edge.target) ?? 0) - 1;
      indegree.set(edge.target, degree);
      if (degree === 0) heapPush(ready, edge.target);
    }
  }
  const success = order.length === graph.nodesById.size && graph.duplicateNodeIds.size === 0;
  const cycleNodeIds = success
    ? []
    : [...indegree]
        .filter(([, degree]) => degree > 0)
        .map(([id]) => id)
        .sort((a, b) => a.localeCompare(b));
  return { success, order: success ? order : [], cycleNodeIds };
}

export function analyzeConditionBranches(
  graph: WorkflowGraphIndex,
): readonly ConditionBranchAnalysis[] {
  return [...graph.nodesById.values()]
    .filter((node) => node.type === CONDITION_NODE_TYPE && isKnownVersion(node, nodeRegistry))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((condition) => {
      const validConditionEdges = (graph.outgoing.get(condition.id) ?? []).filter((edge) =>
        graph.controlFlowEdgeSet.has(edge),
      );
      const trueStarts = validConditionEdges
        .filter((edge) => edge.sourcePort === 'true')
        .map((edge) => edge.target);
      const falseStarts = validConditionEdges
        .filter((edge) => edge.sourcePort === 'false')
        .map((edge) => edge.target);
      const trueNodeIds = getReachableNodeIds(graph, trueStarts, {
        excludeEdgeIds: new Set(
          validConditionEdges.filter((edge) => edge.sourcePort === 'false').map((edge) => edge.id),
        ),
        blockedNodeIds: new Set([condition.id]),
        edgeKind: 'controlFlow',
      });
      const falseNodeIds = getReachableNodeIds(graph, falseStarts, {
        excludeEdgeIds: new Set(
          validConditionEdges.filter((edge) => edge.sourcePort === 'true').map((edge) => edge.id),
        ),
        blockedNodeIds: new Set([condition.id]),
        edgeKind: 'controlFlow',
      });
      const commonNodeIds = new Set([...trueNodeIds].filter((id) => falseNodeIds.has(id)));
      const joinNodeIds = new Set(
        [...commonNodeIds].filter(
          (id) =>
            !(graph.incoming.get(id) ?? []).some(
              (edge) => graph.controlFlowEdgeSet.has(edge) && commonNodeIds.has(edge.source),
            ),
        ),
      );
      return {
        conditionNodeId: condition.id,
        trueNodeIds,
        falseNodeIds,
        trueOnlyNodeIds: new Set([...trueNodeIds].filter((id) => !falseNodeIds.has(id))),
        falseOnlyNodeIds: new Set([...falseNodeIds].filter((id) => !trueNodeIds.has(id))),
        commonNodeIds,
        joinNodeIds,
      };
    });
}

export type JoinInputState = 'pending' | 'succeeded' | 'failed' | 'skipped';
export type JoinReadiness = 'waiting' | 'ready' | 'failed' | 'skipped';

/** Contract for future join scheduling; this helper does not execute or schedule nodes. */
export function classifyJoinReadiness(states: readonly JoinInputState[]): JoinReadiness {
  if (states.some((state) => state === 'failed')) return 'failed';
  if (states.some((state) => state === 'pending')) return 'waiting';
  return states.some((state) => state === 'succeeded') ? 'ready' : 'skipped';
}

export function validateWorkflowGraph(
  definition: WorkflowDefinition,
  graph = createWorkflowGraphIndex(definition),
): GraphValidationResult {
  const issues = [...graph.issues];
  const cycles = detectCycles(graph);
  for (const cycle of cycles) {
    issues.push(
      issue('GRAPH_CYCLE', 'error', `工作流包含循环依赖：${cycle.path.join(' → ')}。`, {
        ...(cycle.nodeIds[0] ? { nodeId: cycle.nodeIds[0] } : {}),
        ...(cycle.edgeIds[0] ? { edgeId: cycle.edgeIds[0] } : {}),
        relatedIds: cycle.nodeIds,
        cyclePath: cycle.path,
      }),
    );
  }
  const starts = [...graph.nodesById.values()].filter((node) => node.type === START_NODE_TYPE);
  const ends = [...graph.nodesById.values()].filter((node) => node.type === END_NODE_TYPE);
  if (starts.length === 0)
    issues.push(issue('START_MISSING', 'error', '工作流至少需要一个 Start 节点。'));
  if (starts.length > 1)
    issues.push(
      issue('START_MULTIPLE', 'error', '当前契约规定工作流只能有一个 Start 节点。', {
        relatedIds: starts.map((node) => node.id),
      }),
    );
  if (ends.length === 0)
    issues.push(issue('END_MISSING', 'error', '工作流至少需要一个 End 节点。'));

  const reachable = getReachableNodeIds(
    graph,
    starts.map((node) => node.id),
    { edgeKind: 'controlFlow' },
  );
  const reachableEndIds = ends.filter((node) => reachable.has(node.id));
  if (starts.length && ends.length && reachableEndIds.length === 0) {
    issues.push(
      issue('END_UNREACHABLE', 'error', '没有 End 节点可从 Start 到达。', {
        relatedIds: ends.map((node) => node.id),
      }),
    );
  } else if (starts.length && reachableEndIds.length > 0) {
    for (const end of ends.filter((node) => !reachable.has(node.id))) {
      issues.push(
        issue('END_UNREACHABLE', 'warning', `End 节点 ${end.id} 当前无法从 Start 到达。`, {
          nodeId: end.id,
        }),
      );
    }
  }
  const unreachableNodeIds = [...graph.nodesById.keys()]
    .filter((id) => starts.length > 0 && !reachable.has(id))
    .sort((a, b) => a.localeCompare(b));
  for (const nodeId of unreachableNodeIds)
    issues.push(
      issue('NODE_UNREACHABLE', 'warning', `节点 ${nodeId} 当前无法从 Start 到达。`, { nodeId }),
    );

  const canReachEnd = getReachableNodeIds(
    graph,
    ends.map((node) => node.id),
    { direction: 'reverse', edgeKind: 'controlFlow' },
  );
  const nodesWithoutEndPath = [...graph.nodesById.keys()]
    .filter((id) => !canReachEnd.has(id))
    .sort((a, b) => a.localeCompare(b));
  for (const nodeId of nodesWithoutEndPath) {
    const severity = reachable.has(nodeId) ? 'error' : 'warning';
    issues.push(
      issue(
        'NODE_NO_END_PATH',
        severity,
        `${reachable.has(nodeId) ? '从 Start 可达的' : '当前不可达且'}节点 ${nodeId} 没有通向任何 End 的路径。`,
        { nodeId },
      ),
    );
  }

  for (const node of graph.nodesById.values()) {
    if (
      !graph.incoming.get(node.id)?.length &&
      !graph.outgoing.get(node.id)?.length &&
      graph.nodesById.size > 1
    ) {
      issues.push(
        issue('NODE_ISOLATED', 'warning', `节点 ${node.id} 没有任何连线。`, { nodeId: node.id }),
      );
    }
  }
  const branches = analyzeConditionBranches(graph);
  for (const branch of branches) {
    const conditionEdges = (graph.outgoing.get(branch.conditionNodeId) ?? []).filter((edge) =>
      graph.controlFlowEdgeSet.has(edge),
    );
    for (const port of ['true', 'false']) {
      if (!conditionEdges.some((edge) => edge.sourcePort === port)) {
        issues.push(
          issue(
            'BRANCH_OUTPUT_MISSING',
            'warning',
            `Condition ${branch.conditionNodeId} 的 ${port} 分支尚未连接。`,
            { nodeId: branch.conditionNodeId, sourceHandle: port },
          ),
        );
      }
    }
    for (const nodeId of branch.joinNodeIds) {
      issues.push(
        issue(
          'BRANCH_JOIN_CONDITIONAL',
          'warning',
          `节点 ${nodeId} 同时位于 Condition 的 True 与 False 路径；运行时仅等待已激活的入边。`,
          { nodeId, relatedIds: [branch.conditionNodeId] },
        ),
      );
    }
  }
  const sorted = topologicalSort(graph);
  const cyclicNodeIds = cycles
    .flatMap((cycle) => cycle.nodeIds)
    .filter((id, index, ids) => ids.indexOf(id) === index)
    .sort((a, b) => a.localeCompare(b));
  const graphSummary: GraphSummary = {
    nodeCount: graph.nodesById.size,
    edgeCount: graph.structuralEdges.length,
    startNodeIds: starts.map((node) => node.id).sort((a, b) => a.localeCompare(b)),
    endNodeIds: ends.map((node) => node.id).sort((a, b) => a.localeCompare(b)),
    cyclicNodeIds,
    unreachableNodeIds,
    nodesWithoutEndPath,
  };
  return {
    valid: !issues.some((item) => item.severity === 'error'),
    issues,
    topologicalOrder: sorted.success ? sorted.order : null,
    graphSummary,
    branchAnalysis: branches,
  };
}

export function wouldCreateCycle(
  graph: WorkflowGraphIndex,
  sourceId: string,
  targetId: string,
): boolean {
  if (sourceId === targetId) return true;
  return getReachableNodeIds(graph, [targetId], { edgeKind: 'controlFlow' }).has(sourceId);
}
