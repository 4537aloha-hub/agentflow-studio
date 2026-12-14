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
  it('groups variable options and inserts a selected legal reference', async () => {
    const wrapper = mount(VariablePicker, {
      props: { candidates: [candidate()] },
    });
    await wrapper.get('summary').trigger('click');
    expect(wrapper.text()).toContain('Start Input');
    expect(wrapper.text()).toContain('string');
    await wrapper.get('.editor-variable-picker__option').trigger('click');
    expect(wrapper.emitted('select')).toEqual([['{{start.output.message}}']]);
    expect(wrapper.get('details').attributes('open')).toBeUndefined();
  });

  it('searches by source or field and disables unavailable references with an explanation', async () => {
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
    await wrapper.get('summary').trigger('click');
    await wrapper.get('input[type="search"]').setValue('message');
    expect(wrapper.text()).toContain('output.message');
    expect(wrapper.text()).not.toContain('Later Node');
    await wrapper.get('input[type="search"]').setValue('Later Node');
    const button = wrapper.get('.editor-variable-picker__option');
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.attributes('title')).toContain('下游');
    await button.trigger('click');
    expect(wrapper.emitted('select')).toBeUndefined();
  });
});
