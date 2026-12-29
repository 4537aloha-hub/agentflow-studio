<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { validateWorkflowDefinition } from '@agentflow/workflow-schema';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import type { DraftSaveStatus } from '../persistence/draft-save-queue';
import AppIcon from '@/components/ui/AppIcon.vue';

const AUTO_SAVE_PRESETS = [
  { value: 5, label: '5s' },
  { value: 10, label: '10s' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
  { value: 0, label: '关闭' },
] as const;

const props = defineProps<{
  open: boolean;
  workflowId: string;
  workflowDescription: string | null;
  isDirty: boolean;
  canEdit: boolean;
  saveStatus: DraftSaveStatus;
  recoveryPending: boolean;
  autoSaveIntervalSec: number;
  nextAutoSaveAt?: number | null;
}>();

const emit = defineEmits<{
  close: [];
  updateAutoSaveInterval: [seconds: number];
  saveDescription: [description: string];
  importDefinition: [definition: WorkflowDefinition];
}>();

const descDraft = ref('');
const customSecondsInput = ref(
  props.autoSaveIntervalSec > 0 ? String(props.autoSaveIntervalSec) : '',
);
const importError = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const nowTick = ref(Date.now());
let countdownTimer: ReturnType<typeof setInterval> | null = null;

const hasDescChanged = computed(
  () => descDraft.value.trim() !== (props.workflowDescription ?? '').trim(),
);

const remainingAutoSaveSec = computed(() => {
  if (
    props.autoSaveIntervalSec <= 0 ||
    !props.nextAutoSaveAt ||
    (!props.isDirty && props.saveStatus !== 'waiting')
  ) {
    return null;
  }
  return Math.max(0, Math.ceil((props.nextAutoSaveAt - nowTick.value) / 1000));
});

watch(
  () => [props.open, props.workflowDescription] as const,
  ([isOpen, desc]) => {
    if (isOpen) {
      descDraft.value = desc ?? '';
      importError.value = '';
      customSecondsInput.value =
        props.autoSaveIntervalSec > 0 ? String(props.autoSaveIntervalSec) : '';
      nowTick.value = Date.now();
      if (countdownTimer) clearInterval(countdownTimer);
      countdownTimer = setInterval(() => {
        nowTick.value = Date.now();
      }, 500);
    } else if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  },
  { immediate: true },
);

watch(
  () => props.autoSaveIntervalSec,
  (val) => {
    customSecondsInput.value = val > 0 ? String(val) : '';
  },
);

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open) {
    event.preventDefault();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
});

function selectPresetInterval(seconds: number) {
  emit('updateAutoSaveInterval', seconds);
}

function commitCustomInterval() {
  const raw = customSecondsInput.value.trim();
  const fallback = props.autoSaveIntervalSec > 0 ? String(props.autoSaveIntervalSec) : '';
  if (!raw) {
    customSecondsInput.value = fallback;
    return;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 5 || parsed > 300) {
    customSecondsInput.value = fallback;
    return;
  }
  const normalized = Math.round(parsed);
  customSecondsInput.value = String(normalized);
  if (normalized !== props.autoSaveIntervalSec) {
    emit('updateAutoSaveInterval', normalized);
  }
}

function submitDescription() {
  if (!props.canEdit || !hasDescChanged.value) return;
  emit('saveDescription', descDraft.value.trim());
}

function triggerImport() {
  importError.value = '';
  if (fileInput.value) {
    fileInput.value.value = '';
    fileInput.value.click();
  }
}

async function handleImportFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  importError.value = '';
  try {
    const raw = await file.text();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 文件格式不正确。');
    }
    const candidate = {
      ...(parsed as Record<string, unknown>),
      workflowId: props.workflowId,
    };
    if (!validateWorkflowDefinition(candidate, props.workflowId)) {
      throw new Error('导入的配置文件结构不完整，无法识别。');
    }
    emit('importDefinition', candidate as unknown as WorkflowDefinition);
    emit('close');
  } catch (cause) {
    importError.value = cause instanceof Error ? cause.message : '导入配置失败。';
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="settings-modal-fade">
      <div
        v-if="open"
        class="settings-modal-backdrop"
        @click.self="emit('close')"
        @wheel.stop.prevent
      >
        <div class="settings-modal-wrap torn-panel-wrap">
          <section
            class="settings-modal-panel torn-panel"
            role="dialog"
            aria-modal="true"
            aria-label="工作流设置"
            @wheel.stop
          >
            <header class="settings-modal__head">
              <div class="settings-modal__title">
                <span class="settings-modal__badge" aria-hidden="true">
                  <AppIcon name="settings" :size="17" />
                </span>
                <h3>工作流设置</h3>
              </div>
              <button
                class="settings-modal__close"
                type="button"
                aria-label="关闭弹窗"
                @click="emit('close')"
              >
                <AppIcon name="x" :size="16" />
              </button>
            </header>

            <div class="settings-modal__body">
              <!-- 区块 1：自动保存 -->
              <section class="settings-section">
                <div class="settings-section__head">
                  <span class="settings-section__label">自动保存</span>
                  <span class="settings-section__value">
                    {{ autoSaveIntervalSec === 0 ? '已关闭' : `每 ${autoSaveIntervalSec} 秒` }}
                  </span>
                </div>

                <div class="settings-segment" role="group" aria-label="自动保存频率预设">
                  <button
                    v-for="preset in AUTO_SAVE_PRESETS"
                    :key="preset.value"
                    type="button"
                    class="settings-segment__btn"
                    :class="{ 'is-active': autoSaveIntervalSec === preset.value }"
                    @click="selectPresetInterval(preset.value)"
                  >
                    {{ preset.label }}
                  </button>
                </div>

                <div class="settings-custom-row">
                  <div class="settings-custom-left">
                    <label for="workflow-autosave-custom" class="settings-custom-label"
                      >自定义</label
                    >
                    <input
                      id="workflow-autosave-custom"
                      v-model="customSecondsInput"
                      type="number"
                      min="5"
                      max="300"
                      placeholder="5-300"
                      class="settings-custom-input"
                      @blur="commitCustomInterval"
                      @keydown.enter.prevent="commitCustomInterval"
                    />
                    <span class="settings-custom-unit">秒</span>
                  </div>
                </div>

                <p v-if="autoSaveIntervalSec === 0" class="settings-hint">
                  仅通过点击顶栏保存状态或 Ctrl+S 保存
                </p>
                <p v-else-if="remainingAutoSaveSec !== null" class="settings-hint">
                  {{
                    remainingAutoSaveSec <= 1
                      ? '即将自动保存'
                      : `约 ${remainingAutoSaveSec} 秒后自动保存`
                  }}
                </p>
              </section>

              <div class="settings-divider" />

              <!-- 区块 2：工作流描述 -->
              <section class="settings-section">
                <div class="settings-section__head">
                  <label for="workflow-settings-desc" class="settings-section__label">
                    工作流描述
                  </label>
                  <button
                    v-if="hasDescChanged && canEdit"
                    type="button"
                    class="settings-desc-save-btn"
                    @click="submitDescription"
                  >
                    保存
                  </button>
                  <span v-else class="settings-desc-saved">已保存</span>
                </div>
                <textarea
                  id="workflow-settings-desc"
                  v-model="descDraft"
                  class="settings-textarea"
                  rows="3"
                  maxlength="500"
                  placeholder="补充工作流用途与说明..."
                  :disabled="!canEdit"
                />
              </section>

              <div class="settings-divider" />

              <!-- 区块 3：导入配置 -->
              <section class="settings-section">
                <div class="settings-import-bar">
                  <div class="settings-import-left">
                    <AppIcon name="upload" :size="15" />
                    <span>从本地 JSON 导入</span>
                  </div>
                  <button
                    type="button"
                    class="settings-import-btn"
                    :disabled="!canEdit"
                    @click="triggerImport"
                  >
                    选择文件
                  </button>
                </div>
                <p v-if="importError" class="settings-error">{{ importError }}</p>
                <input
                  ref="fileInput"
                  type="file"
                  accept=".json,application/json"
                  class="settings-hidden-input"
                  @change="handleImportFile"
                />
              </section>
            </div>
          </section>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.settings-modal-backdrop {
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

.settings-modal-wrap {
  width: 100%;
  max-width: 452px;
}

.settings-modal-panel {
  width: 100%;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  padding: 22px 24px;
  gap: 16px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
}

.settings-modal-fade-enter-active {
  transition: opacity 150ms ease-out;
}

.settings-modal-fade-leave-active {
  transition: opacity 150ms ease-in;
}

.settings-modal-fade-enter-from,
.settings-modal-fade-leave-to {
  opacity: 0;
}

.settings-modal-fade-enter-active .settings-modal-panel {
  transition:
    opacity 180ms ease-out,
    transform 180ms ease-out;
}

.settings-modal-fade-leave-active .settings-modal-panel {
  transition:
    opacity 140ms ease-in,
    transform 140ms ease-in;
}

.settings-modal-fade-enter-from .settings-modal-panel,
.settings-modal-fade-leave-to .settings-modal-panel {
  opacity: 0;
  transform: scale(0.97) translateY(4px);
}

.settings-modal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.settings-modal__title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.settings-modal__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-secondary, #4a4640);
  flex-shrink: 0;
}

.settings-modal__title h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
  letter-spacing: -0.01em;
}

.settings-modal__close {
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

.settings-modal__close:hover {
  background: rgba(35, 33, 30, 0.07);
  color: var(--paper-ink, #23211e);
}

.settings-modal__body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
  padding-right: 2px;
}

.settings-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.settings-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.settings-section__label {
  font-size: 13px;
  font-weight: 600;
  color: #18181b;
}

.settings-section__value {
  font-size: 12px;
  font-weight: 500;
  color: #71717a;
  font-variant-numeric: tabular-nums;
}

.settings-segment {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
  padding: 5px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
}

.settings-segment__btn {
  height: 30px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.settings-segment__btn:hover:not(.is-active) {
  color: var(--paper-ink, #23211e);
  background: rgba(35, 33, 30, 0.05);
}

.settings-segment__btn.is-active {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-weight: 600;
  box-shadow: none;
}

.settings-custom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.settings-custom-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.settings-custom-label {
  font-size: 12px;
  color: var(--paper-ink-muted, #6c665d);
}

.settings-custom-input {
  width: 68px;
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  outline: none;
  transition:
    border-color 140ms ease,
    background-color 140ms ease;
}

.settings-custom-input:focus {
  border-bottom-style: solid;
  border-bottom-color: rgba(35, 33, 30, 0.42);
  background: var(--paper-sheet-bright, #fcfaf6);
  box-shadow: none;
}

.settings-custom-unit {
  font-size: 12px;
  color: var(--paper-ink-subtle, #8d867b);
}

.settings-save-now-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #e5ebe8;
  color: #2f5d50;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease;
}

.settings-save-now-btn:hover:not(:disabled) {
  background: #d7e4de;
}

.settings-save-now-btn:disabled {
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-subtle, #8d867b);
  cursor: not-allowed;
}

.settings-hint {
  margin: 0;
  font-size: 11px;
  color: var(--paper-ink-subtle, #8d867b);
  font-variant-numeric: tabular-nums;
}

.settings-divider {
  height: 0;
  border-top: 1px dashed rgba(35, 33, 30, 0.12);
}

.settings-desc-saved {
  font-size: 11px;
  font-weight: 500;
  color: var(--paper-ink-subtle, #8d867b);
}

.settings-desc-save-btn {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.settings-desc-save-btn:hover {
  background: #35322d;
}

.settings-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  resize: none;
  outline: none;
  transition:
    border-color 140ms ease,
    background-color 140ms ease;
}

.settings-textarea:focus {
  border-bottom-style: solid;
  border-bottom-color: rgba(35, 33, 30, 0.42);
  background: var(--paper-sheet-bright, #fcfaf6);
  box-shadow: none;
}

.settings-textarea:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.settings-import-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
}

.settings-import-left {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--paper-ink-secondary, #4a4640);
}

.settings-import-btn {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease;
}

.settings-import-btn:hover:not(:disabled) {
  background: var(--paper-sheet-bright, #fcfaf6);
}

.settings-import-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.settings-error {
  margin: 0;
  font-size: 12px;
  color: #e11d48;
}

.settings-hidden-input {
  display: none;
}
</style>
