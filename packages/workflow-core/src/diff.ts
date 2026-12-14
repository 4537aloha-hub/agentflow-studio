import type { JsonValue } from '@agentflow/shared-types';
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNodeInstance,
} from '@agentflow/workflow-schema';

export interface ConfigFieldDiff {
  readonly key: string;
  readonly kind: 'added' | 'removed' | 'changed';
  readonly before?: JsonValue;
  readonly after?: JsonValue;
}

export interface NodeDiffEntry {
  readonly nodeId: string;
  readonly type: string;
  readonly name: string;
  readonly definitionVersion: number;
  readonly config: JsonValue;
}

export interface NodeModifiedDiffEntry {
  readonly nodeId: string;
  readonly name: string;
  readonly beforeType: string;
  readonly afterType: string;
  readonly beforeDefinitionVersion: number;
  readonly afterDefinitionVersion: number;
  readonly configChanges: readonly ConfigFieldDiff[];
}

export interface EdgeModifiedDiffEntry {
  readonly edgeId: string;
  readonly before: WorkflowEdge;
  readonly after: WorkflowEdge;
}

export interface SettingsDiffEntry {
  readonly key: 'timeoutMs' | 'maxSteps';
  readonly before: number;
  readonly after: number;
}

export interface WorkflowDefinitionDiff {
  readonly baseSchemaVersion: string;
  readonly targetSchemaVersion: string;
  readonly hasChanges: boolean;
  readonly summary: {
    readonly totalChanges: number;
    readonly nodesAdded: number;
    readonly nodesRemoved: number;
    readonly nodesModified: number;
    readonly edgesAdded: number;
    readonly edgesRemoved: number;
    readonly edgesModified: number;
    readonly inputsChanged: boolean;
    readonly outputsChanged: boolean;
    readonly settingsChanged: number;
  };
  readonly nodes: {
    readonly added: readonly NodeDiffEntry[];
    readonly removed: readonly NodeDiffEntry[];
    readonly modified: readonly NodeModifiedDiffEntry[];
  };
  readonly edges: {
    readonly added: readonly WorkflowEdge[];
    readonly removed: readonly WorkflowEdge[];
    readonly modified: readonly EdgeModifiedDiffEntry[];
  };
  readonly inputsChanged: boolean;
  readonly outputsChanged: boolean;
  readonly settingsChanges: readonly SettingsDiffEntry[];
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`,
      );
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function nodeName(node: WorkflowNodeInstance): string {
  if (
    typeof node.config === 'object' &&
    node.config !== null &&
    !Array.isArray(node.config) &&
    typeof node.config.name === 'string' &&
    node.config.name.trim()
  ) {
    return node.config.name.trim();
  }
  return node.id;
}

function diffConfig(before: JsonValue, after: JsonValue): ConfigFieldDiff[] {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  const beforeObj =
    typeof before === 'object' && before !== null && !Array.isArray(before) ? before : null;
  const afterObj =
    typeof after === 'object' && after !== null && !Array.isArray(after) ? after : null;
  if (!beforeObj || !afterObj) {
    return [{ key: '$config', kind: 'changed', before, after }];
  }
  const keys = [...new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])].sort();
  const changes: ConfigFieldDiff[] = [];
  for (const key of keys) {
    const hasBefore = Object.hasOwn(beforeObj, key);
    const hasAfter = Object.hasOwn(afterObj, key);
    if (!hasBefore && hasAfter) {
      changes.push({ key, kind: 'added', after: afterObj[key]! });
    } else if (hasBefore && !hasAfter) {
      changes.push({ key, kind: 'removed', before: beforeObj[key]! });
    } else if (canonicalJson(beforeObj[key]) !== canonicalJson(afterObj[key])) {
      changes.push({ key, kind: 'changed', before: beforeObj[key]!, after: afterObj[key]! });
    }
  }
  return changes;
}

export function diffWorkflowDefinitions(
  base: WorkflowDefinition,
  target: WorkflowDefinition,
): WorkflowDefinitionDiff {
  const baseNodes = new Map(base.nodes.map((node) => [node.id, node]));
  const targetNodes = new Map(target.nodes.map((node) => [node.id, node]));

  const nodesAdded: NodeDiffEntry[] = [];
  const nodesRemoved: NodeDiffEntry[] = [];
  const nodesModified: NodeModifiedDiffEntry[] = [];

  for (const [id, node] of [...targetNodes.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const prev = baseNodes.get(id);
    if (!prev) {
      nodesAdded.push({
        nodeId: node.id,
        type: node.type,
        name: nodeName(node),
        definitionVersion: node.definitionVersion,
        config: node.config,
      });
      continue;
    }
    const configChanges = diffConfig(prev.config, node.config);
    if (
      prev.type !== node.type ||
      prev.definitionVersion !== node.definitionVersion ||
      configChanges.length > 0
    ) {
      nodesModified.push({
        nodeId: node.id,
        name: nodeName(node),
        beforeType: prev.type,
        afterType: node.type,
        beforeDefinitionVersion: prev.definitionVersion,
        afterDefinitionVersion: node.definitionVersion,
        configChanges,
      });
    }
  }

  for (const [id, node] of [...baseNodes.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!targetNodes.has(id)) {
      nodesRemoved.push({
        nodeId: node.id,
        type: node.type,
        name: nodeName(node),
        definitionVersion: node.definitionVersion,
        config: node.config,
      });
    }
  }

  const baseEdges = new Map(base.edges.map((edge) => [edge.id, edge]));
  const targetEdges = new Map(target.edges.map((edge) => [edge.id, edge]));
  const edgesAdded: WorkflowEdge[] = [];
  const edgesRemoved: WorkflowEdge[] = [];
  const edgesModified: EdgeModifiedDiffEntry[] = [];

  for (const [id, edge] of [...targetEdges.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const prev = baseEdges.get(id);
    if (!prev) {
      edgesAdded.push(edge);
    } else if (
      prev.source !== edge.source ||
      prev.sourcePort !== edge.sourcePort ||
      prev.target !== edge.target ||
      prev.targetPort !== edge.targetPort
    ) {
      edgesModified.push({ edgeId: id, before: prev, after: edge });
    }
  }
  for (const [id, edge] of [...baseEdges.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!targetEdges.has(id)) edgesRemoved.push(edge);
  }

  const inputsChanged = canonicalJson(base.inputs) !== canonicalJson(target.inputs);
  const outputsChanged = canonicalJson(base.outputs) !== canonicalJson(target.outputs);
  const settingsChanges: SettingsDiffEntry[] = [];
  if (base.settings.timeoutMs !== target.settings.timeoutMs) {
    settingsChanges.push({
      key: 'timeoutMs',
      before: base.settings.timeoutMs,
      after: target.settings.timeoutMs,
    });
  }
  if (base.settings.maxSteps !== target.settings.maxSteps) {
    settingsChanges.push({
      key: 'maxSteps',
      before: base.settings.maxSteps,
      after: target.settings.maxSteps,
    });
  }

  const totalChanges =
    nodesAdded.length +
    nodesRemoved.length +
    nodesModified.length +
    edgesAdded.length +
    edgesRemoved.length +
    edgesModified.length +
    (inputsChanged ? 1 : 0) +
    (outputsChanged ? 1 : 0) +
    settingsChanges.length;

  return {
    baseSchemaVersion: base.schemaVersion,
    targetSchemaVersion: target.schemaVersion,
    hasChanges: totalChanges > 0,
    summary: {
      totalChanges,
      nodesAdded: nodesAdded.length,
      nodesRemoved: nodesRemoved.length,
      nodesModified: nodesModified.length,
      edgesAdded: edgesAdded.length,
      edgesRemoved: edgesRemoved.length,
      edgesModified: edgesModified.length,
      inputsChanged,
      outputsChanged,
      settingsChanged: settingsChanges.length,
    },
    nodes: {
      added: nodesAdded,
      removed: nodesRemoved,
      modified: nodesModified,
    },
    edges: {
      added: edgesAdded,
      removed: edgesRemoved,
      modified: edgesModified,
    },
    inputsChanged,
    outputsChanged,
    settingsChanges,
  };
}
