<script setup lang="ts">
import { computed, ref } from 'vue';
import { getPaletteNodeDefinitions, isPaletteNodeType } from '@agentflow/node-contracts';
import type { PaletteNodeType } from '../canvas/types';

defineProps<{ canEdit: boolean }>();
const emit = defineEmits<{ add: [type: PaletteNodeType] }>();

const search = ref('');
const groupedDefinitions = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  const matching = getPaletteNodeDefinitions().filter((definition) => {
    if (!query) return true;
    const searchable = [definition.title, definition.description, ...definition.keywords]
      .join(' ')
      .toLocaleLowerCase();
    return searchable.includes(query);
  });
  const groups = new Map<string, typeof matching>();
  for (const definition of matching) {
    const group = groups.get(definition.category) ?? [];
    group.push(definition);
    groups.set(definition.category, group);
  }
  return [...groups.entries()];
});
const iconLabels: Record<string, string> = {
  start: 'S',
  end: 'E',
  llm: 'AI',
  condition: 'IF',
  http: 'HTTP',
  template: 'T',
  knowledge: 'KB',
  agent: 'AG',
};

function beginDrag(event: DragEvent, type: PaletteNodeType) {
  if (!event.dataTransfer || !isPaletteNodeType(type)) return;
  event.dataTransfer.setData('application/x-agentflow-node', type);
  event.dataTransfer.effectAllowed = 'copy';
}
</script>

<template>
  <aside class="editor-panel editor-palette" aria-label="节点面板">
    <div class="editor-panel__heading">
      <div>
        <h2>节点</h2>
        <p>搜索后拖入画布，或点击添加</p>
      </div>
    </div>
    <label class="editor-palette__search">
      <input
        v-model="search"
        type="search"
        aria-label="搜索节点"
        placeholder="按名称、用途或关键词搜索"
      />
    </label>
    <div v-if="groupedDefinitions.length" class="editor-palette__groups">
      <section v-for="[category, definitions] in groupedDefinitions" :key="category">
        <h3 class="editor-palette__category">{{ category }}</h3>
        <div class="editor-palette__list">
          <button
            v-for="definition in definitions"
            :key="definition.type"
            class="editor-palette__item"
            :data-tone="definition.tone"
            type="button"
            :draggable="canEdit"
            :disabled="!canEdit"
            @dragstart="beginDrag($event, definition.type)"
            @click="emit('add', definition.type)"
          >
            <span class="editor-palette__mark" :data-tone="definition.tone" aria-hidden="true">
              {{ iconLabels[definition.icon] ?? 'N' }}
            </span>
            <span class="editor-palette__copy">
              <strong>{{ definition.title }}</strong>
              <small>{{ definition.description }}</small>
            </span>
            <span class="editor-palette__add" aria-hidden="true">+</span>
          </button>
        </div>
      </section>
    </div>
    <p v-else class="editor-panel__note" role="status">没有匹配的节点。</p>
    <p v-if="!canEdit" class="editor-panel__note">当前角色为只读，无法添加节点。</p>
    <p class="editor-panel__note">
      节点由服务端 Worker 执行；运行状态和节点 Trace 可在运行调试中查看。
    </p>
  </aside>
</template>
