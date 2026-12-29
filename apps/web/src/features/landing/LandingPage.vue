<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import LandingHeader from './components/LandingHeader.vue';
import HeroWorkflowTrack from './components/HeroWorkflowTrack.vue';
import ApprovalShowcase from './components/ApprovalShowcase.vue';
import KnowledgeStack from './components/KnowledgeStack.vue';
import TemplateIndexList from './components/TemplateIndexList.vue';
import type { LandingTemplateItem } from './components/TemplateIndexList.vue';
import TemplatePreviewModal from './components/TemplatePreviewModal.vue';

const LINE_ONE = '把智能体流程';
const LINE_TWO = '画成可控的工程系统';

const typedLineOne = ref('');
const typedLineTwo = ref('');
const activeCursorLine = ref<1 | 2>(1);
let typingTimer: number | undefined;

const templates: readonly LandingTemplateItem[] = [
  {
    id: 'product-qa',
    name: '产品问答流',
    summary: '结合知识库语义召回与模型回答，输出带依据的产品说明',
    nodes: ['触发器', '知识库检索', '模型节点', '结果输出'],
    detail:
      '适用于产品手册、客服支持与内部文档问答，自动按相似度召回相关文档片段并注入模型上下文。',
  },
  {
    id: 'web-digest',
    name: '网页摘要助手',
    summary: '通过受控 HTTP 请求抓取公开页面并提炼结构化要点',
    nodes: ['触发器', 'HTTP GET', '模板拼接', '模型节点', '结果输出'],
    detail: '对白名单内的公开网页发起只读请求，将正文交由模型压缩为统一格式的摘要结论。',
  },
  {
    id: 'internal-api',
    name: '内部接口查询',
    summary: '为业务查询接入人工审批闸口，确认参数后再调用外部接口',
    nodes: ['触发器', '模型节点', '受控审批', 'HTTP GET', '结果输出'],
    detail: '适用于订单查询、报表检索等高敏感场景，支持调用前人工复核参数并留存完整审计轨迹。',
  },
];

const previewTemplate = ref<LandingTemplateItem | null>(null);

function scrollToTemplates() {
  const el = document.getElementById('templates');
  if (!el) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
}

onMounted(() => {
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  if (reduced) {
    typedLineOne.value = LINE_ONE;
    typedLineTwo.value = LINE_TWO;
    activeCursorLine.value = 2;
    return;
  }

  let step = 0;
  const total = LINE_ONE.length + LINE_TWO.length;
  typingTimer = window.setInterval(() => {
    step += 1;
    if (step <= LINE_ONE.length) {
      typedLineOne.value = LINE_ONE.slice(0, step);
      activeCursorLine.value = 1;
    } else {
      typedLineOne.value = LINE_ONE;
      typedLineTwo.value = LINE_TWO.slice(0, step - LINE_ONE.length);
      activeCursorLine.value = 2;
    }
    if (step >= total && typingTimer) {
      window.clearInterval(typingTimer);
      typingTimer = undefined;
    }
  }, 85);
});

onUnmounted(() => {
  if (typingTimer) window.clearInterval(typingTimer);
});
</script>

<template>
  <div class="landing-page">
    <LandingHeader />

    <main class="landing-main">
      <!-- Hero 区 -->
      <section class="landing-hero" aria-label="产品概览">
        <h1 class="landing-hero__title">
          <span class="landing-hero__line">
            {{ typedLineOne
            }}<span v-if="activeCursorLine === 1" class="type-cursor" aria-hidden="true" />
          </span>
          <span class="landing-hero__line">
            {{ typedLineTwo
            }}<span v-if="activeCursorLine === 2" class="type-cursor" aria-hidden="true" />
          </span>
        </h1>

        <div class="landing-hero__actions">
          <span class="torn-btn-wrap">
            <RouterLink to="/" class="hero-btn hero-btn--primary torn-btn">进入工作室</RouterLink>
          </span>
          <span class="torn-btn-wrap">
            <button
              type="button"
              class="hero-btn hero-btn--secondary torn-btn"
              @click="scrollToTemplates"
            >
              浏览模板
            </button>
          </span>
        </div>

        <HeroWorkflowTrack />
      </section>

      <!-- 能力区 -->
      <section id="capabilities" class="landing-band" aria-label="核心能力">
        <ApprovalShowcase />
      </section>

      <section class="landing-band" aria-label="知识库能力">
        <KnowledgeStack />
      </section>

      <!-- 模板目录区 -->
      <div class="landing-band">
        <TemplateIndexList :templates="templates" @select="previewTemplate = $event" />
      </div>
    </main>

    <footer class="landing-footer">
      <div class="landing-footer__inner">
        <span class="landing-footer__brand">AgentFlow Studio</span>
        <nav class="landing-footer__links" aria-label="页脚导航">
          <RouterLink to="/login" class="landing-footer__link">登录</RouterLink>
          <RouterLink to="/register" class="landing-footer__link">注册</RouterLink>
          <RouterLink to="/" class="landing-footer__link">进入工作室</RouterLink>
        </nav>
      </div>
    </footer>

    <TemplatePreviewModal :template="previewTemplate" @close="previewTemplate = null" />
  </div>
</template>

<style scoped>
.landing-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background-color: var(--paper-desk-bg, #e8e5de);
  background-image: radial-gradient(
    var(--paper-desk-dot, rgba(58, 53, 46, 0.11)) 1.15px,
    transparent 1.15px
  );
  background-size: 22px 22px;
  background-attachment: fixed;
  color: var(--paper-ink, #23211e);
}

.landing-main {
  flex: 1 0 auto;
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 0 24px;
  box-sizing: border-box;
}

.landing-hero {
  padding: 80px 0 72px;
  text-align: center;
}

.landing-hero__title {
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  font-size: clamp(34px, 5vw, 54px);
  font-weight: 700;
  letter-spacing: -0.03em;
  line-height: 1.16;
  color: #18181b;
}

.landing-hero__line {
  display: inline-flex;
  align-items: center;
  min-height: 1.16em;
}

.type-cursor {
  display: inline-block;
  width: 2px;
  height: 0.92em;
  margin-left: 4px;
  background: #18181b;
  animation: cursorBlink 950ms steps(2, start) infinite;
}

@keyframes cursorBlink {
  0%,
  49% {
    opacity: 1;
  }
  50%,
  100% {
    opacity: 0;
  }
}

.landing-hero__actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 32px;
}

.hero-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 42px;
  padding: 0 22px;
  font-size: 13.5px;
  font-weight: 600;
  text-decoration: none !important;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.hero-btn--primary {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
}

.hero-btn--primary:hover {
  background: #35322d;
}

.hero-btn--secondary {
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
}

.hero-btn--secondary:hover {
  background: var(--paper-sheet-bright, #fcfaf6);
}

.landing-band {
  padding: 72px 0;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.landing-footer {
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.landing-footer__inner {
  max-width: 1120px;
  height: 64px;
  margin: 0 auto;
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  color: #71717a;
}

.landing-footer__brand {
  font-weight: 600;
  color: #52525b;
}

.landing-footer__links {
  display: inline-flex;
  align-items: center;
  gap: 20px;
}

.landing-footer__link {
  color: #52525b;
  text-decoration: none;
  transition: color 140ms ease;
}

.landing-footer__link:hover {
  color: #18181b;
}

@media (max-width: 680px) {
  .landing-hero {
    padding: 52px 0 48px;
  }

  .landing-band {
    padding: 48px 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .type-cursor {
    animation: none;
    opacity: 0;
  }
}
</style>
