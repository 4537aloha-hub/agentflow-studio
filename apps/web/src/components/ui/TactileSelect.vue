<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';

export interface TactileSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: readonly TactileSelectOption[];
    placeholder?: string;
    disabled?: boolean;
    ariaLabel?: string | undefined;
    id?: string | undefined;
    size?: 'sm' | 'md';
    variant?: 'default' | 'surface';
    placement?: 'bottom' | 'top';
  }>(),
  {
    placeholder: '请选择',
    disabled: false,
    ariaLabel: undefined,
    id: undefined,
    size: 'md',
    variant: 'default',
    placement: 'bottom',
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  change: [value: string];
}>();

const open = ref(false);
const rootRef = ref<HTMLElement | null>(null);
const popoverRef = ref<HTMLElement | null>(null);
const popoverStyle = ref<Record<string, string>>({});

function updatePopoverPosition() {
  const el = rootRef.value;
  if (!el || typeof window === 'undefined') return;
  const rect = el.getBoundingClientRect();
  const minW = Math.max(rect.width, 132);
  const maxLeft = Math.max(8, window.innerWidth - minW - 8);
  const left = Math.min(Math.max(8, rect.left), maxLeft);
  if (props.placement === 'top') {
    popoverStyle.value = {
      position: 'fixed',
      left: `${left}px`,
      bottom: `${Math.max(8, window.innerHeight - rect.top + 6)}px`,
      width: `${minW}px`,
      zIndex: '2000',
    };
  } else {
    popoverStyle.value = {
      position: 'fixed',
      left: `${left}px`,
      top: `${rect.bottom + 6}px`,
      width: `${minW}px`,
      zIndex: '2000',
    };
  }
}

watch(open, (isOpen) => {
  if (isOpen) {
    updatePopoverPosition();
    void nextTick(updatePopoverPosition);
  }
});

const selectedOption = computed(
  () => props.options.find((opt) => opt.value === props.modelValue) ?? null,
);

function toggle() {
  if (props.disabled) return;
  open.value = !open.value;
}

function close() {
  open.value = false;
}

function choose(option: TactileSelectOption) {
  if (option.disabled || props.disabled) return;
  open.value = false;
  if (option.value !== props.modelValue) {
    emit('update:modelValue', option.value);
    emit('change', option.value);
  }
}

function handleOutsideClick(event: MouseEvent) {
  if (!open.value || !rootRef.value) return;
  const target = event.target;
  if (
    target instanceof Node &&
    !rootRef.value.contains(target) &&
    !(popoverRef.value && popoverRef.value.contains(target))
  ) {
    close();
  }
}

function handleViewportChange() {
  if (open.value) updatePopoverPosition();
}

function handleKeydown(event: KeyboardEvent) {
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
  }
}

onMounted(() => {
  document.addEventListener('click', handleOutsideClick);
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('resize', handleViewportChange, { passive: true });
  window.addEventListener('scroll', handleViewportChange, { passive: true, capture: true });
});

onUnmounted(() => {
  document.removeEventListener('click', handleOutsideClick);
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('resize', handleViewportChange);
  window.removeEventListener('scroll', handleViewportChange, { capture: true });
});
</script>

<template>
  <div
    ref="rootRef"
    class="tactile-select"
    :class="[
      `tactile-select--${size}`,
      `tactile-select--${variant}`,
      `tactile-select--${placement}`,
      { 'tactile-select--open': open, 'tactile-select--disabled': disabled },
    ]"
  >
    <button
      :id="id"
      type="button"
      class="tactile-select__trigger"
      role="combobox"
      :aria-label="ariaLabel"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :disabled="disabled"
      @click="toggle"
    >
      <span
        class="tactile-select__label"
        :class="{ 'tactile-select__label--placeholder': !selectedOption }"
      >
        {{ selectedOption ? selectedOption.label : placeholder }}
      </span>
      <AppIcon
        name="chevron-down"
        :size="15"
        class="tactile-select__chevron"
        :class="{ 'tactile-select__chevron--open': open }"
      />
    </button>

    <Teleport to="body">
      <Transition name="select-pop">
        <div
          v-if="open"
          ref="popoverRef"
          class="tactile-select__popover-wrap torn-card-wrap"
          :class="{ 'tactile-select__popover-wrap--top': placement === 'top' }"
          :style="popoverStyle"
        >
          <div class="tactile-select__popover torn-card" role="listbox">
            <div v-if="!options.length" class="tactile-select__empty">暂无可选项</div>
            <button
              v-for="option in options"
              :key="option.value"
              type="button"
              class="tactile-select__option"
              :class="{
                'tactile-select__option--selected': option.value === modelValue,
                'tactile-select__option--disabled': option.disabled,
              }"
              role="option"
              :aria-selected="option.value === modelValue"
              :disabled="option.disabled"
              @click="choose(option)"
            >
              <span class="tactile-select__option-text">{{ option.label }}</span>
              <AppIcon
                v-if="option.value === modelValue"
                name="check"
                :size="15"
                class="tactile-select__check"
              />
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.tactile-select {
  position: relative;
  width: 100%;
  min-width: 120px;
}

.tactile-select__trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);
  font-size: 13.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;
}

.tactile-select--surface .tactile-select__trigger {
  background: var(--paper-sheet-bg, #faf8f3);
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  box-shadow: none;
}

.tactile-select--surface .tactile-select__trigger:hover:not(:disabled) {
  background: var(--paper-sheet-bright, #fcfaf6);
  border-bottom-color: rgba(35, 33, 30, 0.3);
}

.tactile-select--sm .tactile-select__trigger {
  height: 36px;
  padding: 0 10px;
  border-radius: 0;
  font-size: 12.5px;
}

.tactile-select__trigger:hover:not(:disabled) {
  background: var(--paper-sheet-warm, #f4efe4);
  border-bottom-color: rgba(35, 33, 30, 0.3);
}

.tactile-select--open .tactile-select__trigger,
.tactile-select__trigger:focus-visible {
  background: var(--paper-sheet-bright, #fcfaf6);
  border-bottom-style: solid;
  border-bottom-color: rgba(35, 33, 30, 0.42);
  outline: none;
  box-shadow: none;
}

.tactile-select__trigger:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.tactile-select__label {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tactile-select__label--placeholder {
  color: var(--af-color-text-subtle);
}

.tactile-select__chevron {
  color: var(--af-color-text-subtle);
  flex-shrink: 0;
  transition: transform 180ms var(--af-ease-spring);
}

.tactile-select__chevron--open {
  transform: rotate(180deg);
  color: var(--paper-ink, #23211e);
}

.tactile-select__popover-wrap {
  z-index: 2000;
  transform-origin: top center;
}

.tactile-select__popover-wrap--top {
  transform-origin: bottom center;
}

.tactile-select__popover {
  min-width: 100%;
  max-height: 260px;
  overflow-y: auto;
  display: grid;
  gap: 2px;
  padding: 8px 7px;
  background-color: var(--paper-sheet-bg, #faf8f3);
}

.tactile-select__empty {
  padding: 10px 12px;
  color: var(--af-color-text-subtle);
  font-size: 12.5px;
  text-align: center;
}

.tactile-select__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 12px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink, #23211e);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.tactile-select__option:hover:not(:disabled) {
  background: rgba(35, 33, 30, 0.06);
}

.tactile-select__option--selected {
  background: rgba(35, 33, 30, 0.1);
  color: var(--paper-ink, #23211e);
  font-weight: 700;
}

.tactile-select__option--selected:hover:not(:disabled) {
  background: rgba(35, 33, 30, 0.13);
}

.tactile-select__option--disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tactile-select__option-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tactile-select__check {
  color: var(--paper-ink, #23211e);
  flex-shrink: 0;
}

.select-pop-enter-active,
.select-pop-leave-active {
  transition:
    opacity 150ms ease,
    transform 160ms var(--af-ease-spring);
}

.select-pop-enter-from,
.select-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.97);
}
</style>
