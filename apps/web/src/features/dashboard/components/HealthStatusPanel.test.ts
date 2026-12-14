import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import HealthStatusPanel from './HealthStatusPanel.vue';
import { useSystemHealthStore } from '@/stores/system-health';

describe('HealthStatusPanel', () => {
  it('shows the available state returned by the health store', () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const health = useSystemHealthStore(pinia);
    health.api = 'available';
    health.postgres = 'available';
    health.redis = 'available';
    health.checkedAt = new Date().toISOString();

    const wrapper = mount(HealthStatusPanel, { global: { plugins: [pinia] } });

    expect(wrapper.findAll('.status-indicator--available')).toHaveLength(3);
    expect(wrapper.text()).toContain('API 服务');
    expect(wrapper.text()).toContain('PostgreSQL');
    expect(wrapper.text()).toContain('Redis');
  });

  it('shows a request failure and retries when requested', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const health = useSystemHealthStore(pinia);
    health.api = 'error';
    health.postgres = 'error';
    health.redis = 'error';
    health.checkedAt = new Date().toISOString();
    health.requestError = '无法连接服务，请确认 API 已启动后重试。';
    const retry = vi.spyOn(health, 'refresh').mockResolvedValue();

    const wrapper = mount(HealthStatusPanel, { global: { plugins: [pinia] } });
    expect(wrapper.text()).toContain('健康检查失败');
    await wrapper.get('button').trigger('click');

    expect(retry).toHaveBeenCalledOnce();
  });
});
