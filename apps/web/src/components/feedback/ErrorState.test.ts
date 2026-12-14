import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ErrorState from './ErrorState.vue';

describe('ErrorState', () => {
  it('emits a retry event when the retry action is clicked', async () => {
    const wrapper = mount(ErrorState, {
      props: { description: '无法连接 API。', retryLabel: '重新检查' },
    });

    await wrapper.get('button').trigger('click');

    expect(wrapper.emitted('retry')).toHaveLength(1);
    expect(wrapper.text()).toContain('无法连接 API。');
  });
});
