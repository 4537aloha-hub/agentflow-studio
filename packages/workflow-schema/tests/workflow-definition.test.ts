import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
  migrateWorkflowDefinition,
  validateWorkflowDefinition,
  validateWorkflowDraftLayout,
} from '../src/index.js';

describe('workflow draft contract', () => {
  it('creates an empty versioned definition and layout accepted by validators', () => {
    const definition = createEmptyWorkflowDefinition('workflow-1');
    expect(definition.workflowId).toBe('workflow-1');
    expect(definition.schemaVersion).toBe('1.0');
    expect(validateWorkflowDefinition(definition, 'workflow-1')).toBe(true);
    expect(validateWorkflowDraftLayout(createEmptyWorkflowLayout())).toBe(true);
  });

  it('rejects invalid versions, mismatched IDs, duplicate node IDs, and malformed layout', () => {
    const definition = createEmptyWorkflowDefinition('workflow-1');
    expect(validateWorkflowDefinition({ ...definition, schemaVersion: '2.0' })).toBe(false);
    expect(validateWorkflowDefinition(definition, 'workflow-2')).toBe(false);
    expect(
      validateWorkflowDefinition({
        ...definition,
        nodes: [
          { id: 'same', type: 'test', definitionVersion: 1, config: {} },
          { id: 'same', type: 'test', definitionVersion: 1, config: {} },
        ],
      }),
    ).toBe(false);
    expect(
      validateWorkflowDraftLayout({
        layoutVersion: 1,
        positions: {},
        viewport: { x: 0, y: 0, zoom: 0 },
      }),
    ).toBe(false);
  });

  it('rejects excessively deep JSON configs without throwing a stack overflow', () => {
    const definition = createEmptyWorkflowDefinition('workflow-deep');
    let nested: Record<string, unknown> = { leaf: true };
    for (let depth = 0; depth < 200; depth += 1) {
      nested = { child: nested };
    }
    expect(
      validateWorkflowDefinition({
        ...definition,
        nodes: [{ id: 'deep', type: 'core.start', definitionVersion: 1, config: nested }],
      }),
    ).toBe(false);
  });

  it('migrates legacy 0.9 definitions explicitly and rejects unsupported schema versions safely', () => {
    const legacy = {
      schemaVersion: '0.9',
      workflowId: 'wf-legacy',
      inputs: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      nodes: [{ id: 'start', type: 'core.start', config: { name: 'Start' } }],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    };
    const migrated = migrateWorkflowDefinition(legacy, 'wf-legacy');
    expect(migrated.ok).toBe(true);
    if (migrated.ok) {
      expect(migrated.migratedFrom).toBe('0.9');
      expect(migrated.definition.schemaVersion).toBe('1.0');
      expect(migrated.definition.nodes[0]?.definitionVersion).toBe(1);
      expect(migrated.definition.edges[0]?.sourcePort).toBe('output');
      expect(migrated.definition.settings).toEqual({ timeoutMs: 30_000, maxSteps: 100 });
      expect(migrated.notices.length).toBeGreaterThan(0);
    }

    const unsupported = migrateWorkflowDefinition({ ...legacy, schemaVersion: '0.5' }, 'wf-legacy');
    expect(unsupported).toMatchObject({
      ok: false,
      code: 'SCHEMA_VERSION_UNSUPPORTED',
      detectedVersion: '0.5',
      supportedVersion: '1.0',
    });
  });
});
