import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { h } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';
import AppLayout from './AppLayout.vue';
import { useSystemHealthStore } from '@/stores/system-health';
import { useAuthStore } from '@/stores/auth';
import { useWorkspaceStore } from '@/stores/workspaces';

const dashboardStub = { render: () => h('div', 'dashboard slot') };

async function mountLayout() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const health = useSystemHealthStore(pinia);
  health.api = 'available';
  health.postgres = 'available';
  health.redis = 'available';
  health.checkedAt = new Date().toISOString();
  const auth = useAuthStore(pinia);
  auth.user = { id: 'user-test', email: 'test@example.test', displayName: 'Test User' };
  auth.initialized = true;
  const workspaceStore = useWorkspaceStore(pinia);
  workspaceStore.workspaces = [
    {
      id: 'workspace-test',
      name: '测试工作空间',
      slug: 'test-workspace',
      createdAt: new Date().toISOString(),
      role: 'owner',
    },
  ];
  workspaceStore.currentWorkspaceId = 'workspace-test';

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'dashboard', component: dashboardStub, meta: { title: '工作台' } },
      {
        path: '/applications',
        name: 'applications',
        component: dashboardStub,
        meta: { title: 'AI 应用' },
      },
      {
        path: '/applications/:applicationId',
        name: 'application-detail',
        component: dashboardStub,
        meta: { title: '应用详情' },
      },
      {
        path: '/knowledge',
        name: 'knowledge-list',
        component: dashboardStub,
        meta: { title: '知识库' },
      },
      {
        path: '/workflows',
        name: 'workflows',
        component: dashboardStub,
        meta: { title: '工作流' },
      },
      {
        path: '/workflows/:workflowId',
        name: 'workflow-detail',
        component: dashboardStub,
        meta: { title: '工作流详情' },
      },
      {
        path: '/agent',
        name: 'agent-workbench',
        component: dashboardStub,
        meta: { title: 'Agent 会话' },
      },
      {
        path: '/models',
        name: 'models',
        component: dashboardStub,
        meta: { title: '模型管理' },
      },
      {
        path: '/tools',
        name: 'tools-mcp',
        component: dashboardStub,
        meta: { title: '工具与 MCP' },
      },
      {
        path: '/runs',
        name: 'run-debug',
        component: dashboardStub,
        meta: { title: '运行调试' },
      },
      {
        path: '/analytics',
        name: 'analytics',
        component: dashboardStub,
        meta: { title: '运行分析' },
      },
      {
        path: '/settings/workspace',
        name: 'workspace-settings',
        component: dashboardStub,
        meta: { title: '工作空间设置' },
      },
      {
        path: '/settings/members',
        name: 'workspace-members',
        component: dashboardStub,
        meta: { title: '成员管理' },
      },
    ],
  });
  await router.push('/');
  await router.isReady();
  const wrapper = mount(AppLayout, { global: { plugins: [pinia, router] } });
  await flushPromises();
  return { wrapper, router };
}

describe('AppLayout', () => {
  it('renders the dynamic single top bar with 3 global entries and no bottom dock', async () => {
    const { wrapper } = await mountLayout();

    expect(wrapper.get('.topbar-brand').text()).toContain('AgentFlow Studio');
    expect(wrapper.get('.workspace-pill').text()).toContain('测试工作空间');
    expect(wrapper.get('.workspace-pill').text()).toContain('所有者');
    expect(wrapper.get('.account-pill').text()).toContain('Test User');
    expect(wrapper.findAll('.topbar-nav-tab')).toHaveLength(3);
    expect(wrapper.find('.dock-item').exists()).toBe(false);
    expect(wrapper.find('.guard-pill').exists()).toBe(false);
    expect(wrapper.find('.topbar-search-trigger').exists()).toBe(true);
    expect(wrapper.text()).toContain('dashboard slot');
    wrapper.unmount();
  });

  it('activates the matching global top bar tab across routes', async () => {
    const { wrapper, router } = await mountLayout();

    await router.push('/knowledge');
    await flushPromises();
    expect(wrapper.get('.topbar-nav-tab--active').text()).toContain('知识库');
    expect(wrapper.get('.topbar-nav-tab--active').attributes('aria-current')).toBe('page');

    await router.push('/workflows/workflow-test');
    await flushPromises();
    expect(wrapper.get('.topbar-nav-tab--active').text()).toContain('工作室');

    await router.push('/models');
    await flushPromises();
    expect(wrapper.get('.topbar-nav-tab--active').text()).toContain('模型与工具');

    await router.push('/tools');
    await flushPromises();
    expect(wrapper.get('.topbar-nav-tab--active').text()).toContain('模型与工具');

    wrapper.unmount();
  });

  it('opens the command palette from the topbar button and toggles health popover only on alert', async () => {
    const { wrapper } = await mountLayout();

    expect(wrapper.find('.health-pill').exists()).toBe(false);

    const health = useSystemHealthStore();
    health.redis = 'unavailable';
    await flushPromises();

    await wrapper.get('.health-pill').trigger('click');
    expect(wrapper.text()).toContain('API 服务');
    expect(wrapper.text()).toContain('PostgreSQL');
    expect(wrapper.text()).toContain('Redis');

    await wrapper.get('.topbar-search-trigger').trigger('click');
    expect(document.body.textContent).toContain('运行分析');
    wrapper.unmount();
  });
});
