import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it, vi } from 'vitest';
import { ElTag } from 'element-plus';
import { useWorkspaceStore } from '@/stores/workspaces';
import { getWorkspaceContentSummary } from '@/api/content';
import HomeView from './HomeView.vue';

vi.mock('@/api/content', () => ({ getWorkspaceContentSummary: vi.fn() }));

describe('HomeView', () => {
  it('renders a dashboard with real empty counts without presenting sample metrics', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const workspace = useWorkspaceStore(pinia);
    workspace.currentWorkspaceId = 'workspace-a';
    vi.mocked(getWorkspaceContentSummary).mockResolvedValue({
      applicationCount: 0,
      workflowCount: 0,
      recentWorkflows: [],
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    });
    const wrapper = mount(HomeView, {
      global: { plugins: [pinia, router], components: { ElTag } },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('AgentFlow Studio');
    expect(wrapper.text()).toContain('当前阶段');
    expect(wrapper.text()).toContain('暂无数据');
    expect(wrapper.text()).toContain('还没有工作流');
    expect(wrapper.findAll('.stat-card')).toHaveLength(4);
    expect(wrapper.text()).not.toMatch(/\b(?:12|38|96)\b/);
  });
});
