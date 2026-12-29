<script setup lang="ts">
import AppIcon from '@/components/ui/AppIcon.vue';

export interface LandingTemplateItem {
  id: string;
  name: string;
  summary: string;
  nodes: readonly string[];
  detail: string;
}

defineProps<{
  templates: readonly LandingTemplateItem[];
}>();

const emit = defineEmits<{
  select: [template: LandingTemplateItem];
}>();
</script>

<template>
  <section id="templates" class="template-index" aria-label="工作流模板目录">
    <header class="template-index__head">
      <h2>从模板起步</h2>
      <p>挑选一条现成编排结构，直接进入工作室画布修改节点与参数。</p>
    </header>

    <div class="template-index__list" role="list">
      <button
        v-for="(tpl, index) in templates"
        :key="tpl.id"
        type="button"
        class="template-row"
        role="listitem"
        @click="emit('select', tpl)"
      >
        <span class="template-row__num mono">{{ String(index + 1).padStart(2, '0') }}</span>
        <span class="template-row__name">{{ tpl.name }}</span>
        <span class="template-row__summary">{{ tpl.summary }}</span>
        <span class="template-row__arrow" aria-hidden="true">
          <AppIcon name="arrow-right" :size="15" />
        </span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.template-index__head h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #18181b;
}

.template-index__head p {
  margin: 10px 0 0;
  font-size: 14px;
  color: #52525b;
}

.template-index__list {
  margin-top: 28px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.template-row {
  appearance: none;
  display: grid;
  grid-template-columns: 44px minmax(160px, 220px) minmax(0, 1fr) 28px;
  align-items: center;
  gap: 16px;
  width: 100%;
  padding: 20px 14px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
  background: transparent;
  color: var(--paper-ink, #23211e);
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.template-row:hover {
  background: rgba(250, 248, 243, 0.86);
  clip-path: var(--clip-torn-node);
}

.template-row__num {
  font-size: 12px;
  color: #a1a1aa;
}

.template-row__name {
  font-size: 15px;
  font-weight: 600;
  color: #18181b;
}

.template-row__summary {
  font-size: 13.5px;
  color: #71717a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.template-row__arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #71717a;
  opacity: 0;
  transform: translateX(-6px);
  transition:
    opacity 150ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    color 150ms ease;
}

.template-row:hover .template-row__arrow,
.template-row:focus-visible .template-row__arrow {
  opacity: 1;
  transform: translateX(0);
  color: #18181b;
}

@media (max-width: 720px) {
  .template-row {
    grid-template-columns: 34px minmax(0, 1fr) 24px;
    gap: 10px;
  }

  .template-row__summary {
    grid-column: 2 / 3;
    white-space: normal;
  }

  .template-row__arrow {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .template-row,
  .template-row__arrow {
    transition: none;
  }
}
</style>
