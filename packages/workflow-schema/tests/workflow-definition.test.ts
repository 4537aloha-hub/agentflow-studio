import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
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
});
