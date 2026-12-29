<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    disabled?: boolean | undefined;
    label?: string | undefined;
    ariaLabel?: string | undefined;
    tone?: 'blue' | 'dark' | undefined;
  }>(),
  {
    disabled: false,
    label: undefined,
    ariaLabel: undefined,
    tone: 'blue',
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

function toggle() {
  if (props.disabled) return;
  emit('update:modelValue', !props.modelValue);
}
</script>

<template>
  <button
    type="button"
    role="switch"
    class="tactile-switch"
    :class="{
      'tactile-switch--on': modelValue,
      'tactile-switch--dark': tone === 'dark',
      'tactile-switch--disabled': disabled,
    }"
    :aria-checked="modelValue"
    :aria-label="ariaLabel ?? label ?? '切换开关'"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="tactile-switch__track" aria-hidden="true">
      <span class="tactile-switch__thumb" />
    </span>
    <span v-if="label" class="tactile-switch__label">{{ label }}</span>
  </button>
</template>

<style scoped lang="scss">
.tactile-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  user-select: none;
  text-align: left;

  &--disabled {
    opacity: 0.52;
    cursor: not-allowed;
  }
}

.tactile-switch__track {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 36px;
  height: 20px;
  flex-shrink: 0;
  padding: 2px;
  border-radius: 999px;
  background: #d3cec3;
  transition: background-color 180ms ease;
}

.tactile-switch--on .tactile-switch__track {
  background: #23211e;
}

.tactile-switch--dark .tactile-switch__track {
  background: #d3cec3;
}

.tactile-switch--dark.tactile-switch--on .tactile-switch__track {
  background: #23211e;
}

.tactile-switch__thumb {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #faf8f3;
  box-shadow: 0 1px 3px rgba(35, 33, 30, 0.25);
  transform: translateX(0);
  transition: transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.tactile-switch--on .tactile-switch__thumb {
  transform: translateX(16px);
}

.tactile-switch__label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--af-color-text-secondary);
  line-height: 1.4;
}
</style>
