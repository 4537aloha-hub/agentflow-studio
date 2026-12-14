<script setup lang="ts">
import { computed, ref } from 'vue';
import type { VariableCandidate } from '@agentflow/workflow-core';

const props = defineProps<{
  candidates: readonly VariableCandidate[];
  disabled?: boolean;
}>();
const emit = defineEmits<{ select: [reference: string] }>();

const search = ref('');
const details = ref<HTMLDetailsElement | null>(null);

const groups = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  const grouped = new Map<string, { id: string; name: string; values: VariableCandidate[] }>();
  for (const candidate of props.candidates) {
    const searchable =
      `${candidate.sourceNodeName} ${candidate.sourceNodeId} ${candidate.pathLabel} ${candidate.valueType.kind}`.toLocaleLowerCase();
    if (query && !searchable.includes(query)) continue;
    const group = grouped.get(candidate.sourceNodeId) ?? {
      id: candidate.sourceNodeId,
      name: candidate.sourceNodeName,
      values: [],
    };
    group.values.push(candidate);
    grouped.set(candidate.sourceNodeId, group);
  }
  return [...grouped.values()];
});

function select(candidate: VariableCandidate) {
  if (props.disabled || candidate.status !== 'available' || !candidate.formatted) return;
  emit('select', candidate.formatted);
  if (details.value) details.value.open = false;
}
</script>

<template>
  <details ref="details" class="editor-variable-picker">
    <summary
      :aria-disabled="disabled ? 'true' : 'false'"
      @click="disabled && $event.preventDefault()"
    >
      插入变量
    </summary>
    <div class="editor-variable-picker__panel">
      <label class="editor-field">
        <span>搜索变量或节点</span>
        <input
          v-model="search"
          class="editor-input"
          type="search"
          placeholder="字段名、节点名或类型"
        />
      </label>
      <p v-if="groups.length === 0" class="editor-variable__message">
        当前工作流没有可搜索的输出声明。请检查上游节点的静态输出契约。
      </p>
      <section
        v-for="group in groups"
        :key="group.id"
        class="editor-variable-picker__group"
        :aria-label="`${group.name} 的变量`"
      >
        <h4>
          {{ group.name }} <code>{{ group.id }}</code>
        </h4>
        <ul>
          <li v-for="candidate in group.values" :key="`${candidate.pathLabel}-${candidate.status}`">
            <button
              class="editor-variable-picker__option"
              type="button"
              :disabled="disabled || candidate.status !== 'available' || !candidate.formatted"
              :title="candidate.reason"
              @click="select(candidate)"
            >
              <span>
                <code>{{ candidate.pathLabel }}</code>
                <small
                  >{{ candidate.valueType.kind
                  }}{{ candidate.valueType.optional ? ' · 可选' : '' }}</small
                >
              </span>
              <span v-if="candidate.status !== 'available'" class="editor-variable-picker__reason">
                {{ candidate.reason }}
              </span>
            </button>
          </li>
        </ul>
      </section>
    </div>
  </details>
</template>
