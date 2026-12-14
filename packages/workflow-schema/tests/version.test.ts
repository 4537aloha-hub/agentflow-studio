import { describe, expect, it } from 'vitest';
import { WORKFLOW_SCHEMA_VERSION } from '../src/index.js';

describe('workflow schema version', () => {
  it('exposes the initial versioned contract identifier', () => {
    expect(WORKFLOW_SCHEMA_VERSION).toBe('1.0');
  });
});
