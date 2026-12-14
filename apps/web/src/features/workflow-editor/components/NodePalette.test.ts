import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import NodePalette from './NodePalette.vue';

describe('NodePalette', () => {
  it('renders the eight registered node types grouped by category and adds the chosen type', async () => {
    const wrapper = mount(NodePalette, { props: { canEdit: true } });

    expect(wrapper.findAll('.editor-palette__item')).toHaveLength(8);
    expect(wrapper.text()).toContain('AI 模型');
    expect(wrapper.text()).toContain('逻辑控制');
    const llmButton = wrapper
      .findAll('.editor-palette__item')
      .find((button) => button.text().includes('LLM'));
    await llmButton?.trigger('click');

    expect(wrapper.emitted('add')?.[0]).toEqual(['core.llm']);
    wrapper.unmount();
  });

  it('searches by node title, description, and keywords and reports no matches', async () => {
    const wrapper = mount(NodePalette, { props: { canEdit: true } });
    const search = wrapper.get('input[type="search"]');

    await search.setValue('分支');
    expect(wrapper.findAll('.editor-palette__item')).toHaveLength(1);
    expect(wrapper.text()).toContain('Condition');

    await search.setValue('检索');
    expect(wrapper.findAll('.editor-palette__item')).toHaveLength(1);
    expect(wrapper.text()).toContain('Knowledge Retrieval');

    await search.setValue('不存在的节点');
    await flushPromises();
    expect(wrapper.findAll('.editor-palette__item')).toHaveLength(0);
    expect(wrapper.text()).toContain('没有匹配的节点');
    wrapper.unmount();
  });

  it('disables adding and dragging when the editor is read-only', () => {
    const wrapper = mount(NodePalette, { props: { canEdit: false } });

    expect(wrapper.findAll('.editor-palette__item')).toHaveLength(8);
    expect(
      wrapper
        .findAll('.editor-palette__item')
        .every((button) => button.attributes('disabled') !== undefined),
    ).toBe(true);
    expect(
      wrapper
        .findAll('.editor-palette__item')
        .every((button) => button.attributes('draggable') === 'false'),
    ).toBe(true);
    expect(wrapper.text()).toContain('当前角色为只读');
    wrapper.unmount();
  });
});
