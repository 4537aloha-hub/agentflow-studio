import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { VariableCandidate } from '@agentflow/workflow-core';
import VariablePicker from './VariablePicker.vue';

function candidate(overrides: Partial<VariableCandidate> = {}): VariableCandidate {
  return {
    reference: {
      nodeId: 'start',
      outputPort: 'output',
      path: [{ kind: 'property', name: 'message' }],
    },
    formatted: '{{start.output.message}}',
    sourceNodeId: 'start',
    sourceNodeName: 'Start Input',
    sourceNodeType: 'core.start',
    outputPort: 'output',
    pathLabel: 'output.message',
    valueType: { kind: 'string', optional: false },
    status: 'available',
    reason: '合法上游变量。',
    ...overrides,
  };
}

describe('VariablePicker', () => {
  it('renders monochrome Zinc pills for available candidates and inserts on click', async () => {
    const wrapper = mount(VariablePicker, {
      props: { candidates: [candidate()] },
    });
    const pill = wrapper.get('.macaron-var-pill');
    expect(pill.text()).toBe('Start Input/message');
    await pill.trigger('click');
    expect(wrapper.emitted('select')).toEqual([['{{start.output.message}}']]);
  });

  it('hides unavailable candidates so only legal upstream references are shown', () => {
    const unavailable = candidate({
      sourceNodeId: 'other',
      sourceNodeName: 'Later Node',
      pathLabel: 'output.result',
      formatted: '{{other.output.result}}',
      status: 'downstream_reference',
      reason: '不能引用当前节点下游的数据。',
    });
    const wrapper = mount(VariablePicker, {
      props: { candidates: [candidate(), unavailable] },
    });
    const pills = wrapper.findAll('.macaron-var-pill');
    expect(pills).toHaveLength(1);
    expect(pills[0]!.text()).toContain('Start Input/message');
  });
});
