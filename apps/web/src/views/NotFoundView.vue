<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>

<template>
  <section class="not-found-page">
    <div class="not-found-page__wrap torn-card-wrap">
      <div class="not-found-page__card torn-card">
        <p class="not-found-page__code paper-stamp">404</p>
        <h1>页面不存在</h1>
        <p class="not-found-page__hint">当前访问的路径未匹配任何页面，请返回工作台继续操作。</p>
        <span class="torn-btn-wrap">
          <RouterLink class="button button--primary not-found-page__btn torn-btn" to="/">
            返回工作台
          </RouterLink>
        </span>
      </div>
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

.not-found-page__wrap {
  width: 100%;
  max-width: 420px;
}

.not-found-page__card {
  display: grid;
  gap: 14px;
  justify-items: center;
  padding: 36px 32px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  text-align: center;
}

.not-found-page__code {
  margin: 0;
  color: #3e527a;
  font-size: 28px;
  font-weight: 700;
  padding: 4px 14px;
}

.not-found-page__card h1 {
  margin: 0;
  color: var(--paper-ink, #23211e);
  font-size: 20px;
}

.not-found-page__hint {
  margin: 0 0 8px;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 14px;
  line-height: 1.5;
}

.not-found-page__btn {
  background-color: var(--paper-ink, #23211e);
  color: #faf8f3;
  padding: 9px 20px;
  text-decoration: none;
}
</style>
