import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import { h } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AppLayout from './AppLayout.vue';
import { useSystemHealthStore } from '@/stores/system-health';
import { useAuthStore } from '@/stores/auth';
import { useWorkspaceStore } from '@/stores/workspaces';

const dashboardStub = { render: () => h('div', 'dashboard slot') };

function setMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((media: string) => ({
      matches,
      media,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
}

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
      { path: '/', component: dashboardStub, meta: { title: '工作台' } },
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
        path: '/analytics',
        name: 'analytics',
        component: dashboardStub,
        meta: { title: '运行分析' },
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
  beforeEach(() => setMatchMedia(false));

  it('renders the shell, breadcrumbs, and active navigation item', async () => {
    const { wrapper } = await mountLayout();

    expect(wrapper.get('.sidebar-brand').text()).toContain('AgentFlow Studio');
    expect(wrapper.get('.header-breadcrumbs__current').text()).toBe('工作台');
    expect(wrapper.get('.sidebar-item--active').text()).toContain('工作台');
    expect(wrapper.find('.sidebar-item--active').attributes('aria-current')).toBe('page');
    expect(wrapper.text()).toContain('Test User');
    expect(wrapper.text()).toContain('测试工作空间');
    expect(wrapper.text()).toContain('dashboard slot');
    wrapper.unmount();
  });

  it('collapses on desktop and opens a closable drawer on narrow screens', async () => {
    const { wrapper } = await mountLayout();
    await wrapper.get('button[aria-label="折叠主导航"]').trigger('click');
    expect(wrapper.get('.app-shell').classes()).toContain('app-shell--collapsed');
    wrapper.unmount();

    setMatchMedia(true);
    const mobile = await mountLayout();
    await mobile.wrapper.get('button[aria-label="折叠主导航"]').trigger('click');
    expect(mobile.wrapper.get('#app-sidebar').classes()).toContain('app-sidebar--mobile-open');
    await mobile.wrapper.get('button[aria-label="关闭导航菜单"]').trigger('click');
    expect(mobile.wrapper.find('.mobile-nav-backdrop').exists()).toBe(false);
    mobile.wrapper.unmount();
  });

  it('activates the application and workflow navigation for detail routes', async () => {
    const { wrapper, router } = await mountLayout();
    await router.push('/applications/application-test');
    await flushPromises();
    expect(wrapper.get('.sidebar-item--active').text()).toContain('AI 应用');
    expect(wrapper.get('.header-breadcrumbs__current').text()).toBe('应用详情');
    await router.push('/workflows/workflow-test');
    await flushPromises();
    expect(wrapper.get('.sidebar-item--active').text()).toContain('工作流');
    expect(wrapper.get('.header-breadcrumbs__current').text()).toBe('工作流详情');
    wrapper.unmount();
  });
});
