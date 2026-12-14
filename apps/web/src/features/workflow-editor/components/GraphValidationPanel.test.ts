import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import { validateWorkflowGraph } from '@agentflow/workflow-core';
import GraphValidationPanel from './GraphValidationPanel.vue';

describe('GraphValidationPanel', () => {
  it('shows structured errors and warnings and emits issue locations', async () => {
    const result = validateWorkflowGraph(createEmptyWorkflowDefinition('empty'));
    const wrapper = mount(GraphValidationPanel, { props: { result, canEdit: false } });
    expect(wrapper.text()).toContain('工作流检查');
    expect(wrapper.text()).toContain('START_MISSING');
    expect(wrapper.text()).toContain('END_MISSING');
    await wrapper.find('.graph-validation-panel__message').trigger('click');
    expect(wrapper.emitted('locate')).toHaveLength(1);
    expect(wrapper.find('.graph-validation-panel__remove').exists()).toBe(false);
    wrapper.unmount();
  });

  it('allows editors to remove a diagnosed edge and to close the panel', async () => {
    const definition = createEmptyWorkflowDefinition('cycle');
    definition.nodes = [
      { id: 'start', type: 'core.start', definitionVersion: 1, config: {} },
      { id: 'end', type: 'core.end', definitionVersion: 1, config: {} },
    ];
    definition.edges = [
      { id: 'forward', source: 'start', sourcePort: 'output', target: 'end', targetPort: 'input' },
      { id: 'back', source: 'end', sourcePort: 'output', target: 'start', targetPort: 'input' },
    ];
    const wrapper = mount(GraphValidationPanel, {
      props: { result: validateWorkflowGraph(definition), canEdit: true },
    });
    const remove = wrapper.findAll('.graph-validation-panel__remove')[0];
    expect(remove?.exists()).toBe(true);
    await remove?.trigger('click');
    await wrapper.find('.editor-button--panel').trigger('click');
    expect(wrapper.emitted('removeEdge')?.[0]).toEqual(['back']);
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });
});
