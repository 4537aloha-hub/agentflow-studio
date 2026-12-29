<script setup lang="ts">
import { onErrorCaptured, ref, watch } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import AppLayout from '@/layouts/AppLayout.vue';
import TactileConfirmModal from '@/components/ui/TactileConfirmModal.vue';

const route = useRoute();
const fatalError = ref<string | null>(null);

onErrorCaptured((error) => {
  fatalError.value =
    error instanceof Error && error.message ? error.message : '页面渲染遇到异常，请刷新重试。';
  return false;
});

watch(
  () => route.fullPath,
  () => {
    fatalError.value = null;
  },
);

function reloadPage() {
  window.location.reload();
}
</script>

<template>
  <main v-if="fatalError" class="route-initializing" role="alert">
    <div class="route-error-card">
      <h1>页面加载出现异常</h1>
      <p>{{ fatalError }}</p>
      <button class="button button--primary" type="button" @click="reloadPage">重新加载</button>
    </div>
  </main>
  <RouterView
    v-else-if="route.meta.public || route.meta.standalone"
    v-slot="{ Component, route: currentRoute }"
  >
    <Transition name="public-fade" mode="out-in">
      <component :is="Component" :key="currentRoute.path" />
    </Transition>
  </RouterView>
  <RouterView v-else-if="route.meta.fullscreen" />
  <AppLayout v-else />
  <TactileConfirmModal />
</template>

<style scoped>
.route-initializing {
  display: grid;
  min-height: 100vh;
  place-items: center;
  color: var(--af-color-text-muted);
  font-size: 13px;
}
.route-error-card {
  display: grid;
  gap: 12px;
  justify-items: center;
  max-width: 440px;
  padding: 28px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-lg);
  background: var(--af-color-surface);
  color: var(--af-color-text);
  text-align: center;
}
.route-error-card h1 {
  margin: 0;
  font-size: 18px;
}
.route-error-card p {
  margin: 0;
  color: var(--af-color-text-muted);
  font-size: 13px;
}

.public-fade-enter-active,
.public-fade-leave-active {
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.public-fade-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.public-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .public-fade-enter-active,
  .public-fade-leave-active {
    transition: none;
  }

  .public-fade-enter-from,
  .public-fade-leave-to {
    transform: none;
  }
}
</style>
