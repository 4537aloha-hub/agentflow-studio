import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ElTag } from 'element-plus';
import { createMemoryHistory, createRouter } from 'vue-router';
import DashboardPage from './DashboardPage.vue';
import { getWorkspaceContentSummary } from '@/api/content';
import { useWorkspaceStore } from '@/stores/workspaces';

vi.mock('@/api/content', () => ({ getWorkspaceContentSummary: vi.fn() }));

function mountDashboard(attachToDocument = false) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const workspace = useWorkspaceStore(pinia);
  workspace.currentWorkspaceId = 'workspace-a';
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'dashboard', component: { template: '<div />' } },
      { path: '/workflows', name: 'workflows', component: { template: '<div />' } },
      {
        path: '/workflows/:workflowId',
        name: 'workflow-detail',
        component: { template: '<div />' },
      },
    ],
  });
  return mount(DashboardPage, {
    ...(attachToDocument ? { attachTo: document.body } : {}),
    global: { plugins: [pinia, router], components: { ElTag } },
  });
}

describe('DashboardPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows real workspace counts and leaves runtime metrics unavailable', async () => {
    vi.mocked(getWorkspaceContentSummary).mockResolvedValue({
      applicationCount: 4,
      workflowCount: 7,
      recentWorkflows: [
        {
          id: 'workflow-1',
          name: '欢迎流程',
          status: 'draft',
          updatedAt: '2026-11-24T00:00:00.000Z',
          application: { id: 'application-1', name: '客服助手' },
        },
      ],
    });
    const wrapper = mountDashboard();
    await flushPromises();

    expect(wrapper.findAll('.stat-card__value').map((node) => node.text())).toEqual([
      '4',
      '7',
      '暂无数据',
      '暂无数据',
    ]);
    expect(wrapper.text()).toContain('欢迎流程');
    expect(wrapper.text()).toContain('客服助手');
    expect(wrapper.text()).not.toContain('运行成功率 98%');
    expect(getWorkspaceContentSummary).toHaveBeenCalledWith('workspace-a');
  });

  it('shows an honest empty state when the current workspace has no workflows', async () => {
    vi.mocked(getWorkspaceContentSummary).mockResolvedValue({
      applicationCount: 0,
      workflowCount: 0,
      recentWorkflows: [],
    });
    const wrapper = mountDashboard();
    await flushPromises();
    expect(wrapper.text()).toContain('还没有工作流');
    expect(wrapper.text()).toContain('0');
  });

  it('shows a retry action when the summary request fails', async () => {
    vi.mocked(getWorkspaceContentSummary)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ applicationCount: 1, workflowCount: 0, recentWorkflows: [] });
    const wrapper = mountDashboard();
    await flushPromises();
    expect(wrapper.text()).toContain('工作空间统计加载失败');
    await wrapper.get('.error-state button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).not.toContain('工作空间统计加载失败');
  });

  it('scrolls to quick start when its call to action is activated', async () => {
    vi.mocked(getWorkspaceContentSummary).mockResolvedValue({
      applicationCount: 0,
      workflowCount: 0,
      recentWorkflows: [],
    });
    const wrapper = mountDashboard(true);
    await flushPromises();
    const target = wrapper.get('#quick-start').element as HTMLElement;
    target.scrollIntoView = vi.fn();
    await wrapper.get('.welcome-panel__actions button').trigger('click');
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    wrapper.unmount();
  });
});
