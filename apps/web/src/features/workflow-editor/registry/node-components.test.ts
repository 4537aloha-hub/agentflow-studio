import { describe, expect, it } from 'vitest';
import { BUILT_IN_NODE_DEFINITIONS, LEGACY_PLACEHOLDER_NODE_TYPE } from '@agentflow/node-contracts';
import { resolveWorkflowNodeComponent, workflowNodeComponents } from './node-components';

describe('workflow node component registry', () => {
  it('maps every built-in contract type to its own canvas component', () => {
    for (const definition of BUILT_IN_NODE_DEFINITIONS) {
      expect(workflowNodeComponents[definition.type]).toBeDefined();
      expect(workflowNodeComponents[definition.type]).not.toBe(
        workflowNodeComponents[LEGACY_PLACEHOLDER_NODE_TYPE],
      );
    }
  });

  it('keeps the legacy component and routes unknown canvas nodes to the fallback view', () => {
    expect(workflowNodeComponents[LEGACY_PLACEHOLDER_NODE_TYPE]).toBeDefined();
    expect(resolveWorkflowNodeComponent('vendor.unknown')).toBe(workflowNodeComponents.unknown);
  });
});
