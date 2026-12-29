import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ModelProviderIcon from './ModelProviderIcon.vue';

describe('ModelProviderIcon', () => {
  it('renders DeepSeek icon for openai_compatible DeepSeek models', () => {
    const wrapper = mount(ModelProviderIcon, {
      props: {
        provider: 'openai_compatible',
        model: 'deepseek-1412',
        name: '大肥鱼',
        baseUrl: 'https://api.deepseek.com/v1',
      },
    });
    const badge = wrapper.get('.provider-icon-badge');
    expect(badge.classes()).toContain('is-deepseek');
    expect(badge.attributes('aria-label')).toBe('DeepSeek');
  });

  it('distinguishes different model families behind the same openai_compatible gateway', () => {
    const claude = mount(ModelProviderIcon, {
      props: {
        provider: 'openai_compatible',
        model: 'claude-3-7-sonnet',
        name: '网关模型',
        baseUrl: 'https://gateway.example.com/openai/v1',
      },
    });
    expect(claude.get('.provider-icon-badge').classes()).toContain('is-anthropic');

    const qwen = mount(ModelProviderIcon, {
      props: {
        provider: 'openai_compatible',
        model: 'qwen-plus',
        name: '网关模型',
        baseUrl: 'https://gateway.example.com/openai/v1',
      },
    });
    expect(qwen.get('.provider-icon-badge').classes()).toContain('is-qwen');
  });

  it('falls back to generic cpu icon instead of OpenAI when model and host are custom', () => {
    const wrapper = mount(ModelProviderIcon, {
      props: {
        provider: 'openai_compatible',
        model: '111',
        name: '1111',
        baseUrl: 'https://gateway.example.com/openai/v1',
      },
    });
    const badge = wrapper.get('.provider-icon-badge');
    expect(badge.classes()).toContain('is-fallback');
    expect(badge.attributes('aria-label')).toBe('通用模型');
  });

  it('matches OpenAI when baseUrl host is api.openai.com or explicit provider is openai', () => {
    const byUrl = mount(ModelProviderIcon, {
      props: {
        provider: 'openai_compatible',
        model: 'custom-deployment',
        name: '1111',
        baseUrl: 'https://api.openai.com/v1',
      },
    });
    expect(byUrl.get('.provider-icon-badge').classes()).toContain('is-openai');

    const explicit = mount(ModelProviderIcon, {
      props: {
        provider: 'openai',
        model: 'deepseek-test',
        name: '切换预览',
      },
    });
    expect(explicit.get('.provider-icon-badge').classes()).toContain('is-openai');
  });
});
