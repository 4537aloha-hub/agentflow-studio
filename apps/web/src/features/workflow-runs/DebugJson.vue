<script setup lang="ts">
import { computed, ref } from 'vue';
import type { JsonValue } from '@agentflow/shared-types';
import { runJson } from './debug-data';

const props = defineProps<{ label: string; value: JsonValue; present: boolean }>();
const preview = computed(() => runJson(props.value, props.present));
const feedback = ref('');
async function copy() {
  try {
    await navigator.clipboard.writeText(preview.value.text);
    feedback.value = '已复制';
  } catch {
    feedback.value = '复制失败，可选中文字手动复制';
  }
}
</script>

<template>
  <details class="debug-json">
    <summary>{{ label }}</summary>
    <p v-if="preview.clipped">预览和复制限前 24,000 个字符。</p>
    <p
      v-if="value && typeof value === 'object' && !Array.isArray(value) && value.truncated === true"
    >
      服务端已截断过大的执行数据。
    </p>
    <pre>{{ preview.text }}</pre>
    <button
      v-if="preview.copyable"
      class="editor-button editor-button--secondary"
      type="button"
      @click="copy"
    >
      复制预览
    </button>
    <span role="status">{{ feedback }}</span>
  </details>
</template>

<style scoped>
.debug-json {
  margin-block: 8px;
  min-width: 0;
}
pre {
  max-height: 260px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--af-color-page);
  padding: 12px;
}
summary {
  cursor: pointer;
}
</style>
