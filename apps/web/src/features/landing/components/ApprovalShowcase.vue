<script setup lang="ts">
import { ref } from 'vue';
import AppIcon from '@/components/ui/AppIcon.vue';

const mode = ref<'auto' | 'approval'>('approval');
const decision = ref<'pending' | 'approved' | 'rejected'>('pending');

function setMode(next: 'auto' | 'approval') {
  mode.value = next;
  decision.value = 'pending';
}
</script>

<template>
  <div class="capability-row">
    <div class="capability-copy">
      <h2>受控审批边界</h2>
      <p>为高风险外部请求设置人工放行闸口，模型生成的参数需确认后才真正执行。</p>
    </div>

    <div class="approval-stage">
      <div class="approval-switch" role="tablist" aria-label="工具执行策略">
        <button
          type="button"
          role="tab"
          class="approval-switch__btn"
          :class="{ 'is-active': mode === 'auto' }"
          :aria-selected="mode === 'auto'"
          @click="setMode('auto')"
        >
          自动放行
        </button>
        <button
          type="button"
          role="tab"
          class="approval-switch__btn"
          :class="{ 'is-active': mode === 'approval' }"
          :aria-selected="mode === 'approval'"
          @click="setMode('approval')"
        >
          需要审批
        </button>
      </div>

      <Transition name="approval-reveal">
        <div v-if="mode === 'approval'" class="approval-bar-wrap torn-card-wrap">
          <div class="approval-bar torn-node-surface" role="region" aria-label="审批确认条">
            <div class="approval-bar__info">
              <AppIcon name="shield" :size="15" class="approval-bar__icon" />
              <span class="approval-bar__title">HTTP GET</span>
              <code class="approval-bar__url mono">https://api.internal/orders?limit=20</code>
            </div>

            <div class="approval-bar__actions">
              <template v-if="decision === 'pending'">
                <button
                  type="button"
                  class="approval-btn approval-btn--ghost torn-btn"
                  @click="decision = 'rejected'"
                >
                  拦截
                </button>
                <button
                  type="button"
                  class="approval-btn approval-btn--primary torn-btn"
                  @click="decision = 'approved'"
                >
                  批准执行
                </button>
              </template>
              <button
                v-else
                type="button"
                class="approval-result torn-btn"
                @click="decision = 'pending'"
              >
                <span>{{ decision === 'approved' ? '已批准并执行' : '已拦截本次调用' }}</span>
                <AppIcon name="refresh" :size="12" />
              </button>
            </div>
          </div>
        </div>
      </Transition>

      <p v-if="mode === 'auto'" class="approval-auto-note">
        当前策略下，命中白名单的受控工具将直接执行并写入审计记录。
      </p>
    </div>
  </div>
</template>

<style scoped>
.capability-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
  gap: 56px;
  align-items: center;
}

.capability-copy h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #18181b;
}

.capability-copy p {
  margin: 12px 0 0;
  font-size: 14.5px;
  line-height: 1.65;
  color: #52525b;
}

.approval-stage {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 16px;
  min-height: 112px;
}

.approval-switch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
  border: 0;
  filter: var(--paper-drop-sm);
}

.approval-switch__btn {
  appearance: none;
  height: 32px;
  padding: 0 16px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.approval-switch__btn.is-active {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
}

.approval-bar-wrap {
  width: 100%;
}

.approval-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px 16px;
  background-color: var(--paper-sheet-bg, #faf8f3);
}

.approval-bar__info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.approval-bar__icon {
  color: var(--paper-ink, #23211e);
  flex-shrink: 0;
}

.approval-bar__title {
  font-size: 13px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
  flex-shrink: 0;
}

.approval-bar__url {
  font-size: 12px;
  color: var(--paper-ink-muted, #6c665d);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.approval-bar__actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.approval-btn {
  appearance: none;
  height: 30px;
  padding: 0 12px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease;
}

.approval-btn--ghost {
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-secondary, #4a4640);
}

.approval-btn--ghost:hover {
  background: #e5dfd2;
  color: var(--paper-ink, #23211e);
}

.approval-btn--primary {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
}

.approval-btn--primary:hover {
  background: #35322d;
}

.approval-result {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  background: #e4ece9;
  color: #2f5d50;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.approval-auto-note {
  margin: 0;
  font-size: 13px;
  color: #71717a;
}

.approval-reveal-enter-active,
.approval-reveal-leave-active {
  transition:
    opacity 180ms ease,
    transform 180ms ease;
}

.approval-reveal-enter-from,
.approval-reveal-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (max-width: 820px) {
  .capability-row {
    grid-template-columns: 1fr;
    gap: 24px;
  }

  .approval-bar {
    flex-direction: column;
    align-items: flex-start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .approval-reveal-enter-active,
  .approval-reveal-leave-active {
    transition: none;
  }
}
</style>
