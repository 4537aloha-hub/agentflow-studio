<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: number;
    mood?: 'idle' | 'active';
  }>(),
  {
    size: 56,
    mood: 'idle',
  },
);
</script>

<template>
  <div
    class="mascot-avatar"
    :class="`mascot-avatar--${mood}`"
    :style="{ width: `${size}px`, height: `${size}px` }"
    aria-hidden="true"
  >
    <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <!-- 天线发光脉冲 -->
      <circle class="mascot-pulse-ring" cx="32" cy="9" r="6" fill="#3B82F6" fill-opacity="0.22" />
      <line
        x1="32"
        y1="11"
        x2="32"
        y2="19"
        stroke="#18181B"
        stroke-width="2.6"
        stroke-linecap="round"
      />
      <circle
        class="mascot-beacon"
        cx="32"
        cy="9"
        r="3.4"
        fill="#3B82F6"
        stroke="#18181B"
        stroke-width="2"
      />

      <!-- 侧耳硬件旋钮 -->
      <rect
        x="7"
        y="29"
        width="6"
        height="12"
        rx="3"
        fill="#DDD6FE"
        stroke="#18181B"
        stroke-width="2.2"
      />
      <rect
        x="51"
        y="29"
        width="6"
        height="12"
        rx="3"
        fill="#BFDBFE"
        stroke="#18181B"
        stroke-width="2.2"
      />

      <!-- 主机身外壳 -->
      <rect
        x="13"
        y="18"
        width="38"
        height="34"
        rx="12"
        fill="#FFFFFF"
        stroke="#18181B"
        stroke-width="2.4"
      />
      <rect x="15" y="45" width="34" height="5" rx="2.5" fill="#F5F4F0" />

      <!-- 面部视窗 -->
      <rect x="19" y="24" width="26" height="17" rx="7" fill="#18181B" />

      <!-- 双眼（周期性眨眼） -->
      <g class="mascot-eyes">
        <rect x="24.5" y="29.5" width="4.6" height="6.2" rx="2.3" fill="#60A5FA" />
        <rect x="34.9" y="29.5" width="4.6" height="6.2" rx="2.3" fill="#A78BFA" />
        <circle cx="26" cy="31" r="1" fill="#FFFFFF" />
        <circle cx="36.4" cy="31" r="1" fill="#FFFFFF" />
      </g>

      <!-- 状态指示微点 -->
      <circle cx="24" cy="47.2" r="1.5" fill="#10B981" />
      <rect x="29" y="46" width="11" height="2.4" rx="1.2" fill="#D6D3D1" />
    </svg>
  </div>
</template>

<style scoped>
.mascot-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 18px;
  background: linear-gradient(145deg, #eff6ff 0%, #f5f3ff 100%);
  border: 1px solid #e7e5e4;
  border-bottom: 3px solid #d6d3d1;
  padding: 4px;
  box-shadow: var(--af-shadow-card);
  transition: transform 280ms var(--af-ease-spring);
}

.mascot-avatar:hover {
  transform: translateY(-2px) rotate(-2deg);
}

.mascot-avatar svg {
  width: 100%;
  height: 100%;
}

.mascot-eyes {
  transform-origin: 32px 32.5px;
  animation: mascot-blink 4.8s ease-in-out infinite;
}

.mascot-pulse-ring {
  transform-origin: 32px 9px;
  animation: mascot-pulse 2.2s ease-out infinite;
}

@keyframes mascot-blink {
  0%,
  44%,
  48%,
  92%,
  96%,
  100% {
    transform: scaleY(1);
  }
  46%,
  94% {
    transform: scaleY(0.12);
  }
}

@keyframes mascot-pulse {
  0% {
    transform: scale(0.75);
    opacity: 0.7;
  }
  70% {
    transform: scale(1.65);
    opacity: 0;
  }
  100% {
    transform: scale(1.65);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mascot-eyes,
  .mascot-pulse-ring {
    animation: none;
  }
}
</style>
