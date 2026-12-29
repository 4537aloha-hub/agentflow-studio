<script setup lang="ts">
export type AppIconName =
  | 'logo'
  | 'canvas'
  | 'apps'
  | 'knowledge'
  | 'agent'
  | 'tools'
  | 'models'
  | 'runs'
  | 'analytics'
  | 'workspace'
  | 'members'
  | 'command'
  | 'search'
  | 'plus'
  | 'play'
  | 'check'
  | 'x'
  | 'refresh'
  | 'copy'
  | 'link'
  | 'user'
  | 'corner-down-left'
  | 'trash'
  | 'edit'
  | 'shield'
  | 'alert'
  | 'sparkles'
  | 'bot'
  | 'compass'
  | 'message-square'
  | 'cpu'
  | 'database'
  | 'globe'
  | 'calculator'
  | 'branch'
  | 'template'
  | 'start'
  | 'end'
  | 'arrow-left'
  | 'arrow-right'
  | 'arrow-up-right'
  | 'more-horizontal'
  | 'archive-restore'
  | 'trash-2'
  | 'chevron-down'
  | 'logout'
  | 'layers'
  | 'pulse'
  | 'activity'
  | 'clock'
  | 'history'
  | 'upload'
  | 'download'
  | 'send'
  | 'sliders'
  | 'key'
  | 'cube'
  | 'hexagon'
  | 'prism'
  | 'orbit'
  | 'bolt'
  | 'lock'
  | 'code'
  | 'undo'
  | 'redo'
  | 'check-circle'
  | 'alert-circle'
  | 'archive'
  | 'info'
  | 'minus'
  | 'maximize'
  | 'map'
  | 'save'
  | 'loader'
  | 'settings'
  | 'eye'
  | 'eye-off';

withDefaults(
  defineProps<{
    name: AppIconName;
    size?: number;
  }>(),
  {
    size: 18,
  },
);
</script>

<template>
  <svg
    class="af-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <!-- 品牌几何矢量 Logo -->
    <template v-if="name === 'logo'">
      <rect
        x="3"
        y="3"
        width="8"
        height="8"
        rx="2.5"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="13"
        y="13"
        width="8"
        height="8"
        rx="2.5"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <circle cx="17" cy="7" r="3.5" fill="currentColor" />
      <path
        d="M11 7h2.5M7 11v4a2 2 0 0 0 2 2h4"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </template>

    <!-- 空间画布 / 工作流 -->
    <template v-else-if="name === 'canvas'">
      <rect
        x="3"
        y="4"
        width="6.5"
        height="6.5"
        rx="2"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="14.5"
        y="13.5"
        width="6.5"
        height="6.5"
        rx="2"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <circle cx="17.75" cy="7.25" r="2.75" stroke="currentColor" stroke-width="1.8" />
      <path
        d="M9.5 7.25H15M6.25 10.5v4.25a2 2 0 0 0 2 2h6.25"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </template>

    <!-- 智能体 / AI 应用 -->
    <template v-else-if="name === 'apps'">
      <rect
        x="3.5"
        y="3.5"
        width="7"
        height="7"
        rx="2.2"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="13.5"
        y="3.5"
        width="7"
        height="7"
        rx="2.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="3.5"
        y="13.5"
        width="7"
        height="7"
        rx="2.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="13.5"
        y="13.5"
        width="7"
        height="7"
        rx="2.2"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
    </template>

    <!-- 知识库 -->
    <template v-else-if="name === 'knowledge'">
      <path
        d="M4.5 6.5A2.5 2.5 0 0 1 7 4h11a1.5 1.5 0 0 1 1.5 1.5v12.5H7a2.5 2.5 0 0 0-2.5 2V6.5Z"
        fill="currentColor"
        fill-opacity="0.16"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path
        d="M4.5 18a2 2 0 0 1 2-2h13v3.5a.5.5 0 0 1-.5.5H6.5a2 2 0 0 1-2-2Z"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path d="M9 8.5h6M9 12h4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </template>

    <!-- 对话实验舱 / Agent -->
    <template v-else-if="name === 'agent'">
      <rect
        x="3.5"
        y="4.5"
        width="17"
        height="12.5"
        rx="3.5"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M8 17l-2.5 3.5V17"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <circle cx="9.2" cy="10.7" r="1.3" fill="currentColor" />
      <circle cx="14.8" cy="10.7" r="1.3" fill="currentColor" />
    </template>

    <!-- 工具与 MCP -->
    <template v-else-if="name === 'tools'">
      <path
        d="M14.7 6.3a4.5 4.5 0 0 0-5.9 5.9l-4.5 4.5a1.8 1.8 0 1 0 2.5 2.5l4.5-4.5a4.5 4.5 0 0 0 5.9-5.9l-2.4 2.4-2.5-2.5 2.4-2.4Z"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
    </template>

    <!-- 模型供应商 -->
    <template v-else-if="name === 'models' || name === 'cpu'">
      <rect
        x="6.5"
        y="6.5"
        width="11"
        height="11"
        rx="2.5"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect x="9.8" y="9.8" width="4.4" height="4.4" rx="1" fill="currentColor" />
      <path
        d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </template>

    <!-- 运行调试 -->
    <template v-else-if="name === 'runs'">
      <rect
        x="3.5"
        y="4.5"
        width="17"
        height="15"
        rx="3"
        fill="currentColor"
        fill-opacity="0.16"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M7.5 12h2.2l1.6-3.2 2.2 6.4 1.5-3.2h1.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>

    <!-- 运行分析 -->
    <template v-else-if="name === 'analytics'">
      <rect
        x="4"
        y="13"
        width="3.8"
        height="7"
        rx="1.2"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="10.1"
        y="9"
        width="3.8"
        height="11"
        rx="1.2"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="16.2"
        y="4.5"
        width="3.8"
        height="15.5"
        rx="1.2"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
    </template>

    <!-- 空间设置 -->
    <template v-else-if="name === 'workspace'">
      <path
        d="M12 3.5 19.5 7.7v8.6L12 20.5l-7.5-4.2V7.7L12 3.5Z"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path
        d="M12 12l7.5-4.3M12 12v8.5M12 12L4.5 7.7"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </template>

    <!-- 成员管理 -->
    <template v-else-if="name === 'members'">
      <circle
        cx="9.2"
        cy="8.5"
        r="3.2"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M3.8 19a5.4 5.4 0 0 1 10.8 0"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <circle cx="16.6" cy="9.5" r="2.4" stroke="currentColor" stroke-width="1.7" />
      <path
        d="M16 14.5a4.2 4.2 0 0 1 4.2 4.2"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
      />
    </template>

    <!-- 快捷指令 -->
    <template v-else-if="name === 'command'">
      <path
        d="M9 9h6v6H9V9Zm0 0V6.8A2.3 2.3 0 1 0 6.7 9H9Zm6 0V6.8a2.3 2.3 0 1 1 2.3 2.2H15Zm0 6v2.2a2.3 2.3 0 1 0 2.3-2.2H15Zm-6 0v2.2A2.3 2.3 0 1 1 6.7 15H9Z"
        fill="currentColor"
        fill-opacity="0.15"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linejoin="round"
      />
    </template>

    <!-- 搜索 -->
    <template v-else-if="name === 'search'">
      <circle
        cx="11"
        cy="11"
        r="6.5"
        fill="currentColor"
        fill-opacity="0.14"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path d="m16 16 4 4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
    </template>

    <!-- 加号 -->
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    </template>

    <!-- 播放 / 试运行 -->
    <template v-else-if="name === 'play' || name === 'start'">
      <path
        d="M7.5 5.8c0-1 1.1-1.6 2-1.1l9.5 6.2c.8.5.8 1.7 0 2.2l-9.5 6.2c-.9.5-2-.1-2-1.1V5.8Z"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
    </template>

    <!-- 结束节点 -->
    <template v-else-if="name === 'end'">
      <rect
        x="5"
        y="5"
        width="14"
        height="14"
        rx="4"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect x="9.5" y="9.5" width="5" height="5" rx="1.2" fill="currentColor" />
    </template>

    <!-- 勾选 / 批准 -->
    <template v-else-if="name === 'check'">
      <path
        d="m5 12.5 4.5 4.5L19 7.5"
        stroke="currentColor"
        stroke-width="2.1"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>

    <!-- 关闭 / 拒绝 -->
    <template v-else-if="name === 'x'">
      <path
        d="m6.5 6.5 11 11m0-11-11 11"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      />
    </template>

    <!-- 刷新 / 同步 -->
    <template v-else-if="name === 'refresh'">
      <path
        d="M20 11a8 8 0 0 0-14.5-4.6M4 4.5v3.8h3.8M4 13a8 8 0 0 0 14.5 4.6M20 19.5v-3.8h-3.8"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>

    <!-- 复制 -->
    <template v-else-if="name === 'user'">
      <circle cx="12" cy="8" r="4" stroke="currentColor" stroke-width="1.9" />
      <path
        d="M5 20a7 7 0 0 1 14 0"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
      />
    </template>
    <template v-else-if="name === 'corner-down-left'">
      <polyline
        points="9 10 4 15 9 20"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M20 4v7a4 4 0 0 1-4 4H4"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'link'">
      <path
        d="M9 17H7A5 5 0 0 1 7 7h2"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M15 7h2a5 5 0 1 1 0 10h-2"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <line
        x1="8"
        y1="12"
        x2="16"
        y2="12"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
      />
    </template>
    <template v-else-if="name === 'copy'">
      <rect
        x="8.5"
        y="8.5"
        width="11"
        height="11"
        rx="2.2"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M5.5 15.5H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </template>

    <!-- 删除 -->
    <template v-else-if="name === 'trash'">
      <path
        d="M4.5 7h15M9.5 4.5h5M7 7l.8 11.5a1.8 1.8 0 0 0 1.8 1.5h4.8a1.8 1.8 0 0 0 1.8-1.5L17 7"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>

    <!-- 编辑 -->
    <template v-else-if="name === 'edit'">
      <path
        d="M4.5 19.5h4l10.2-10.2a1.8 1.8 0 0 0 0-2.5l-1.5-1.5a1.8 1.8 0 0 0-2.5 0L4.5 15.5v4Z"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
    </template>

    <!-- 安全盾牌 / 审批 -->
    <template v-else-if="name === 'shield'">
      <path
        d="M12 3.5 19 6.3v5.4c0 4.5-3 7.6-7 8.8-4-1.2-7-4.3-7-8.8V6.3L12 3.5Z"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path
        d="m9.2 12 2 2 3.8-4"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>

    <!-- 警示 -->
    <template v-else-if="name === 'alert'">
      <path
        d="M10.7 4.5a1.5 1.5 0 0 1 2.6 0l7 12.2a1.5 1.5 0 0 1-1.3 2.3H5a1.5 1.5 0 0 1-1.3-2.3l7-12.2Z"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path d="M12 9.5v4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
      <circle cx="12" cy="16.2" r="1" fill="currentColor" />
    </template>

    <!-- 星光 / LLM -->
    <template v-else-if="name === 'sparkles'">
      <path
        d="M12 3.5 14 9l5.5 2-5.5 2-2 5.5L10 13l-5.5-2L10 9l2-5.5Z"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linejoin="round"
      />
      <circle cx="18.5" cy="5.5" r="1.2" fill="currentColor" />
    </template>

    <!-- 数据库 -->
    <template v-else-if="name === 'database'">
      <ellipse
        cx="12"
        cy="6.5"
        rx="7"
        ry="2.8"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M5 6.5v11c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-11M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"
        stroke="currentColor"
        stroke-width="1.8"
      />
    </template>

    <!-- HTTP / 网络 -->
    <template v-else-if="name === 'globe'">
      <circle
        cx="12"
        cy="12"
        r="8"
        fill="currentColor"
        fill-opacity="0.16"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <ellipse cx="12" cy="12" rx="3.4" ry="8" stroke="currentColor" stroke-width="1.6" />
      <path d="M4.3 9.5h15.4M4.3 14.5h15.4" stroke="currentColor" stroke-width="1.6" />
    </template>

    <!-- 计算器 -->
    <template v-else-if="name === 'calculator'">
      <rect
        x="5"
        y="3.5"
        width="14"
        height="17"
        rx="2.5"
        fill="currentColor"
        fill-opacity="0.16"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect
        x="8"
        y="6.5"
        width="8"
        height="3.2"
        rx="1"
        fill="currentColor"
        fill-opacity="0.3"
        stroke="currentColor"
        stroke-width="1.5"
      />
      <circle cx="9" cy="13.2" r="1" fill="currentColor" />
      <circle cx="12" cy="13.2" r="1" fill="currentColor" />
      <circle cx="15" cy="13.2" r="1" fill="currentColor" />
      <circle cx="9" cy="16.8" r="1" fill="currentColor" />
      <circle cx="12" cy="16.8" r="1" fill="currentColor" />
      <circle cx="15" cy="16.8" r="1" fill="currentColor" />
    </template>

    <!-- 条件分支 -->
    <template v-else-if="name === 'branch'">
      <circle
        cx="6.5"
        cy="6.5"
        r="2.3"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <circle
        cx="17.5"
        cy="7.5"
        r="2.3"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <circle
        cx="6.5"
        cy="17.5"
        r="2.3"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M6.5 8.8v6.4M8.8 6.5h4.2a2.2 2.2 0 0 1 2.2 2.2v0"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </template>

    <!-- 模板处理 -->
    <template v-else-if="name === 'template'">
      <path
        d="M8.5 5.5c-1.5 0-2 .8-2 2v2.4c0 1.2-.8 2.1-2 2.1 1.2 0 2 .9 2 2.1v2.4c0 1.2.5 2 2 2M15.5 5.5c1.5 0 2 .8 2 2v2.4c0 1.2.8 2.1 2 2.1-1.2 0-2 .9-2 2.1v2.4c0 1.2-.5 2-2 2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </template>

    <!-- 箭头与导航辅助 -->
    <template v-else-if="name === 'arrow-left'">
      <path
        d="M19 12H5m0 0 5.5-5.5M5 12l5.5 5.5"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'arrow-right'">
      <path
        d="M5 12h14m0 0-5.5-5.5M19 12l-5.5 5.5"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'arrow-up-right'">
      <path
        d="M7 17 17 7M8 7h9v9"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'more-horizontal'">
      <circle cx="5" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="19" cy="12" r="1" fill="currentColor" />
    </template>
    <template v-else-if="name === 'chevron-down'">
      <path
        d="m6.5 9.5 5.5 5.5 5.5-5.5"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'logout'">
      <path
        d="M10 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h4M15.5 8l4 4-4 4M19.5 12H9.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'layers'">
      <path
        d="m12 4 8 4.2-8 4.3-8-4.3L12 4Z"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path
        d="m4 12.2 8 4.3 8-4.3M4 16l8 4.3 8-4.3"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'pulse' || name === 'activity'">
      <path
        d="M3.5 12h4l2.2-5.5 3.6 11 2.2-5.5h5"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'clock' || name === 'history'">
      <circle
        cx="12"
        cy="12"
        r="8"
        fill="currentColor"
        fill-opacity="0.16"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M12 7.5V12l3 2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'upload'">
      <path
        d="M12 15.5V5.5m0 0-3.8 3.8M12 5.5l3.8 3.8M4.5 16v2a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'download'">
      <path
        d="M12 5.5v10m0 0-3.8-3.8M12 15.5l3.8-3.8M4.5 16v2a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'send'">
      <path
        d="M4 11.5 19.5 4.5l-4.2 15-3.3-5.2L4 11.5Z"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'sliders'">
      <path
        d="M4.5 7h15M4.5 12h15M4.5 17h15"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <circle cx="9" cy="7" r="2" fill="currentColor" />
      <circle cx="15" cy="12" r="2" fill="currentColor" />
      <circle cx="10.5" cy="17" r="2" fill="currentColor" />
    </template>
    <template v-else-if="name === 'key'">
      <circle
        cx="8.5"
        cy="12"
        r="3.8"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M12.3 12h7.2m-2.5 0v2.8m-2.5-2.8v2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
    </template>

    <!-- 几何应用图腾系列 -->
    <template v-else-if="name === 'cube'">
      <rect
        x="4.5"
        y="4.5"
        width="15"
        height="15"
        rx="4"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <rect x="9" y="9" width="6" height="6" rx="1.5" fill="currentColor" />
    </template>
    <template v-else-if="name === 'hexagon'">
      <polygon
        points="12,3.5 19.5,7.8 19.5,16.2 12,20.5 4.5,16.2 4.5,7.8"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
    </template>
    <template v-else-if="name === 'prism'">
      <polygon
        points="12,4 20,18.5 4,18.5"
        fill="currentColor"
        fill-opacity="0.2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path d="M12 4v14.5" stroke="currentColor" stroke-width="1.6" />
    </template>
    <template v-else-if="name === 'orbit'">
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <ellipse
        cx="12"
        cy="12"
        rx="8.5"
        ry="4"
        transform="rotate(-28 12 12)"
        stroke="currentColor"
        stroke-width="1.7"
      />
      <ellipse
        cx="12"
        cy="12"
        rx="8.5"
        ry="4"
        transform="rotate(28 12 12)"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-opacity="0.6"
      />
    </template>
    <template v-else-if="name === 'bolt'">
      <path
        d="M13 3.5 5.5 13h5.5l-1 7.5 8.5-10.5H13V3.5Z"
        fill="currentColor"
        fill-opacity="0.22"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'lock'">
      <rect
        x="5"
        y="10.5"
        width="14"
        height="9.5"
        rx="2.6"
        fill="currentColor"
        fill-opacity="0.18"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
      />
      <circle cx="12" cy="15.2" r="1.2" fill="currentColor" />
    </template>
    <template v-else-if="name === 'code'">
      <path
        d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'undo'">
      <path
        d="M9 14 4 9l5-5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'redo'">
      <path
        d="m15 14 5-5-5-5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'check-circle'">
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="currentColor"
        fill-opacity="0.14"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path
        d="m8.5 12.2 2.4 2.4 4.8-5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'alert-circle'">
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="currentColor"
        fill-opacity="0.12"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path d="M12 7.5v5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
      <circle cx="12" cy="16" r="1" fill="currentColor" />
    </template>
    <template v-else-if="name === 'archive'">
      <path
        d="M4 7h16v13H4zM3 4h18v3H3z"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path d="M9 11h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </template>
    <template v-else-if="name === 'archive-restore'">
      <path
        d="M3 4h18v4H3zM5 8v12h14V8M9 13h6"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M12 17v-4m0 0-2 2m2-2 2 2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'trash-2'">
      <path
        d="M3 6h18M8 6V4h8v2m-11 0 1 14h12l1-14M10 11v5m4-5v5"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'info'">
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="currentColor"
        fill-opacity="0.12"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path d="M12 11v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      <circle cx="12" cy="8" r="1" fill="currentColor" />
    </template>
    <template v-else-if="name === 'minus'">
      <path d="M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    </template>
    <template v-else-if="name === 'maximize'">
      <path
        d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'map'">
      <path
        d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20V6.5Z"
        fill="currentColor"
        fill-opacity="0.14"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path d="M9 4v13.5M15 6.5V20" stroke="currentColor" stroke-width="1.8" />
    </template>
    <template v-else-if="name === 'save'">
      <path
        d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4Z"
        fill="currentColor"
        fill-opacity="0.14"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <path d="M8 4v5h7V4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
      <rect x="8" y="13" width="8" height="7" rx="1" stroke="currentColor" stroke-width="1.8" />
    </template>
    <template v-else-if="name === 'loader'">
      <path d="M12 3a9 9 0 1 0 9 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    </template>
    <template v-else-if="name === 'settings'">
      <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8" />
      <path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'eye'">
      <path
        d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      />
      <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8" />
    </template>
    <template v-else-if="name === 'eye-off'">
      <path
        d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.6 3.6M6.6 6.6C3.6 8.5 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path d="m3 3 18 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </template>
    <template v-else-if="name === 'bot'">
      <path
        d="M12 8V4H8"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <rect
        width="16"
        height="12"
        x="4"
        y="8"
        rx="2"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linejoin="round"
      />
      <path
        d="M2 14h2M20 14h2M15 13v2M9 13v2"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'compass'">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.75" />
      <polygon
        points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linejoin="round"
      />
    </template>
    <template v-else-if="name === 'message-square'">
      <path
        d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </template>
  </svg>
</template>

<style scoped>
.af-icon {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
}
</style>
