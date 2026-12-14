<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import AppHeader from '@/components/layout/AppHeader.vue';
import AppSidebar from '@/components/layout/AppSidebar.vue';
import { useSystemHealthStore } from '@/stores/system-health';

const route = useRoute();
const health = useSystemHealthStore();
const sidebarCollapsed = ref(false);
const mobileNavigationOpen = ref(false);

function toggleNavigation() {
  if (window.matchMedia('(max-width: 760px)').matches) {
    mobileNavigationOpen.value = !mobileNavigationOpen.value;
    return;
  }
  sidebarCollapsed.value = !sidebarCollapsed.value;
}

function closeMobileNavigation() {
  mobileNavigationOpen.value = false;
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMobileNavigation();
}

watch(
  () => route.fullPath,
  () => closeMobileNavigation(),
);

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  if (!health.checkedAt) void health.refresh();
});

onUnmounted(() => window.removeEventListener('keydown', handleKeydown));
</script>

<template>
  <div class="app-shell" :class="{ 'app-shell--collapsed': sidebarCollapsed }">
    <AppSidebar
      id="app-sidebar"
      :collapsed="sidebarCollapsed"
      :mobile-open="mobileNavigationOpen"
      @close-mobile="closeMobileNavigation"
    />
    <button
      v-if="mobileNavigationOpen"
      class="mobile-nav-backdrop"
      type="button"
      aria-label="关闭导航菜单"
      @click="closeMobileNavigation"
    />

    <div class="app-frame">
      <AppHeader :collapsed="sidebarCollapsed" @toggle-sidebar="toggleNavigation" />
      <main id="main-content" class="app-main">
        <div class="content-shell">
          <RouterView v-slot="{ Component }">
            <Transition name="page-fade" mode="out-in">
              <component :is="Component" />
            </Transition>
          </RouterView>
        </div>
      </main>
      <footer class="app-footer">
        <span>AgentFlow Studio</span>
        <span>工作流开发与执行</span>
      </footer>
    </div>
  </div>
</template>
