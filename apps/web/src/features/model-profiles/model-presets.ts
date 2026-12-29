import type { ModelProviderType } from '@agentflow/shared-types';

export type ModelTokenParameter = 'max_completion_tokens' | 'max_tokens';

export type ModelVendorPresetId =
  | 'openai'
  | 'deepseek'
  | 'anthropic'
  | 'gemini'
  | 'qwen'
  | 'glm'
  | 'moonshot'
  | 'siliconflow'
  | 'custom'
  | 'mock';

export interface ModelVendorPreset {
  id: ModelVendorPresetId;
  label: string;
  group: 'common' | 'custom';
  /** 实际提交给后端的协议类型（后端仅支持 openai_compatible / mock） */
  provider: ModelProviderType;
  /** 常用 OpenAI 兼容接口地址；留空表示需用户自行确认填写 */
  baseUrl: string;
  /** 示例默认模型 ID；留空表示需用户自行确认填写 */
  model: string;
  modelPlaceholder: string;
  tokenParameter: ModelTokenParameter;
  /** 需提醒用户核对接口地址或模型 ID */
  hint?: string;
}

export const MODEL_VENDOR_PRESETS: readonly ModelVendorPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: '',
    modelPlaceholder: '输入官方最新模型 ID',
    tokenParameter: 'max_completion_tokens',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    model: '',
    modelPlaceholder: '输入官方最新模型 ID',
    tokenParameter: 'max_tokens',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: '',
    model: '',
    modelPlaceholder: 'claude 模型 ID',
    tokenParameter: 'max_tokens',
    hint: '当前使用 OpenAI 兼容协议；请填写兼容网关地址，Anthropic 原生接口尚未接入',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.0-flash',
    modelPlaceholder: 'gemini-2.0-flash',
    tokenParameter: 'max_tokens',
  },
  {
    id: 'qwen',
    label: '通义千问 Qwen',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    modelPlaceholder: 'qwen-plus',
    tokenParameter: 'max_tokens',
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    modelPlaceholder: 'glm-4-flash',
    tokenParameter: 'max_tokens',
  },
  {
    id: 'moonshot',
    label: 'Moonshot / Kimi',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    modelPlaceholder: 'moonshot-v1-8k',
    tokenParameter: 'max_tokens',
  },
  {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    group: 'common',
    provider: 'openai_compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: '',
    modelPlaceholder: 'Qwen/Qwen2.5-7B-Instruct',
    tokenParameter: 'max_tokens',
    hint: '请填写平台上的完整模型 ID',
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容',
    group: 'custom',
    provider: 'openai_compatible',
    baseUrl: '',
    model: '',
    modelPlaceholder: 'model-id',
    tokenParameter: 'max_tokens',
  },
];

export function findVendorPreset(id: ModelVendorPresetId): ModelVendorPreset {
  return MODEL_VENDOR_PRESETS.find((item) => item.id === id) ?? MODEL_VENDOR_PRESETS[0]!;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}

/** 编辑已有配置时，根据协议与接口地址反推所属厂商预设 */
export function detectVendorPreset(
  provider: ModelProviderType,
  baseUrl: string | null,
): ModelVendorPresetId {
  if (provider === 'mock') return 'custom';
  const host = hostOf(baseUrl ?? '');
  if (!host) return 'custom';
  const matched = MODEL_VENDOR_PRESETS.find(
    (item) =>
      item.baseUrl && item.provider === 'openai_compatible' && hostOf(item.baseUrl) === host,
  );
  return matched?.id ?? 'custom';
}

export type TokenParameterChoice = 'auto' | ModelTokenParameter;

export const TOKEN_PARAMETER_OPTIONS: readonly {
  value: string;
  label: string;
  disabled?: boolean;
}[] = [
  { value: 'auto', label: '自动匹配（按所选厂商）' },
  { value: 'max_completion_tokens', label: 'max_completion_tokens（OpenAI 新模型）' },
  { value: 'max_tokens', label: 'max_tokens（兼容多数接口）' },
  { value: 'max_output_tokens', label: 'max_output_tokens（需 Gemini 原生适配）', disabled: true },
  { value: 'num_predict', label: 'num_predict（需 Ollama 原生适配）', disabled: true },
  { value: 'custom', label: '自定义参数名（需扩展后端契约）', disabled: true },
  { value: 'omit', label: '不传递（需扩展后端契约）', disabled: true },
];

/** 由名称或模型 ID 生成符合后端规则（A-Za-z0-9._:/-）的配置标识 */
export function slugifyProfileKey(...sources: string[]): string {
  for (const source of sources) {
    const slug = source
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._:/-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.:/]+|[-.:/]+$/g, '')
      .slice(0, 80);
    if (slug) return slug;
  }
  return '';
}
