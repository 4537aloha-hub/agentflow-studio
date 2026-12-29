<script setup lang="ts">
withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'violet' | 'success' | 'warning' | 'danger' | 'ghost';
    size?: 'sm' | 'md' | 'lg';
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    loading?: boolean;
    active?: boolean;
  }>(),
  {
    variant: 'secondary',
    size: 'md',
    type: 'button',
    disabled: false,
    loading: false,
    active: false,
  },
);
</script>

<template>
  <button
    class="tactile-btn"
    :class="[`tactile-btn--${variant}`, `tactile-btn--${size}`, { 'tactile-btn--active': active }]"
    :type="type"
    :disabled="disabled || loading"
  >
    <span class="tactile-btn__paper torn-btn" aria-hidden="true" />
    <span class="tactile-btn__content">
      <span v-if="loading" class="tactile-btn__spinner" aria-hidden="true" />
      <slot />
    </span>
  </button>
</template>

<style scoped>
/* 外层 <button> 负责 filter: drop-shadow(...) 与悬停抬起偏转；内层 __paper 负责背景、皱纸纹理与 clip-path 手撕边 */
.tactile-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  font-family: inherit;
  font-weight: var(--af-font-weight-semibold);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  filter: var(--paper-drop-sm);
  transition:
    transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 160ms ease,
    opacity 140ms ease;
}

.tactile-btn__paper {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  transition: background-color 140ms ease;
}

.tactile-btn__content {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}

.tactile-btn:hover:not(:disabled) {
  transform: translateY(-1.5px) rotate(-0.4deg);
  filter: var(--paper-drop-md);
}

.tactile-btn:active:not(:disabled) {
  transform: translateY(1px) rotate(0deg);
  filter: drop-shadow(0 1px 1px rgba(35, 33, 30, 0.1));
}

.tactile-btn:disabled {
  opacity: 0.44;
  cursor: not-allowed;
  filter: drop-shadow(0 1px 1px rgba(35, 33, 30, 0.05));
}

.tactile-btn--sm {
  min-height: 32px;
  padding: 0 13px;
  font-size: 12px;
}

.tactile-btn--md {
  min-height: 38px;
  padding: 0 17px;
  font-size: 13px;
}

.tactile-btn--lg {
  min-height: 44px;
  padding: 0 22px;
  font-size: 14px;
}

.tactile-btn--primary {
  color: #faf8f3;
}
.tactile-btn--primary .tactile-btn__paper {
  background: var(--paper-ink, #23211e);
}
.tactile-btn--primary:hover:not(:disabled) .tactile-btn__paper {
  background: #35322d;
}

.tactile-btn--violet {
  color: #faf8f3;
}
.tactile-btn--violet .tactile-btn__paper {
  background: var(--af-color-violet, #46568c);
}
.tactile-btn--violet:hover:not(:disabled) .tactile-btn__paper {
  background: var(--af-color-violet-hover, #394776);
}

.tactile-btn--success {
  color: #faf8f3;
}
.tactile-btn--success .tactile-btn__paper {
  background: var(--af-color-success, #3d7a68);
}
.tactile-btn--success:hover:not(:disabled) .tactile-btn__paper {
  background: var(--af-color-success-hover, #316455);
}

.tactile-btn--warning {
  color: #faf8f3;
}
.tactile-btn--warning .tactile-btn__paper {
  background: var(--af-color-warning, #b5842a);
}
.tactile-btn--warning:hover:not(:disabled) .tactile-btn__paper {
  background: var(--af-color-warning-hover, #966c21);
}

.tactile-btn--danger {
  color: var(--af-color-danger, #b85d43);
}
.tactile-btn--danger .tactile-btn__paper {
  background: var(--af-color-danger-soft, #f7eae6);
}
.tactile-btn--danger:hover:not(:disabled) .tactile-btn__paper {
  background: #f2dcd5;
}

.tactile-btn--secondary {
  color: var(--paper-ink, #23211e);
}
.tactile-btn--secondary .tactile-btn__paper {
  background: var(--paper-sheet-bg, #faf8f3);
}
.tactile-btn--secondary:hover:not(:disabled) .tactile-btn__paper {
  background: #ffffff;
}

.tactile-btn--ghost {
  color: var(--paper-ink-muted, #6c665d);
  filter: none;
}
.tactile-btn--ghost .tactile-btn__paper {
  background: transparent;
}
.tactile-btn--ghost:hover:not(:disabled) {
  color: var(--paper-ink, #23211e);
  filter: var(--paper-drop-sm);
}
.tactile-btn--ghost:hover:not(:disabled) .tactile-btn__paper {
  background: var(--paper-sheet-muted, #f1eee7);
}

.tactile-btn--active {
  color: #faf8f3;
}
.tactile-btn--active .tactile-btn__paper {
  background: var(--paper-ink, #23211e);
}

.tactile-btn__spinner {
  width: 13px;
  height: 13px;
  border: 2px solid currentColor;
  border-top-color: transparent;
  border-radius: 999px;
  animation: af-spin 700ms linear infinite;
}

@keyframes af-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
