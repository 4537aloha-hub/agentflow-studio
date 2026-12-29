<script setup lang="ts">
withDefaults(
  defineProps<{
    title?: string | undefined;
    subtitle?: string | undefined;
    hoverable?: boolean;
    compact?: boolean;
    tone?: 'default' | 'soft' | 'danger' | 'amber';
  }>(),
  {
    title: undefined,
    subtitle: undefined,
    hoverable: false,
    compact: false,
    tone: 'default',
  },
);
</script>

<template>
  <section
    class="bento-card"
    :class="[
      `bento-card--${tone}`,
      { 'bento-card--hoverable': hoverable, 'bento-card--compact': compact },
    ]"
  >
    <header v-if="title || subtitle || $slots.header || $slots.actions" class="bento-card__header">
      <slot name="header">
        <div class="bento-card__heading">
          <h2 v-if="title" class="bento-card__title">{{ title }}</h2>
          <p v-if="subtitle" class="bento-card__subtitle">{{ subtitle }}</p>
        </div>
      </slot>
      <div v-if="$slots.actions" class="bento-card__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="bento-card__body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.bento-card {
  display: grid;
  gap: 16px;
  min-width: 0;
  padding: 22px 24px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-lg);
  background: var(--af-color-surface);
  box-shadow: var(--af-shadow-card);
  transition:
    transform 260ms var(--af-ease-spring),
    box-shadow 220ms ease,
    border-color 180ms ease;
}

.bento-card--compact {
  padding: 16px 18px;
  gap: 12px;
  border-radius: var(--af-radius-md);
}

.bento-card--soft {
  background: rgba(255, 255, 255, 0.85);
}

.bento-card--danger {
  border-color: var(--af-color-danger-soft-border);
  background: linear-gradient(180deg, #fff8f9 0%, #ffffff 100%);
}

.bento-card--amber {
  border-color: var(--af-color-warning-soft-border);
  background: linear-gradient(180deg, #fffdf5 0%, #ffffff 100%);
}

.bento-card--hoverable:hover {
  transform: translateY(-2px);
  border-color: var(--af-color-border-strong);
  box-shadow: var(--af-shadow-card-hover);
}

.bento-card__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.bento-card__heading {
  min-width: 0;
}

.bento-card__title {
  margin: 0;
  color: var(--af-color-text);
  font-size: 16px;
  font-weight: var(--af-font-weight-bold);
  letter-spacing: -0.015em;
}

.bento-card__subtitle {
  margin: 4px 0 0;
  color: var(--af-color-text-muted);
  font-size: var(--af-font-sm);
}

.bento-card__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.bento-card__body {
  min-width: 0;
}
</style>
