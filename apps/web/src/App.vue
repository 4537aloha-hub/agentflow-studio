<script setup lang="ts">
import { onErrorCaptured, ref, watch } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import AppLayout from '@/layouts/AppLayout.vue';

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
  <RouterView v-else-if="route.meta.public || route.meta.standalone" />
  <main v-else-if="!route.name" class="route-initializing" aria-live="polite" aria-busy="true">
    正在恢复登录状态…
  </main>
  <RouterView v-else-if="route.meta.fullscreen" />
  <AppLayout v-else />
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
</style>
