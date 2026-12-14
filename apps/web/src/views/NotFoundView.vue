<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>

<template>
  <section class="not-found-page">
    <div class="not-found-page__card">
      <p class="not-found-page__code">404</p>
      <h1>页面不存在</h1>
      <p class="not-found-page__hint">当前访问的路径未匹配任何页面，请返回工作台继续操作。</p>
      <RouterLink class="button button--primary" to="/">返回工作台</RouterLink>
    </div>
  </section>
</template>

<style scoped>
.not-found-page {
  display: grid;
  min-height: 60vh;
  place-items: center;
  padding: 24px;
}
.not-found-page__card {
  display: grid;
  gap: 12px;
  justify-items: center;
  max-width: 420px;
  padding: 32px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-lg);
  background: var(--af-color-surface);
  text-align: center;
}
.not-found-page__code {
  margin: 0;
  color: var(--af-color-primary);
  font-size: 32px;
  font-weight: 600;
}
.not-found-page__card h1 {
  margin: 0;
  color: var(--af-color-text);
  font-size: 20px;
}
.not-found-page__hint {
  margin: 0 0 8px;
  color: var(--af-color-text-muted);
  font-size: 14px;
}
</style>
