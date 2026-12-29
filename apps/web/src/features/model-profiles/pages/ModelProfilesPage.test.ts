import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfileListResponse } from '@agentflow/shared-types';
import ModelProfilesPage from './ModelProfilesPage.vue';
import {
  createModelProfile,
  deleteModelProfile,
  listModelProfiles,
  testModelProfile,
} from '@/api/model-profiles';
import { useWorkspaceStore } from '@/stores/workspaces';

vi.mock('@/api/model-profiles', () => ({
  listModelProfiles: vi.fn(),
  createModelProfile: vi.fn(),
  updateModelProfile: vi.fn(),
  deleteModelProfile: vi.fn(),
  testModelProfile: vi.fn(),
}));

const sampleResponse: ModelProfileListResponse = {
  runtimeEnvProfile: {
    configured: true,
    profileKey: 'default',
    provider: 'mock',
    model: 'mock-model',
    toolCallingSupported: true,
  },
  items: [
    {
      id: 'mp-1',
      workspaceId: 'ws-a',
      profileKey: 'openai-mini',
      name: 'OpenAI Mini',
      provider: 'openai_compatible',
      model: 'gpt-4o-mini',
      baseUrl: 'https://api.openai.com/v1',
      hasApiKey: true,
      apiKeyMasked: 'sk-••••7890',
      temperatureMode: 'send',
      tokenParameter: 'max_completion_tokens',
      timeoutMs: 15000,
      toolCallingSupported: true,
      inputPricePerMillionUsd: 0.15,
      outputPricePerMillionUsd: 0.6,
      isDefault: true,
      enabled: true,
      lastTestedAt: null,
      lastTestStatus: null,
      lastTestMessage: null,
      createdAt: '2026-12-14T12:00:00.000Z',
      updatedAt: '2026-12-14T12:00:00.000Z',
    },
  ],
};

function mountPage(role: 'owner' | 'viewer') {
  const pinia = createPinia();
  setActivePinia(pinia);
  const ws = useWorkspaceStore(pinia);
  ws.workspaces = [
    {
      id: 'ws-a',
      name: '测试空间',
      slug: 'ws-a',
      createdAt: '2026-12-14T00:00:00.000Z',
      role,
    },
  ];
  ws.currentWorkspaceId = 'ws-a';
  return mount(ModelProfilesPage, { global: { plugins: [pinia] } });
}

describe('ModelProfilesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listModelProfiles).mockResolvedValue(sampleResponse);
  });

  it('renders masked credentials and allows owner to test connectivity', async () => {
    vi.mocked(testModelProfile).mockResolvedValue({
      ok: true,
      provider: 'openai_compatible',
      model: 'gpt-4o-mini',
      latencyMs: 85,
      status: 'ok',
      message: '供应商连通正常',
      testedAt: '2026-12-14T12:10:00.000Z',
    });

    const wrapper = mountPage('owner');
    await flushPromises();

    expect(wrapper.text()).toContain('OpenAI Mini');
    expect(wrapper.text()).toContain('gpt-4o-mini');
    expect(wrapper.text()).toContain('OpenAI 兼容');
    // 列表行不再展示掩码密钥胶囊，仅在未配置密钥时提示待填
    expect(wrapper.text()).not.toContain('sk-••••7890');
    expect(wrapper.text()).not.toContain('待填 API Key');
    expect(wrapper.text()).toContain('新建模型配置');
    // 已移除虚假的「内置兜底模型」折叠条
    expect(wrapper.text()).not.toContain('内置兜底模型');
    expect(wrapper.text()).not.toContain('mock-model');

    expect(createModelProfile).not.toHaveBeenCalled();
    expect(deleteModelProfile).not.toHaveBeenCalled();

    const testBtn = wrapper.findAll('button').find((b) => b.text().includes('测试连通'));
    expect(testBtn).toBeDefined();
    await testBtn!.trigger('click');
    await flushPromises();
    expect(testModelProfile).toHaveBeenCalledWith('ws-a', 'mp-1');
    expect(document.body.textContent).toContain('供应商连通正常');
    wrapper.unmount();
  });

  it('hides write actions for viewer role', async () => {
    const wrapper = mountPage('viewer');
    await flushPromises();

    expect(wrapper.text()).toContain('OpenAI Mini');
    expect(wrapper.text()).not.toContain('新建模型配置');
    expect(wrapper.text()).not.toContain('测试连通');
    expect(wrapper.find('button[aria-label="删除配置"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('hides pending API key pill and empty pricing when unconfigured', async () => {
    vi.mocked(listModelProfiles).mockResolvedValueOnce({
      ...sampleResponse,
      items: [
        {
          ...sampleResponse.items[0]!,
          id: 'mp-2',
          name: 'Chatgpt',
          hasApiKey: false,
          apiKeyMasked: null,
          inputPricePerMillionUsd: null,
          outputPricePerMillionUsd: null,
        },
      ],
    });
    const wrapper = mountPage('owner');
    await flushPromises();

    expect(wrapper.text()).toContain('Chatgpt');
    expect(wrapper.text()).not.toContain('待填 API Key');
    expect(wrapper.text()).not.toContain('未配置单价');
    wrapper.unmount();
  });
});
