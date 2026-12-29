<script setup lang="ts">
import { computed } from 'vue';
import AppIcon from '@/components/ui/AppIcon.vue';

type ProviderBrand =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'deepseek'
  | 'qwen'
  | 'ollama'
  | 'glm'
  | 'moonshot'
  | 'fallback';

const props = withDefaults(
  defineProps<{
    provider?: string | null;
    model?: string | null;
    name?: string | null;
    baseUrl?: string | null;
    size?: 'xs' | 'md' | 'lg';
  }>(),
  {
    provider: '',
    model: '',
    name: '',
    baseUrl: '',
    size: 'lg',
  },
);

const rawSvgModules = import.meta.glob<string>('../../../assets/provider-icons/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const svgByBrand: Record<string, string> = Object.fromEntries(
  Object.entries(rawSvgModules).map(([path, svg]) => {
    const filename =
      path
        .split('/')
        .pop()
        ?.replace(/\.svg$/i, '')
        .toLowerCase() ?? '';
    return [filename, svg];
  }),
);

const EXPLICIT_BRANDS: ReadonlySet<string> = new Set([
  'openai',
  'anthropic',
  'gemini',
  'deepseek',
  'qwen',
  'ollama',
  'glm',
  'moonshot',
]);

function matchBrandByText(text: string): ProviderBrand | null {
  const value = text.trim().toLowerCase();
  if (!value) return null;
  if (/deepseek/.test(value)) return 'deepseek';
  if (/anthropic|claude/.test(value)) return 'anthropic';
  if (/google|gemini/.test(value)) return 'gemini';
  if (/qwen|tongyi|qwq/.test(value)) return 'qwen';
  if (/ollama/.test(value)) return 'ollama';
  if (/glm|zhipu|chatglm/.test(value)) return 'glm';
  if (/moonshot|kimi/.test(value)) return 'moonshot';
  if (/(^|[^a-z0-9])(openai|chatgpt|gpt|o1|o3|o4)([^a-z0-9]|$)|gpt-|o1-|o3-|o4-/.test(value)) {
    return 'openai';
  }
  return null;
}

function matchBrandByBaseUrl(baseUrl: string): ProviderBrand | null {
  const raw = baseUrl.trim();
  if (!raw) return null;
  let host: string;
  try {
    host = new URL(raw).host.toLowerCase();
  } catch {
    host = raw.toLowerCase();
  }
  if (!host) return null;
  if (host.includes('deepseek')) return 'deepseek';
  if (host.includes('anthropic')) return 'anthropic';
  if (host.includes('googleapis') || host.includes('gemini')) return 'gemini';
  if (host.includes('dashscope') || host.includes('aliyuncs')) return 'qwen';
  if (host.includes('bigmodel') || host.includes('zhipu')) return 'glm';
  if (host.includes('moonshot')) return 'moonshot';
  if (host.includes('ollama') || host.includes(':11434')) return 'ollama';
  if (
    host === 'api.openai.com' ||
    host.endsWith('.openai.com') ||
    host.endsWith('.openai.azure.com')
  ) {
    return 'openai';
  }
  return null;
}

const brand = computed<ProviderBrand>(() => {
  const rawProvider = (props.provider ?? '').trim().toLowerCase();
  // 1. 显式传入具体厂商 ID（如弹窗供应商选择器）时优先使用
  if (EXPLICIT_BRANDS.has(rawProvider)) {
    return rawProvider as ProviderBrand;
  }

  // 2. 通信协议（openai_compatible / custom / siliconflow 等）不代表品牌：
  //    优先按模型 ID 识别（适配聚合网关/自定义代理下多模型共存）
  const fromModel = matchBrandByText(props.model ?? '');
  if (fromModel) return fromModel;

  // 3. 其次按接口地址域名（host）识别，避免把 /openai 兼容路径误判为 OpenAI
  const fromUrl = matchBrandByBaseUrl(props.baseUrl ?? '');
  if (fromUrl) return fromUrl;

  // 4. 最后按展示名称识别
  const fromName = matchBrandByText(props.name ?? '');
  if (fromName) return fromName;

  return 'fallback';
});

const resolvedSvg = computed(() => {
  if (brand.value === 'fallback') return '';
  return svgByBrand[brand.value] ?? '';
});

const activeVisualClass = computed(() => (resolvedSvg.value ? `is-${brand.value}` : 'is-fallback'));

const brandLabel = computed(() => {
  switch (brand.value) {
    case 'openai':
      return 'OpenAI';
    case 'anthropic':
      return 'Anthropic';
    case 'gemini':
      return 'Google Gemini';
    case 'deepseek':
      return 'DeepSeek';
    case 'qwen':
      return 'Qwen';
    case 'ollama':
      return 'Ollama';
    case 'glm':
      return 'GLM';
    case 'moonshot':
      return 'Moonshot';
    default:
      return '通用模型';
  }
});
</script>

<template>
  <div
    class="provider-icon-badge"
    :class="[activeVisualClass, `size-${size}`]"
    :aria-label="brandLabel"
  >
    <!-- eslint-disable-next-line vue/no-v-html -->
    <span v-if="resolvedSvg" class="provider-icon-raw" aria-hidden="true" v-html="resolvedSvg" />
    <AppIcon v-else name="cpu" :size="20" aria-hidden="true" />
  </div>
</template>

<style scoped lang="scss">
.provider-icon-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 16px;
}

.provider-icon-badge.size-lg {
  width: 44px;
  height: 44px;
}

.provider-icon-badge.size-md {
  width: 40px;
  height: 40px;
  border-radius: 14px;
}

.provider-icon-badge.size-xs {
  width: 24px;
  height: 24px;
  border-radius: 8px;
}

.provider-icon-raw {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
}

.provider-icon-raw :deep(svg) {
  width: 24px;
  height: 24px;
  display: block;
  flex-shrink: 0;
}

.provider-icon-badge.size-md .provider-icon-raw,
.provider-icon-badge.size-md .provider-icon-raw :deep(svg) {
  width: 22px;
  height: 22px;
}

.provider-icon-badge.size-xs .provider-icon-raw,
.provider-icon-badge.size-xs .provider-icon-raw :deep(svg) {
  width: 16px;
  height: 16px;
}

.provider-icon-badge.is-openai {
  background: #ffffff;
  border: 1px solid rgba(228, 228, 231, 0.9);
  box-shadow: 0 1px 2px rgba(24, 24, 27, 0.04);
  color: #18181b;
}

.provider-icon-badge.is-anthropic {
  background: #fff7ed;
  color: #ea580c;
}

.provider-icon-badge.is-gemini {
  background: #eef2ff;
  color: #4f46e5;
}

.provider-icon-badge.is-deepseek {
  background: #f0f9ff;
  color: #0284c7;
}

.provider-icon-badge.is-qwen {
  background: #f5f3ff;
  color: #7c3aed;
}

.provider-icon-badge.is-ollama {
  background: #f4f4f5;
  color: #3f3f46;
}

.provider-icon-badge.is-glm {
  background: #eff6ff;
  color: #2563eb;
}

.provider-icon-badge.is-moonshot {
  background: #f4f4f5;
  color: #27272a;
}

.provider-icon-badge.is-fallback {
  background: #f4f4f5;
  color: #52525b;
}
</style>
