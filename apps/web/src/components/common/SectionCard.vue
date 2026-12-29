<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  title: string;
  description?: string;
  subtitle?: string;
}>();

const copy = computed(() => props.description ?? props.subtitle);
</script>

<template>
  <section class="section-card">
    <header class="section-card__header">
      <div>
        <h2 class="section-card__title">{{ title }}</h2>
        <p v-if="copy" class="section-card__description">{{ copy }}</p>
      </div>
      <div v-if="$slots.actions" class="section-card__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="section-card__body">
      <slot />
    </div>
  </section>
</template>
