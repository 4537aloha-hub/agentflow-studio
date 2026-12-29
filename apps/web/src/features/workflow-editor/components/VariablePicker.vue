<script setup lang="ts">
import { computed, ref } from 'vue';
import type { VariableCandidate } from '@agentflow/workflow-core';

const props = defineProps<{
  candidates: readonly VariableCandidate[];
  disabled?: boolean;
}>();

const emit = defineEmits<{ select: [reference: string] }>();

const expanded = ref(false);
const query = ref('');

const availableCandidates = computed(() =>
  props.candidates.filter((c) => c.status === 'available' && Boolean(c.formatted)),
);

const filteredCandidates = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return availableCandidates.value;
  return availableCandidates.value.filter(
    (c) =>
      c.sourceNodeName.toLowerCase().includes(q) ||
      c.pathLabel.toLowerCase().includes(q) ||
      (c.formatted ?? '').toLowerCase().includes(q),
  );
});

const visibleCandidates = computed(() => {
  if (expanded.value || query.value.trim().length > 0) return filteredCandidates.value;
  return filteredCandidates.value.slice(0, 6);
});

const hiddenCount = computed(() =>
  Math.max(0, filteredCandidates.value.length - visibleCandidates.value.length),
);

function shortPathLabel(pathLabel: string): string {
  return pathLabel.replace(/^output\./, '');
}

function select(candidate: VariableCandidate) {
  if (props.disabled || candidate.status !== 'available' || !candidate.formatted) return;
  emit('select', candidate.formatted);
}
</script>

<template>
  <div v-if="availableCandidates.length" class="var-picker" role="group" aria-label="可用上游变量">
    <input
      v-if="availableCandidates.length > 6"
      v-model="query"
      type="search"
      class="var-picker__search"
      placeholder="筛选上游变量…"
      aria-label="筛选上游变量"
    />
    <div class="macaron-var-row">
      <button
        v-for="candidate in visibleCandidates"
        :key="candidate.formatted ?? candidate.pathLabel"
        type="button"
        class="macaron-var-pill"
        :disabled="disabled"
        :title="`点击插入 ${candidate.formatted}（${candidate.valueType.kind}）`"
        @click="select(candidate)"
      >
        <span class="macaron-var-pill__node">{{ candidate.sourceNodeName }}</span>
        <span class="macaron-var-pill__sep">/</span>
        <span class="macaron-var-pill__field">{{ shortPathLabel(candidate.pathLabel) }}</span>
      </button>
      <button
        v-if="hiddenCount > 0"
        type="button"
        class="macaron-var-pill macaron-var-pill--more"
        @click="expanded = true"
      >
        展开其余 {{ hiddenCount }} 项
      </button>
      <button
        v-else-if="expanded && availableCandidates.length > 6 && !query.trim()"
        type="button"
        class="macaron-var-pill macaron-var-pill--more"
        @click="expanded = false"
      >
        收起
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.var-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 6px;
}

.var-picker__search {
  height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid #e4e4e7;
  background: #ffffff;
  color: #18181b;
  font-size: 11.5px;
  outline: none;
  transition:
    border-color 140ms ease,
    box-shadow 140ms ease;

  &:focus {
    border-color: #18181b;
    box-shadow: 0 0 0 1px #18181b;
  }

  &::placeholder {
    color: #a1a1aa;
  }
}

.macaron-var-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.macaron-var-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 25px;
  padding: 0 10px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: #eaeef7;
  color: #36477a;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease;

  &:hover:not(:disabled) {
    background: #dce4f4;
    transform: translateY(-1px) rotate(-0.4deg);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  &__node {
    color: #71717a;
    font-weight: 500;
  }

  &__sep {
    color: #a1a1aa;
  }

  &__field {
    color: #18181b;
    font-weight: 600;
    font-family: var(--af-font-mono);
    font-size: 11px;
  }

  &--more {
    background: transparent;
    border-style: dashed;
    color: #71717a;
  }
}
</style>
