<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RouterView } from 'vue-router';
import FloatingTopBar from '@/components/ui/FloatingTopBar.vue';
import CommandPalette from '@/components/ui/CommandPalette.vue';
import { useSystemHealthStore } from '@/stores/system-health';

const health = useSystemHealthStore();
const commandPaletteOpen = ref(false);

onMounted(() => {
  if (!health.checkedAt) void health.refresh();
});
</script>

<template>
  <div class="spatial-shell">
    <FloatingTopBar @open-command-palette="commandPaletteOpen = true" />

    <main id="main-content" class="spatial-main">
      <div class="content-shell">
        <RouterView v-slot="{ Component }">
          <Transition name="page-fade" mode="out-in">
            <component :is="Component" />
          </Transition>
        </RouterView>
      </div>
    </main>

    <CommandPalette v-model:open="commandPaletteOpen" />
  </div>
</template>
