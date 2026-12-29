import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';
import TactileButton from './TactileButton.vue';
import BentoCard from './BentoCard.vue';
import GeometricBadge from './GeometricBadge.vue';
import MascotAvatar from './MascotAvatar.vue';
import CommandPalette from './CommandPalette.vue';
import TactileSelect from './TactileSelect.vue';

describe('Spatial Hardware UI primitives', () => {
  it('renders TactileButton variants and loading state', () => {
    const wrapper = mount(TactileButton, {
      props: { variant: 'primary', loading: true },
      slots: { default: '试运行动画' },
    });
    expect(wrapper.classes()).toContain('tactile-btn--primary');
    expect(wrapper.attributes('disabled')).toBeDefined();
    expect(wrapper.find('.tactile-btn__spinner').exists()).toBe(true);
    expect(wrapper.text()).toContain('试运行动画');
  });

  it('renders BentoCard, GeometricBadge, and MascotAvatar without unicode emojis', () => {
    const card = mount(BentoCard, {
      props: { title: '硬件卡带', subtitle: '模块化工作台', hoverable: true },
      slots: { default: '内容体' },
    });
    expect(card.classes()).toContain('bento-card--hoverable');
    expect(card.text()).toContain('硬件卡带');

    const badge = mount(GeometricBadge, { props: { icon: 'canvas', tone: 'violet', size: 'md' } });
    expect(badge.find('svg').exists()).toBe(true);
    expect(badge.classes()).toContain('geometric-badge--violet');

    const mascot = mount(MascotAvatar, { props: { size: 56 } });
    expect(mascot.find('svg').exists()).toBe(true);
    expect(mascot.find('.mascot-eyes').exists()).toBe(true);
  });

  it('filters commands and navigates on selection in CommandPalette', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'dashboard', component: { template: '<div />' } },
        { path: '/analytics', name: 'analytics', component: { template: '<div />' } },
      ],
    });
    await router.push('/');
    await router.isReady();

    const wrapper = mount(CommandPalette, {
      props: { open: true },
      global: { plugins: [pinia, router], stubs: { Teleport: true } },
    });
    await flushPromises();

    await wrapper.get('.cmd-search__input').setValue('运行分析');
    await flushPromises();
    const firstOption = wrapper.get('.cmd-item');
    expect(firstOption.text()).toContain('运行分析');
    await firstOption.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('analytics');
    wrapper.unmount();
  });

  it('opens TactileSelect popover, emits selection, and closes on Escape', async () => {
    const wrapper = mount(TactileSelect, {
      global: { stubs: { teleport: true } },
      props: {
        modelValue: 'draft',
        ariaLabel: '状态选择',
        options: [
          { value: 'draft', label: '草稿' },
          { value: 'published', label: '已发布' },
        ],
      },
    });
    const trigger = wrapper.get('[role="combobox"]');
    expect(trigger.text()).toContain('草稿');
    await trigger.trigger('click');
    const options = wrapper.findAll('[role="option"]');
    expect(options).toHaveLength(2);
    await options[1]!.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([['published']]);
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);

    await trigger.trigger('click');
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
