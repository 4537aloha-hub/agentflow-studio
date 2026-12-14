import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import DebugJson from './DebugJson.vue';

describe('DebugJson', () => {
  it('defers JSON formatting and pre rendering until expanded', async () => {
    const payload = {
      text: '<img src=x onerror=alert(1)>' + 'a'.repeat(25_000),
    };
    const wrapper = mount(DebugJson, {
      props: { label: '实际输出', value: payload, present: true },
    });

    expect(wrapper.find('pre').exists()).toBe(false);
    expect(wrapper.text()).toContain('实际输出');
    expect(wrapper.text()).not.toContain('24,000');

    const details = wrapper.get('details.debug-json');
    (details.element as HTMLDetailsElement).open = true;
    await details.trigger('toggle');

    expect(wrapper.find('pre').exists()).toBe(true);
    expect(wrapper.text()).toContain('24,000');
    expect(wrapper.text()).toContain('<img');
    expect(wrapper.find('img').exists()).toBe(false);
    wrapper.unmount();
  });
});
