import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicWebAppDescriptor, PublicWebAppRunResponse } from '@agentflow/shared-types';
import PublishedWebAppPage from './PublishedWebAppPage.vue';
import {
  describePublicWebApp,
  getPublicWebAppRunStatus,
  invokePublicWebAppRun,
} from '@/api/published-apps';

vi.mock('@/api/published-apps', () => ({
  describePublicWebApp: vi.fn(),
  invokePublicWebAppRun: vi.fn(),
  getPublicWebAppRunStatus: vi.fn(),
}));

function makeDescriptor(overrides: Partial<PublicWebAppDescriptor> = {}): PublicWebAppDescriptor {
  return {
    slug: 'demo-app',
    name: '客服回复助手',
    description: '基于不可变发布版本对外提供服务',
    icon: '🤖',
    uiMode: 'form',
    accessMode: 'private',
    enabled: true,
    available: true,
    unavailableReason: null,
    requiresAuth: true,
    authorized: false,
    version: {
      versionNumber: 2,
      schemaVersion: '1.0',
      definitionHashPrefix: 'abcdef123456',
      publishedAt: '2026-12-14T12:00:00.000Z',
    },
    inputConfig: [],
    inputsSchema: null,
    rateLimitPerMinute: 30,
    maxInputBytes: 32768,
    ...overrides,
  };
}

async function mountWebApp() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/apps/:slug', name: 'published-webapp', component: PublishedWebAppPage },
      { path: '/login', name: 'login', component: { template: '<div />' } },
    ],
  });
  await router.push('/apps/demo-app');
  await router.isReady();
  const wrapper = mount(PublishedWebAppPage, { global: { plugins: [router] } });
  await flushPromises();
  return wrapper;
}

describe('PublishedWebAppPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows auth gate for private apps, accepts API token, and invokes the published version', async () => {
    vi.mocked(describePublicWebApp)
      .mockResolvedValueOnce(makeDescriptor())
      .mockResolvedValueOnce(
        makeDescriptor({
          authorized: true,
          inputConfig: [{ name: 'question', label: '提问内容', type: 'string', required: true }],
        }),
      );
    const runResult: PublicWebAppRunResponse = {
      runId: '11111111-1111-4111-8111-111111111111',
      traceId: 'tr_11111111111141118111111111111111',
      status: 'succeeded',
      workflowVersionId: 'ver-2',
      versionNumber: 2,
      definitionHashPrefix: 'abcdef123456',
      createdAt: '2026-12-14T12:00:00.000Z',
      startedAt: '2026-12-14T12:00:01.000Z',
      finishedAt: '2026-12-14T12:00:02.000Z',
      result: [{ nodeId: 'end', value: '发布版本真实响应' }],
      error: null,
    };
    vi.mocked(invokePublicWebAppRun).mockResolvedValue(runResult);
    vi.mocked(getPublicWebAppRunStatus).mockResolvedValue(runResult);

    const wrapper = await mountWebApp();
    expect(wrapper.text()).toContain('不可变版本 v2');
    expect(wrapper.text()).toContain('受控访问验证');

    await wrapper.get('input[aria-label="API Token"]').setValue('af_app_testtoken123456');
    await wrapper.get('.auth-gate__row button').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('提问内容');
    await wrapper.get('.invoke-form input').setValue('你好');
    await wrapper.get('.invoke-form').trigger('submit');
    await flushPromises();

    expect(invokePublicWebAppRun).toHaveBeenCalledWith(
      'demo-app',
      { question: '你好' },
      expect.objectContaining({ apiToken: 'af_app_testtoken123456' }),
    );
    expect(wrapper.text()).toContain('发布版本真实响应');
    wrapper.unmount();
  });

  it('shows unavailable banner when published version is disabled', async () => {
    vi.mocked(describePublicWebApp).mockResolvedValue(
      makeDescriptor({
        enabled: false,
        available: false,
        unavailableReason: '该已发布 WebApp 当前已被管理员停用。',
      }),
    );

    const wrapper = await mountWebApp();
    expect(wrapper.text()).toContain('当前发布版本不可用');
    expect(wrapper.text()).toContain('已被管理员停用');
    expect(wrapper.find('.invoke-form').exists()).toBe(false);
    wrapper.unmount();
  });
});
