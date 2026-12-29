import type { AppIconName } from '@/components/ui/AppIcon.vue';
import type { BadgeTone } from '@/components/ui/GeometricBadge.vue';

export type NodeSemanticKind =
  'start' | 'llm' | 'agent' | 'condition' | 'knowledge' | 'http' | 'template' | 'end' | 'legacy';

export interface NodeThemeSpec {
  kind: NodeSemanticKind;
  label: string;
  shortTag: string;
  icon: AppIconName;
  tone: BadgeTone;
  /** 孔版印刷/印章主色（图标、小地图色块、选中高亮） */
  color: string;
  /** 手撕纸胶带/节点顶部色带颜色 */
  tapeColor: string;
  /** 柔和纸面底色（图标徽章、浅色胶囊） */
  softBg: string;
  /** 浅色描边或胶带边框色 */
  softBorder: string;
  /** 小地图实心语义色块 */
  minimapColor: string;
  /** 头部微弱纸色洗染 */
  headerTint: string;
}

/**
 * 全局唯一的节点语义色彩映射表（低饱和孔版印刷 / 印章色系）
 * 左侧组件库图标、画布节点顶部手撕胶带/色标、配置抽屉头部与左下角小地图色块全部同源读取此表。
 */
export const NODE_THEME_MAP: Record<NodeSemanticKind, NodeThemeSpec> = {
  start: {
    kind: 'start',
    label: '入口节点',
    shortTag: '流程入口',
    icon: 'start',
    tone: 'green',
    color: '#3D7A68',
    tapeColor: '#4E8C79',
    softBg: '#E6F1ED',
    softBorder: '#C7DFD7',
    minimapColor: '#4E8C79',
    headerTint:
      'linear-gradient(135deg, rgba(61, 122, 104, 0.1) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  llm: {
    kind: 'llm',
    label: 'LLM 节点',
    shortTag: '模型推理',
    icon: 'sparkles',
    tone: 'violet',
    color: '#46568C',
    tapeColor: '#5668A3',
    softBg: '#EAEEF7',
    softBorder: '#CDD6EA',
    minimapColor: '#5668A3',
    headerTint:
      'linear-gradient(135deg, rgba(70, 86, 140, 0.1) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  agent: {
    kind: 'agent',
    label: 'Agent 节点',
    shortTag: '自主工具',
    icon: 'agent',
    tone: 'blue',
    color: '#36618E',
    tapeColor: '#4674A3',
    softBg: '#E7EFF7',
    softBorder: '#C7D9EB',
    minimapColor: '#4674A3',
    headerTint:
      'linear-gradient(135deg, rgba(54, 97, 142, 0.1) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  condition: {
    kind: 'condition',
    label: '条件分支',
    shortTag: '分支判断',
    icon: 'branch',
    tone: 'amber',
    color: '#B5842A',
    tapeColor: '#C4943B',
    softBg: '#F7F0E1',
    softBorder: '#E5D6B5',
    minimapColor: '#C4943B',
    headerTint:
      'linear-gradient(135deg, rgba(181, 132, 42, 0.11) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  knowledge: {
    kind: 'knowledge',
    label: '知识检索',
    shortTag: '向量检索',
    icon: 'knowledge',
    tone: 'teal',
    color: '#6E5B7B',
    tapeColor: '#816D8F',
    softBg: '#EFEBF2',
    softBorder: '#D8CEE0',
    minimapColor: '#816D8F',
    headerTint:
      'linear-gradient(135deg, rgba(110, 91, 123, 0.1) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  http: {
    kind: 'http',
    label: 'HTTP 请求',
    shortTag: '接口请求',
    icon: 'globe',
    tone: 'orange',
    color: '#B85D43',
    tapeColor: '#C96E54',
    softBg: '#F7EAE6',
    softBorder: '#E7CCC4',
    minimapColor: '#C96E54',
    headerTint:
      'linear-gradient(135deg, rgba(184, 93, 67, 0.1) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  template: {
    kind: 'template',
    label: '模板处理',
    shortTag: '模板拼接',
    icon: 'template',
    tone: 'blue',
    color: '#536B78',
    tapeColor: '#667F8D',
    softBg: '#EAEFF2',
    softBorder: '#CCD7DD',
    minimapColor: '#667F8D',
    headerTint:
      'linear-gradient(135deg, rgba(83, 107, 120, 0.1) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  end: {
    kind: 'end',
    label: '结束节点',
    shortTag: '结果输出',
    icon: 'end',
    tone: 'neutral',
    color: '#4A4743',
    tapeColor: '#5D5954',
    softBg: '#ECEAE6',
    softBorder: '#D4D0C9',
    minimapColor: '#5D5954',
    headerTint:
      'linear-gradient(135deg, rgba(74, 71, 67, 0.09) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
  legacy: {
    kind: 'legacy',
    label: '工作流节点',
    shortTag: '节点积木',
    icon: 'cube',
    tone: 'neutral',
    color: '#78726B',
    tapeColor: '#8B857D',
    softBg: '#F0EEE9',
    softBorder: '#DCD8D0',
    minimapColor: '#8B857D',
    headerTint:
      'linear-gradient(135deg, rgba(120, 114, 107, 0.08) 0%, rgba(250, 248, 243, 0.96) 100%)',
  },
};

export function resolveNodeSemanticKind(iconOrType?: string | null): NodeSemanticKind {
  if (!iconOrType) return 'legacy';
  const normalized = iconOrType.toLowerCase();
  if (normalized in NODE_THEME_MAP) {
    return normalized as NodeSemanticKind;
  }
  if (normalized.includes('start')) return 'start';
  if (normalized.includes('end')) return 'end';
  if (normalized.includes('llm')) return 'llm';
  if (normalized.includes('agent')) return 'agent';
  if (normalized.includes('condition') || normalized.includes('branch')) return 'condition';
  if (normalized.includes('knowledge') || normalized.includes('retrieval')) return 'knowledge';
  if (normalized.includes('http')) return 'http';
  if (normalized.includes('template')) return 'template';
  return 'legacy';
}

export function getNodeTheme(iconOrType?: string | null): NodeThemeSpec {
  return NODE_THEME_MAP[resolveNodeSemanticKind(iconOrType)];
}
