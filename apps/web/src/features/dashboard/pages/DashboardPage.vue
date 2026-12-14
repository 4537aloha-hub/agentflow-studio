<script setup lang="ts">
import PageHeader from '@/components/common/PageHeader.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import StatCard from '@/components/common/StatCard.vue';
import EmptyState from '@/components/feedback/EmptyState.vue';
import HealthStatusPanel from '@/features/dashboard/components/HealthStatusPanel.vue';
import { getWorkspaceContentSummary } from '@/api/content';
import type { WorkspaceContentSummary } from '@agentflow/shared-types';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useWorkspaceStore } from '@/stores/workspaces';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';

const router = useRouter();
const workspace = useWorkspaceStore();
const summary = ref<WorkspaceContentSummary | null>(null);
const summaryLoading = ref(false);
const summaryError = ref('');
const stats = computed(() => [
  {
    label: 'AI 应用',
    value: summary.value ? String(summary.value.applicationCount) : '暂无数据',
    detail: summary.value ? '当前工作空间' : '工作空间数据暂不可用',
    available: Boolean(summary.value),
  },
  {
    label: '工作流',
    value: summary.value ? String(summary.value.workflowCount) : '暂无数据',
    detail: summary.value ? '当前工作空间' : '工作空间数据暂不可用',
    available: Boolean(summary.value),
  },
  { label: 'Agent 运行', value: '暂无数据', detail: '运行执行引擎尚未开放', available: false },
  { label: '运行成功率', value: '暂无数据', detail: '暂无真实运行数据', available: false },
]);
let summaryRequest = 0;

async function loadSummary() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++summaryRequest;
  summary.value = null;
  if (!workspaceId) {
    summaryError.value = '请选择一个工作空间。';
    return;
  }
  summaryLoading.value = true;
  summaryError.value = '';
  try {
    const result = await getWorkspaceContentSummary(workspaceId);
    if (request === summaryRequest) summary.value = result;
  } catch {
    if (request === summaryRequest) summaryError.value = '工作空间统计加载失败，请重试。';
  } finally {
    if (request === summaryRequest) summaryLoading.value = false;
  }
}
watch(
  () => workspace.currentWorkspaceId,
  () => void loadSummary(),
  { immediate: true },
);

const workflowSteps = [
  { number: '01', title: '创建 AI 应用', stage: '阶段 1C' },
  { number: '02', title: '编排工作流', stage: '阶段 2A–2F' },
  { number: '03', title: '调试执行', stage: '阶段 3A–3E' },
  { number: '04', title: '发布使用', stage: '阶段 6A–6C' },
];

function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
</script>

<template>
  <div class="dashboard-page">
    <PageHeader
      title="工作台"
      description="从这里查看平台状态，并了解 AgentFlow Studio 的开发路径。"
    />

    <section class="welcome-panel" aria-labelledby="welcome-title">
      <div class="welcome-panel__main">
        <span class="welcome-panel__eyebrow">DEVELOPER WORKSPACE</span>
        <h2 id="welcome-title">AgentFlow Studio</h2>
        <p>面向 AI 应用开发的可视化工作台。逐步构建应用管理、工作流编排、调试和发布能力。</p>
        <div class="welcome-panel__actions">
          <button
            class="button button--primary"
            type="button"
            @click="scrollToSection('quick-start')"
          >
            了解开发流程
            <span aria-hidden="true">→</span>
          </button>
          <span class="welcome-panel__phase">
            当前阶段 <el-tag type="info" effect="plain">1C · 应用与工作流管理</el-tag>
          </span>
        </div>
      </div>
      <div class="welcome-panel__aside" aria-label="平台能力按阶段逐步开放">
        <div class="welcome-panel__aside-label">平台建设进度</div>
        <div class="build-progress" aria-hidden="true">
          <span class="build-progress__step build-progress__step--done" />
          <span class="build-progress__line build-progress__line--done" />
          <span class="build-progress__step build-progress__step--current" />
          <span class="build-progress__line" />
          <span class="build-progress__step" />
          <span class="build-progress__line" />
          <span class="build-progress__step" />
        </div>
        <div class="welcome-panel__aside-caption">工程基础已就绪 · 平台基础能力建设中</div>
      </div>
    </section>

    <section class="dashboard-section" aria-labelledby="overview-title">
      <div class="dashboard-section__heading">
        <div>
          <h2 id="overview-title">平台概览</h2>
          <p>数据范围：当前工作空间。</p>
        </div>
        <span class="section-note">{{
          summaryLoading ? '正在更新' : summaryError ? '加载失败' : '实时数据'
        }}</span>
      </div>
      <ErrorState v-if="summaryError" :description="summaryError" @retry="loadSummary" />
      <LoadingState v-else-if="summaryLoading" message="正在加载工作空间概览…" />
      <div class="stats-grid">
        <StatCard
          v-for="(stat, index) in stats"
          :key="stat.label"
          :label="stat.label"
          :value="stat.value"
          :detail="stat.detail"
          :available="stat.available"
          :index="`0${index + 1}`"
        />
      </div>
    </section>

    <div class="dashboard-grid">
      <SectionCard title="最近工作流" description="当前工作空间最近更新的工作流">
        <LoadingState v-if="summaryLoading" message="正在加载…" />
        <EmptyState
          v-else-if="!summaryError && summary?.recentWorkflows.length === 0"
          compact
          title="还没有工作流"
          description="创建工作流后，它会出现在这里。"
        />
        <div v-else-if="summary?.recentWorkflows.length" class="dashboard-recent-list">
          <button
            v-for="flow in summary.recentWorkflows"
            :key="flow.id"
            class="dashboard-recent-item"
            type="button"
            @click="router.push({ name: 'workflow-detail', params: { workflowId: flow.id } })"
          >
            <span class="dashboard-recent-item__mark">流</span
            ><span class="dashboard-recent-item__copy"
              ><strong>{{ flow.name }}</strong
              ><small>{{ flow.application.name }}</small></span
            ><span class="dashboard-recent-item__date">{{
              new Date(flow.updatedAt).toLocaleDateString()
            }}</span>
          </button>
        </div>
        <ErrorState v-else-if="summaryError" :description="summaryError" @retry="loadSummary" />
        <div v-if="summary" class="dashboard-section-link">
          <button class="text-link" type="button" @click="router.push({ name: 'workflows' })">
            查看全部工作流 →
          </button>
        </div>
      </SectionCard>
      <HealthStatusPanel />
    </div>

    <SectionCard
      title="快速开始"
      description="平台主要开发流程会按阶段开放，当前步骤仅用于说明，不会触发未实现的操作。"
    >
      <div id="quick-start" class="quick-start-list">
        <article v-for="step in workflowSteps" :key="step.number" class="quick-step">
          <span class="quick-step__number">{{ step.number }}</span>
          <div class="quick-step__copy">
            <h3>{{ step.title }}</h3>
            <span>{{ step.stage }}</span>
          </div>
          <span class="quick-step__status">待开放</span>
        </article>
      </div>
      <p class="quick-start-note">
        认证、工作空间、应用和工作流管理已接入；画布编排与执行能力按后续阶段开放。
      </p>
    </SectionCard>
  </div>
</template>
