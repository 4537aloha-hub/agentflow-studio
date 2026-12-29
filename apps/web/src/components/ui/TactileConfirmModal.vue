<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import GeometricBadge from './GeometricBadge.vue';
import { executeConfirm, useConfirm } from '@/composables/useConfirm';

const { state, resolveConfirm } = useConfirm();

const badgeTone = computed<'blue' | 'amber' | 'rose'>(() => {
  if (state.type === 'danger') return 'rose';
  if (state.type === 'warning') return 'amber';
  return 'blue';
});

const badgeIcon = computed<'alert' | 'shield'>(() =>
  state.type === 'danger' || state.type === 'warning' ? 'alert' : 'shield',
);

function handleKeydown(event: KeyboardEvent) {
  if (!state.open) return;
  if (event.key === 'Escape' && !state.confirming) {
    event.preventDefault();
    resolveConfirm(false);
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="confirm-backdrop">
      <div
        v-if="state.open"
        class="tactile-confirm-backdrop"
        role="alertdialog"
        aria-modal="true"
        :aria-labelledby="state.open ? 'tactile-confirm-title' : undefined"
        :aria-describedby="state.open ? 'tactile-confirm-message' : undefined"
        @click.self="!state.confirming && resolveConfirm(false)"
      >
        <div class="tactile-confirm-wrap torn-panel-wrap">
          <div class="tactile-confirm-card torn-panel">
            <div class="tactile-confirm-head">
              <GeometricBadge :icon="badgeIcon" :tone="badgeTone" size="md" />
              <h2 id="tactile-confirm-title" class="tactile-confirm-title">
                {{ state.title }}
              </h2>
            </div>

            <p id="tactile-confirm-message" class="tactile-confirm-message">
              {{ state.message }}
            </p>

            <div class="tactile-confirm-actions">
              <button
                type="button"
                class="tactile-confirm-cancel"
                :disabled="state.confirming"
                @click="resolveConfirm(false)"
              >
                {{ state.cancelText }}
              </button>
              <button
                type="button"
                class="tactile-confirm-ok"
                :disabled="state.confirming"
                :class="{
                  'tactile-confirm-ok--danger': state.type === 'danger',
                }"
                @click="executeConfirm"
              >
                <span v-if="state.confirming" class="tactile-confirm-spinner" aria-hidden="true" />
                {{ state.confirming ? '处理中…' : state.confirmText }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.tactile-confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(24, 24, 27, 0.25);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}

.tactile-confirm-wrap {
  width: 100%;
  max-width: 396px;
}

.tactile-confirm-card {
  width: 100%;
  padding: 26px 28px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  display: grid;
  gap: 14px;
}

.tactile-confirm-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.tactile-confirm-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
  letter-spacing: -0.015em;
}

.tactile-confirm-message {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--paper-ink-muted, #6c665d);
}

.tactile-confirm-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 6px;
}

.tactile-confirm-cancel {
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: var(--paper-sheet-warm, #f4efe4);
    color: var(--paper-ink, #23211e);
  }
}

.tactile-confirm-ok {
  height: 36px;
  padding: 0 18px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    transform 120ms var(--af-ease-spring),
    background-color 140ms ease;

  &:hover {
    background: #35322d;
  }

  &:active {
    transform: translateY(1px);
  }

  &--danger {
    background: #9e3a33;
    color: #faf8f3;

    &:hover {
      background: #872f29;
    }
  }

  &:disabled {
    opacity: 0.72;
    cursor: wait;
  }
}

.tactile-confirm-cancel:disabled {
  opacity: 0.55;
  cursor: wait;
}

.tactile-confirm-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: tactile-confirm-spin 700ms linear infinite;
}

@keyframes tactile-confirm-spin {
  to {
    transform: rotate(360deg);
  }
}

.confirm-backdrop-enter-active,
.confirm-backdrop-leave-active {
  transition: opacity 180ms ease;

  .tactile-confirm-card {
    transition:
      opacity 180ms ease,
      transform 240ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }
}

.confirm-backdrop-enter-from,
.confirm-backdrop-leave-to {
  opacity: 0;

  .tactile-confirm-card {
    opacity: 0;
    transform: scale(0.92) translateY(8px);
  }
}
</style>
