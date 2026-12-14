import { createPinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '@/api/http';
import { useAuthStore } from '@/stores/auth';
import { useWorkspaceStore } from '@/stores/workspaces';
import RunDebugPage from './RunDebugPage.vue';

vi.mock('@/api/http', async (original) => ({
  ...(await original<typeof import('@/api/http')>()),
  apiRequest: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());

const spaces = [
  { id: 'a', name: 'Alpha', slug: 'alpha', role: 'owner' as const, createdAt: '' },
  { id: 'b', name: 'Beta', slug: 'beta', role: 'editor' as const, createdAt: '' },
];
const user = { id: 'editor', email: 'editor@example.test', displayName: 'Editor' };

async function open(url: string) {
  const pinia = createPinia();
  const auth = useAuthStore(pinia);
  const workspace = useWorkspaceStore(pinia);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/runs', name: 'run-debug', component: RunDebugPage }],
  });
  await router.push(url);
  const wrapper = mount(RouterView, {
    global: {
      plugins: [pinia, router],
      stubs: {
        RunDebugDetail: {
          props: ['workspaceId', 'runId'],
          template: '<p>{{ workspaceId }}:{{ runId }}</p>',
        },
      },
    },
  });
  function ready() {
    auth.user = user;
    workspace.workspaces = spaces;
    workspace.currentWorkspaceId = 'a';
    workspace.hasLoaded = true;
  }
  return { wrapper, router, ready, workspace, auth };
}

it.each(['a', 'b'])(
  'waits for session and members and restores the explicit %s run',
  async (id) => {
    vi.mocked(apiRequest).mockResolvedValue({ items: [], total: 0 });
    const view = await open(`/runs?workspaceId=${id}&runId=chosen`);
    expect(apiRequest).not.toHaveBeenCalled();
    view.auth.user = user;
    await flushPromises();
    expect(view.wrapper.text()).toContain('正在确认工作空间权限');
    expect(apiRequest).not.toHaveBeenCalled();
    view.ready();
    await flushPromises();
    expect(view.workspace.currentWorkspaceId).toBe(id);
    expect(view.wrapper.text()).toContain(`${id}:chosen`);
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
      `/workspaces/${id}/runs?page=1&pageSize=10`,
      expect.anything(),
    );
    view.wrapper.unmount();
  },
);

it('keeps unauthorized or legacy links from querying a fallback workspace', async () => {
  const view = await open('/runs?workspaceId=forbidden&runId=chosen');
  view.ready();
  await flushPromises();
  expect(view.wrapper.text()).toContain('当前无法访问链接指定的工作空间');
  expect(apiRequest).not.toHaveBeenCalled();
  await view.router.push('/runs?runId=legacy');
  await flushPromises();
  expect(view.wrapper.text()).toContain('此链接缺少工作空间');
  expect(apiRequest).not.toHaveBeenCalled();
  view.wrapper.unmount();
});

it('cancels the old workspace request and ignores its late results', async () => {
  let resolveLate!: (value: unknown) => void;
  const late = new Promise<unknown>((resolve) => {
    resolveLate = resolve;
  });
  vi.mocked(apiRequest).mockReturnValueOnce(late).mockResolvedValue({ items: [], total: 0 });
  const view = await open('/runs?workspaceId=a&runId=first');
  view.ready();
  await flushPromises();
  const signal = vi.mocked(apiRequest).mock.calls[0]?.[1]?.signal;
  await view.router.push('/runs?workspaceId=b&runId=second');
  resolveLate({ items: [], total: 1000 });
  await flushPromises();
  expect(signal?.aborted).toBe(true);
  expect(view.wrapper.text()).toContain('b:second');
  expect(view.wrapper.text()).not.toContain('1000');
  view.router.back();
  await flushPromises();
  expect(view.wrapper.text()).toContain('a:first');
  view.router.forward();
  await flushPromises();
  expect(view.wrapper.text()).toContain('b:second');
  view.wrapper.unmount();
});
