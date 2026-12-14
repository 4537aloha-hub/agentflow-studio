import { describe, expect, it } from 'vitest';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import { EditorHistory } from './editor-history';
import type { EditorHistorySnapshot } from './editor-history';

function snapshot(name: string, x = 0): EditorHistorySnapshot {
  const definition = createEmptyWorkflowDefinition('workflow-1');
  definition.nodes = [
    { id: 'node-1', type: 'core.template', definitionVersion: 1, config: { name } },
  ];
  return { definition, layout: { layoutVersion: 1, positions: { 'node-1': { x, y: 0 } } } };
}

function nodeName(value: EditorHistorySnapshot | null): string | undefined {
  const node = value?.definition.nodes[0];
  const config = node?.config;
  return typeof config === 'object' && config !== null && !Array.isArray(config)
    ? String(config.name)
    : undefined;
}

describe('EditorHistory', () => {
  it('undoes and redoes snapshots without sharing mutable values', () => {
    const history = new EditorHistory();
    history.reset(snapshot('A'));
    history.record(snapshot('B'));
    const undone = history.undo();
    expect(nodeName(undone)).toBe('A');
    expect(history.canRedo).toBe(true);
    if (undone) (undone.definition.nodes[0] as WorkflowDefinition['nodes'][number]).config = {};
    expect(nodeName(history.redo())).toBe('B');
  });

  it('clears the redo branch after a new edit', () => {
    const history = new EditorHistory();
    history.reset(snapshot('A'));
    history.record(snapshot('B'));
    history.undo();
    history.record(snapshot('C'));
    expect(history.canRedo).toBe(false);
    expect(nodeName(history.undo())).toBe('A');
  });

  it('merges a full drag gesture into one history entry', () => {
    const history = new EditorHistory();
    history.reset(snapshot('A', 0));
    history.beginGroup();
    history.record(snapshot('A', 10));
    history.record(snapshot('A', 20));
    history.record(snapshot('A', 30));
    history.commitGroup();
    expect(history.size).toBe(1);
    expect(history.undo()?.layout.positions['node-1']?.x).toBe(0);
    expect(history.redo()?.layout.positions['node-1']?.x).toBe(30);
  });

  it('keeps separate semantic edits as separate entries', () => {
    const history = new EditorHistory();
    history.reset(snapshot('A'));
    history.record(snapshot('B'));
    history.record(snapshot('C'));
    expect(nodeName(history.undo())).toBe('B');
    expect(nodeName(history.undo())).toBe('A');
  });

  it('does not add duplicate snapshots to history', () => {
    const history = new EditorHistory();
    history.reset(snapshot('A'));
    history.record(snapshot('A'));
    expect(history.size).toBe(0);
    expect(history.canUndo).toBe(false);
  });

  it('enforces a bounded history capacity', () => {
    const history = new EditorHistory(2);
    history.reset(snapshot('A'));
    history.record(snapshot('B'));
    history.record(snapshot('C'));
    history.record(snapshot('D'));
    expect(history.size).toBe(2);
    expect(nodeName(history.undo())).toBe('C');
    expect(nodeName(history.undo())).toBe('B');
    expect(history.undo()).toBeNull();
  });

  it('resets all history when a different workflow is loaded', () => {
    const history = new EditorHistory();
    history.reset(snapshot('A'));
    history.record(snapshot('B'));
    history.reset({ ...snapshot('X'), definition: createEmptyWorkflowDefinition('workflow-2') });
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
  });

  it('treats a batch delete as one grouped edit and restores its complete snapshot', () => {
    const history = new EditorHistory();
    const before = snapshot('A');
    before.definition.nodes.push({
      id: 'node-2',
      type: 'core.end',
      definitionVersion: 1,
      config: {},
    });
    before.definition.edges = [
      {
        id: 'edge-1',
        source: 'node-1',
        sourcePort: 'output',
        target: 'node-2',
        targetPort: 'input',
      },
    ];
    history.reset(before);
    history.beginGroup();
    const after = snapshot('A');
    history.record(after);
    history.commitGroup();
    const restored = history.undo();
    expect(restored?.definition.nodes.map((node) => node.id)).toEqual(['node-1', 'node-2']);
    expect(restored?.definition.edges[0]?.sourcePort).toBe('output');
  });

  it('preserves typed configuration and original variable reference strings', () => {
    const history = new EditorHistory();
    const before = snapshot('A');
    before.definition.nodes[0]!.config = { count: 2, prompt: '{{start-1.output.text}}' };
    history.reset(before);
    const after = snapshot('A');
    after.definition.nodes[0]!.config = { count: 3, prompt: '{{start-1.output.other}}' };
    history.record(after);
    const restored = history.undo();
    const config = restored?.definition.nodes[0]?.config;
    expect(config).toEqual({ count: 2, prompt: '{{start-1.output.text}}' });
    expect(typeof (config as Record<string, unknown>).count).toBe('number');
  });
});
