<script setup lang="ts">
import { onUnmounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import AppIcon from '@/components/ui/AppIcon.vue';
import type { LandingTemplateItem } from './TemplateIndexList.vue';

const props = defineProps<{
  template: LandingTemplateItem | null;
}>();

const emit = defineEmits<{
  close: [];
}>();

const router = useRouter();

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.template) {
    emit('close');
  }
}

watch(
  () => props.template,
  (val) => {
    if (val) {
      window.addEventListener('keydown', handleKeydown);
    } else {
      window.removeEventListener('keydown', handleKeydown);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown);
});

function openInStudio() {
  if (!props.template) return;
  const id = props.template.id;
  emit('close');
  void router.push({ path: '/login', query: { redirect: '/', template: id } });
}
</script>

<template>
  <Teleport to="body">
    <Transition name="tpl-modal">
      <div
        v-if="template"
        class="tpl-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-label="`${template.name} 结构预览`"
        @click.self="emit('close')"
      >
        <div class="tpl-panel-wrap torn-panel-wrap">
          <section class="tpl-panel torn-panel">
            <header class="tpl-head">
              <h3>{{ template.name }}</h3>
              <button type="button" class="tpl-close" aria-label="关闭预览" @click="emit('close')">
                <AppIcon name="x" :size="16" />
              </button>
            </header>

            <p class="tpl-detail">{{ template.detail }}</p>

            <div class="tpl-flow" aria-label="节点结构">
              <template v-for="(node, idx) in template.nodes" :key="node">
                <span class="tpl-node">{{ node }}</span>
                <AppIcon
                  v-if="idx < template.nodes.length - 1"
                  name="arrow-right"
                  :size="13"
                  class="tpl-arrow"
                />
              </template>
            </div>

            <footer class="tpl-actions">
              <button type="button" class="tpl-btn tpl-btn--ghost torn-btn" @click="emit('close')">
                取消
              </button>
              <span class="torn-btn-wrap">
                <button
                  type="button"
                  class="tpl-btn tpl-btn--primary torn-btn"
                  @click="openInStudio"
                >
                  <span>使用模板</span>
                  <AppIcon name="arrow-right" :size="14" />
                </button>
              </span>
            </footer>
          </section>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.tpl-backdrop {
  position: fixed;
  inset: 0;
  z-index: 95;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(24, 24, 27, 0.22);
  backdrop-filter: blur(4px);
}

.tpl-panel-wrap {
  width: min(492px, 100%);
}

.tpl-panel {
  width: 100%;
  padding: 26px 28px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.tpl-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.tpl-head h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #18181b;
}

.tpl-close {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.tpl-close:hover {
  background: #f4f4f5;
  color: #18181b;
}

.tpl-detail {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: #52525b;
}

.tpl-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 16px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  border: 0;
}

.tpl-node {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 11px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-bg, #faf8f3);
  border: 0;
  color: var(--paper-ink, #23211e);
  font-size: 12.5px;
  font-weight: 600;
}

.tpl-arrow {
  color: var(--paper-ink-subtle, #8d867b);
  flex-shrink: 0;
}

.tpl-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.tpl-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.tpl-btn--ghost {
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-secondary, #4a4640);
}

.tpl-btn--ghost:hover {
  background: #e5dfd2;
  color: var(--paper-ink, #23211e);
}

.tpl-btn--primary {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
}

.tpl-btn--primary:hover {
  background: #35322d;
}

.tpl-modal-enter-active,
.tpl-modal-leave-active {
  transition: opacity 160ms ease;
}

.tpl-modal-enter-active .tpl-panel,
.tpl-modal-leave-active .tpl-panel {
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 160ms ease;
}

.tpl-modal-enter-from,
.tpl-modal-leave-to {
  opacity: 0;
}

.tpl-modal-enter-from .tpl-panel,
.tpl-modal-leave-to .tpl-panel {
  opacity: 0;
  transform: scale(0.96);
}

@media (prefers-reduced-motion: reduce) {
  .tpl-modal-enter-active,
  .tpl-modal-leave-active,
  .tpl-modal-enter-active .tpl-panel,
  .tpl-modal-leave-active .tpl-panel {
    transition: none;
  }
}
</style>
