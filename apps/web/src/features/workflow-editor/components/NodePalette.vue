<script setup lang="ts">
import { computed, ref } from 'vue';
import { getPaletteNodeDefinitions, isPaletteNodeType } from '@agentflow/node-contracts';
import type { PaletteNodeType } from '../canvas/types';
import { getNodeTheme } from '../theme/NODE_THEME_MAP';
import AppIcon from '@/components/ui/AppIcon.vue';

defineProps<{ canEdit: boolean }>();
const emit = defineEmits<{ add: [type: PaletteNodeType] }>();

const search = ref('');
const collapsedGroups = ref<Record<string, boolean>>({});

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

function toggleGroup(category: string) {
  collapsedGroups.value = {
    ...collapsedGroups.value,
    [category]: !collapsedGroups.value[category],
  };
}

function beginDrag(event: DragEvent, type: PaletteNodeType) {
  if (!event.dataTransfer || !isPaletteNodeType(type)) return;
  event.dataTransfer.setData('application/x-agentflow-node', type);
  event.dataTransfer.effectAllowed = 'copy';
}
</script>

<template>
  <aside class="floating-node-dock editor-palette torn-note-wrap" aria-label="节点面板">
    <div class="floating-node-dock__sheet torn-card">
      <label class="editor-palette__search">
        <input v-model="search" type="search" aria-label="搜索节点" placeholder="搜索积木…" />
      </label>
      <div v-if="groupedDefinitions.length" class="editor-palette__groups">
        <section v-for="[category, definitions] in groupedDefinitions" :key="category">
          <button
            type="button"
            class="palette-group-toggle"
            :aria-expanded="!collapsedGroups[category]"
            @click="toggleGroup(category)"
          >
            <span>{{ category }}</span>
            <AppIcon
              name="chevron-down"
              :size="13"
              class="palette-group-toggle__icon"
              :class="{ 'palette-group-toggle__icon--closed': collapsedGroups[category] }"
            />
          </button>
          <div v-if="!collapsedGroups[category]" class="editor-palette__list">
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
              <span
                class="editor-palette__theme-badge"
                :style="{
                  backgroundColor: getNodeTheme(definition.icon).softBg,
                  color: getNodeTheme(definition.icon).color,
                }"
                aria-hidden="true"
              >
                <AppIcon :name="getNodeTheme(definition.icon).icon" :size="15" />
              </span>
              <span class="editor-palette__copy">
                <strong>{{ definition.title }}</strong>
                <small>{{ getNodeTheme(definition.icon).shortTag }}</small>
              </span>
            </button>
          </div>
        </section>
      </div>
      <p v-else class="editor-panel__note" role="status">没有匹配的节点。</p>
      <p v-if="!canEdit" class="editor-panel__note editor-panel__note--readonly">当前角色为只读</p>
    </div>
  </aside>
</template>
