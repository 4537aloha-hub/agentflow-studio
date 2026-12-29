<script setup lang="ts">
defineProps<{
  label: string;
  value: string;
  detail: string;
  index: string;
  available?: boolean;
}>();
</script>

<template>
  <article class="stat-card" :class="{ 'stat-card--available': available }">
    <div class="stat-card__topline">
      <span class="stat-card__index">{{ index }}</span>
      <span class="stat-card__availability" :class="{ 'stat-card__availability--live': available }">
        <span class="stat-card__dot" aria-hidden="true" />
        {{ available ? '实时数据' : '暂无数据' }}
      </span>
    </div>
    <h3 class="stat-card__label">{{ label }}</h3>
    <p class="stat-card__value">{{ value }}</p>
    <p class="stat-card__detail">{{ detail }}</p>
  </article>
</template>
