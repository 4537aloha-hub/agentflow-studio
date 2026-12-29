<script setup lang="ts">
import { computed, ref } from 'vue';
import AppIcon from '@/components/ui/AppIcon.vue';

interface DocCard {
  id: string;
  title: string;
  excerpt: string;
  score: string;
}

const docs: readonly DocCard[] = [
  {
    id: 'spec',
    title: '产品规格与边界说明',
    excerpt: '所有外部 HTTP 工具调用默认校验白名单域名，命中高风险策略时自动挂起等待审批。',
    score: '0.94',
  },
  {
    id: 'handbook',
    title: '研发交付手册',
    excerpt: '发布前对工作流图执行强类型契约校验，确保节点输入输出与运行快照严格一致。',
    score: '0.89',
  },
  {
    id: 'faq',
    title: '常见问题排查记录',
    excerpt: '上传文档后自动完成分段切片与向量索引，可在详情页实时验证语义召回质量。',
    score: '0.84',
  },
];

const frontId = ref<string>(docs[0]!.id);
const fanned = ref(false);

const orderedDocs = computed(() => {
  const active = docs.find((d) => d.id === frontId.value) ?? docs[0]!;
  return [active, ...docs.filter((d) => d.id !== active.id)];
});

function stackRank(id: string): number {
  return orderedDocs.value.findIndex((d) => d.id === id);
}

function selectDoc(id: string) {
  if (frontId.value === id) {
    fanned.value = !fanned.value;
    return;
  }
  frontId.value = id;
}
</script>

<template>
  <div class="capability-row capability-row--reverse">
    <div
      class="doc-stack"
      :class="{ 'doc-stack--fanned': fanned }"
      @mouseenter="fanned = true"
      @mouseleave="fanned = false"
    >
      <div
        v-for="doc in docs"
        :key="doc.id"
        class="doc-card-wrap torn-card-wrap"
        :class="`doc-card--rank-${stackRank(doc.id)}`"
      >
        <button
          type="button"
          class="doc-card torn-node-surface"
          :aria-pressed="frontId === doc.id"
          @click="selectDoc(doc.id)"
        >
          <div class="doc-card__head">
            <span class="doc-card__title">
              <AppIcon name="knowledge" :size="14" />
              <span>{{ doc.title }}</span>
            </span>
            <span class="doc-card__score mono">{{ doc.score }}</span>
          </div>
          <p class="doc-card__excerpt">{{ doc.excerpt }}</p>
        </button>
      </div>
    </div>

    <div class="capability-copy">
      <h2>知识库检索</h2>
      <p>上传手册与业务文档后自动切片建库，在编排画布中按语义召回并直接注入模型上下文。</p>
    </div>
  </div>
</template>

<style scoped>
.capability-row {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 56px;
  align-items: center;
}

.capability-copy h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #18181b;
}

.capability-copy p {
  margin: 12px 0 0;
  font-size: 14.5px;
  line-height: 1.65;
  color: #52525b;
}

.doc-stack {
  position: relative;
  height: 210px;
  width: 100%;
  max-width: 440px;
}

.doc-card-wrap {
  position: absolute;
  left: 0;
  right: 0;
  top: 24px;
  transform-origin: center bottom;
  filter: var(--paper-drop-md);
  transition:
    transform 280ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 180ms ease,
    opacity 200ms ease;
}

.doc-card-wrap:hover {
  filter: var(--paper-drop-hover);
}

.doc-card {
  appearance: none;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px 20px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  text-align: left;
  cursor: pointer;
}

.doc-card--rank-0 {
  z-index: 3;
  transform: translateY(28px) rotate(0deg);
}

.doc-card--rank-1 {
  z-index: 2;
  transform: translateY(10px) scale(0.96) rotate(-1.5deg);
  opacity: 0.95;
}

.doc-card--rank-2 {
  z-index: 1;
  transform: translateY(-8px) scale(0.92) rotate(1.5deg);
  opacity: 0.88;
}

.doc-stack--fanned .doc-card--rank-0 {
  transform: translateY(42px) rotate(0deg);
}

.doc-stack--fanned .doc-card--rank-1 {
  transform: translateY(6px) translateX(-10px) scale(0.97) rotate(-2.5deg);
  opacity: 0.98;
}

.doc-stack--fanned .doc-card--rank-2 {
  transform: translateY(-28px) translateX(10px) scale(0.94) rotate(2.5deg);
  opacity: 0.94;
}

.doc-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.doc-card__title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--paper-ink, #23211e);
}

.doc-card__score {
  padding: 1px 7px;
  clip-path: var(--clip-torn-btn);
  background: #e4ece9;
  color: #2f5d50;
  font-size: 11px;
  font-weight: 700;
}

.doc-card__excerpt {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--paper-ink-muted, #6c665d);
}

@media (max-width: 820px) {
  .capability-row {
    grid-template-columns: 1fr;
    gap: 28px;
  }

  .capability-row--reverse .capability-copy {
    order: -1;
  }

  .doc-stack {
    max-width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .doc-card {
    transition: none;
  }
}
</style>
