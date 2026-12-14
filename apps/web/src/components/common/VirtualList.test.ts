import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import VirtualList from './VirtualList.vue';

describe('VirtualList', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders only a bounded viewport slice for 1,000 items and updates window on scroll', async () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(16);
      return 1;
    });

    const items = Array.from({ length: 1000 }, (_, index) => ({
      id: `row-${index + 1}`,
      label: `Event #${index + 1}`,
    }));

    const wrapper = mount(VirtualList, {
      props: {
        items,
        itemHeight: 40,
        height: 400,
        overscan: 4,
        getKey: (item: unknown) => (item as { id: string }).id,
      },
      slots: {
        default: `<template #default="{ item }"><span class="row-text">{{ item.label }}</span></template>`,
      },
    });

    const initialRows = wrapper.findAll('.row-text');
    expect(initialRows.length).toBeLessThan(30);
    expect(initialRows[0]?.text()).toBe('Event #1');

    const container = wrapper.get('.virtual-list').element as HTMLElement;
    container.scrollTop = 2000;
    await wrapper.get('.virtual-list').trigger('scroll');

    const scrolledRows = wrapper.findAll('.row-text');
    expect(scrolledRows.length).toBeLessThan(30);
    expect(scrolledRows.some((row) => row.text() === 'Event #51')).toBe(true);
    expect(scrolledRows.some((row) => row.text() === 'Event #1')).toBe(false);
    wrapper.unmount();
  });
});
