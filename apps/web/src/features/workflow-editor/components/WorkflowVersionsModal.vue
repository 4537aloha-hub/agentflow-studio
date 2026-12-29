<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import WorkflowVersionsPanel from '@/features/workflows/components/WorkflowVersionsPanel.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import { useConfirm } from '@/composables/useConfirm';

const props = defineProps<{
  open: boolean;
  workspaceId: string;
  workflowId: string;
  draftRevision: number;
  isDirty: boolean;
  canEdit: boolean;
}>();

const emit = defineEmits<{
  close: [];
  restored: [];
}>();

const router = useRouter();
const { state: confirmState } = useConfirm();

function openFullVersionsPage(versionNumber?: number) {
  emit('close');
  void router.push({
    name: 'workflow-versions',
    params: { workflowId: props.workflowId },
    ...(versionNumber !== undefined ? { query: { version: `v${versionNumber}` } } : {}),
  });
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open && !confirmState.open) {
    event.preventDefault();
    emit('close');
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
    <Transition name="versions-modal-fade">
      <div
        v-if="open"
        class="versions-modal-backdrop"
        @click.self="emit('close')"
        @wheel.stop.prevent
      >
        <div class="versions-modal-wrap torn-panel-wrap">
          <section
            class="versions-modal-panel torn-panel"
            role="dialog"
            aria-modal="true"
            aria-label="版本历史"
            @wheel.stop
          >
            <header class="versions-modal__head">
              <div class="versions-modal__title">
                <span class="versions-modal__badge" aria-hidden="true">
                  <AppIcon name="history" :size="17" />
                </span>
                <div class="versions-modal__title-text">
                  <h3>版本历史</h3>
                  <span class="versions-modal__rev">r{{ draftRevision }}</span>
                </div>
              </div>
              <button
                class="versions-modal__close"
                type="button"
                aria-label="关闭弹窗"
                @click="emit('close')"
              >
                <AppIcon name="x" :size="16" />
              </button>
            </header>

            <div class="versions-modal__body">
              <WorkflowVersionsPanel
                :workspace-id="workspaceId"
                :workflow-id="workflowId"
                :draft-revision="draftRevision"
                :can-write="canEdit"
                compact
                @inspect="openFullVersionsPage"
                @rolled-back="emit('restored')"
              />
            </div>

            <footer class="versions-modal__foot">
              <span class="torn-btn-wrap versions-modal__full-wrap">
                <button
                  type="button"
                  class="versions-modal__full-btn torn-btn"
                  @click="openFullVersionsPage()"
                >
                  <span>完整版本与发布管理</span>
                  <span aria-hidden="true">→</span>
                </button>
              </span>
            </footer>
          </section>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.versions-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(24, 24, 27, 0.12);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
}

.versions-modal-wrap {
  width: 100%;
  max-width: 432px;
}

.versions-modal-panel {
  width: 100%;
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  padding: 22px 24px;
  gap: 16px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
}

.versions-modal-fade-enter-active {
  transition: opacity 150ms ease-out;
}

.versions-modal-fade-leave-active {
  transition: opacity 150ms ease-in;
}

.versions-modal-fade-enter-from,
.versions-modal-fade-leave-to {
  opacity: 0;
}

.versions-modal-fade-enter-active .versions-modal-panel {
  transition:
    opacity 180ms ease-out,
    transform 180ms ease-out;
}

.versions-modal-fade-leave-active .versions-modal-panel {
  transition:
    opacity 140ms ease-in,
    transform 140ms ease-in;
}

.versions-modal-fade-enter-from .versions-modal-panel,
.versions-modal-fade-leave-to .versions-modal-panel {
  opacity: 0;
  transform: scale(0.97) translateY(4px);
}

.versions-modal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.versions-modal__title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.versions-modal__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #e9e4d9;
  color: #3e4c59;
  flex-shrink: 0;
}

.versions-modal__title-text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.versions-modal__title-text h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
  letter-spacing: -0.01em;
}

.versions-modal__rev {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.versions-modal__close {
  width: 32px;
  height: 32px;
  margin-right: -6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-subtle, #8d867b);
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.versions-modal__close:hover {
  background: rgba(35, 33, 30, 0.07);
  color: var(--paper-ink, #23211e);
}

.versions-modal__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.versions-modal__body::-webkit-scrollbar {
  width: 4px;
}

.versions-modal__body::-webkit-scrollbar-track {
  background: transparent;
}

.versions-modal__body::-webkit-scrollbar-thumb {
  background: rgba(212, 212, 216, 0.8);
  border-radius: 9999px;
}

.versions-modal__foot {
  display: flex;
  justify-content: flex-end;
  padding-top: 12px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
  flex-shrink: 0;
}

.versions-modal__full-wrap {
  width: 100%;
}

.versions-modal__full-btn {
  width: 100%;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 14px;
  background-color: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.versions-modal__full-btn:hover {
  background-color: var(--paper-sheet-warm, #f4efe4);
}
</style>
