<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { ApplicationRecord } from '@/api/content';
import { createApplication, listApplications } from '@/api/content';
import { listDatasets } from '@/api/datasets';
import EmptyState from '@/components/feedback/EmptyState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import GeometricBadge from '@/components/ui/GeometricBadge.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';
import type { BadgeTone } from '@/components/ui/GeometricBadge.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

interface AppTotemChoice {
  icon: AppIconName;
  tone: BadgeTone;
  label: string;
}

const totemChoices: AppTotemChoice[] = [
  { icon: 'cube', tone: 'blue', label: '核心立方' },
  { icon: 'hexagon', tone: 'violet', label: '神经六边' },
  { icon: 'orbit', tone: 'teal', label: '轨道智能' },
  { icon: 'prism', tone: 'amber', label: '棱镜检索' },
  { icon: 'bolt', tone: 'rose', label: '脉冲执行' },
  { icon: 'sparkles', tone: 'green', label: '灵感星核' },
];

const TOTEM_STORAGE_KEY = 'agentflow.ui.app-totems.v1';

function readTotemPrefs(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(TOTEM_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveTotemPref(appId: string, index: number): void {
  try {
    const current = readTotemPrefs();
    current[appId] = index;
    window.localStorage.setItem(TOTEM_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota or private mode issues.
  }
}

const router = useRouter();
const workspace = useWorkspaceStore();
const items = ref<ApplicationRecord[]>([]);
const datasetTotal = ref<number | null>(null);
const total = ref(0);
const page = ref(1);
const search = ref('');
const status = ref<'active' | 'archived'>('active');
const loading = ref(false);
const error = ref('');
const dialogOpen = ref(false);
const submitting = ref(false);
const formError = ref('');
const name = ref('');
const description = ref('');
const selectedTotem = ref(0);
const totemPrefs = ref<Record<string, number>>(readTotemPrefs());

const statusOptions: readonly TactileSelectOption[] = [
  { value: 'active', label: '使用中' },
  { value: 'archived', label: '已归档' },
];

const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? ''),
);
let requestId = 0;

function totemForApp(appId: string): AppTotemChoice {
  const saved = totemPrefs.value[appId];
  if (typeof saved === 'number' && totemChoices[saved]) {
    return totemChoices[saved]!;
  }
  let hash = 0;
  for (let i = 0; i < appId.length; i += 1) {
    hash = (hash * 31 + appId.charCodeAt(i)) >>> 0;
  }
  return totemChoices[hash % totemChoices.length]!;
}

async function load() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestId;
  items.value = [];
  if (!workspaceId) {
    error.value = '请选择一个工作空间。';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const [result, datasetPage] = await Promise.all([
      listApplications(workspaceId, {
        page: page.value,
        pageSize: 12,
        search: search.value,
        status: status.value,
        sortBy: 'updatedAt',
        order: 'desc',
      }),
      listDatasets(workspaceId, 1).catch(() => null),
    ]);
    if (request !== requestId) return;
    items.value = result.items;
    total.value = result.total;
    datasetTotal.value = datasetPage ? datasetPage.total : null;
  } catch {
    if (request === requestId) error.value = '应用列表加载失败，请检查网络后重试。';
  } finally {
    if (request === requestId) loading.value = false;
  }
}

watch(
  () => [workspace.currentWorkspaceId, search.value, status.value, page.value] as const,
  (next, previous, onCleanup) => {
    requestId += 1;
    const debounceSearch = previous === undefined || next[1] !== previous[1];
    const timer = window.setTimeout(() => void load(), debounceSearch && search.value ? 220 : 0);
    onCleanup(() => window.clearTimeout(timer));
  },
  { immediate: true },
);

function openCreate() {
  name.value = '';
  description.value = '';
  selectedTotem.value = 0;
  formError.value = '';
  dialogOpen.value = true;
}

async function submit() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || submitting.value) return;
  if (!name.value.trim()) {
    formError.value = '请输入应用名称。';
    return;
  }
  submitting.value = true;
  formError.value = '';
  try {
    const created = await createApplication(workspaceId, {
      name: name.value.trim(),
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
    });
    if (created?.id) {
      saveTotemPref(created.id, selectedTotem.value);
      totemPrefs.value = { ...totemPrefs.value, [created.id]: selectedTotem.value };
    }
    dialogOpen.value = false;
    page.value = 1;
    await load();
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '创建应用失败，请重试。';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="content-page apps-studio-page">
    <!-- 单行紧凑悬浮工具栏：分段切换 + 搜索胶囊 + 状态下拉 + 右侧主按钮 -->
    <section class="floating-filter-bar" aria-label="应用筛选">
      <div class="floating-filter-bar__controls">
        <nav class="space-switcher" aria-label="智能体与知识切换">
          <RouterLink
            to="/applications"
            class="space-switcher__tab space-switcher__tab--active"
            aria-current="page"
          >
            <AppIcon name="apps" :size="15" />
            <span>AI 应用</span>
          </RouterLink>
          <RouterLink to="/knowledge" class="space-switcher__tab">
            <AppIcon name="knowledge" :size="15" />
            <span>知识库与检索</span>
          </RouterLink>
        </nav>

        <div class="search-capsule">
          <AppIcon name="search" :size="16" class="search-capsule__icon" />
          <input
            v-model="search"
            class="search-capsule__input"
            type="search"
            placeholder="搜索 AI 应用..."
            aria-label="搜索应用"
          />
          <button
            v-if="search"
            type="button"
            class="search-capsule__clear"
            aria-label="清空搜索"
            @click="search = ''"
          >
            <AppIcon name="x" :size="12" />
          </button>
          <span class="search-capsule__count mono" aria-label="匹配应用数量">{{ total }}</span>
        </div>

        <div class="filter-select-wrap">
          <TactileSelect
            :model-value="status"
            :options="statusOptions"
            variant="surface"
            aria-label="应用状态筛选"
            @update:model-value="status = $event as 'active' | 'archived'"
          />
        </div>
      </div>

      <button
        v-if="canWrite"
        class="button button--primary toolbar-primary-btn app-create-btn"
        type="button"
        @click="openCreate"
      >
        <AppIcon name="plus" :size="15" />
        <span>创建 AI 应用</span>
      </button>
    </section>

    <LoadingState v-if="loading" message="正在加载应用…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />
    <EmptyState
      v-else-if="items.length === 0"
      icon="apps"
      title="还没有应用"
      :description="
        search ? '没有找到符合条件的应用。' : '铸造一个 AI 应用卡带，用于组织相关工作流。'
      "
    />

    <div v-else class="application-grid">
      <article v-for="item in items" :key="item.id" class="content-card app-cassette">
        <div class="app-cassette__ridge" aria-hidden="true"><span /><span /><span /></div>
        <div class="content-card__top">
          <GeometricBadge
            :icon="totemForApp(item.id).icon"
            :tone="totemForApp(item.id).tone"
            size="md"
          />
          <span v-if="item.archivedAt" class="status-pill status-pill--muted">已归档</span>
          <span v-else class="status-pill status-pill--active">使用中</span>
        </div>
        <button
          class="content-card__title"
          type="button"
          @click="router.push({ name: 'application-detail', params: { applicationId: item.id } })"
        >
          {{ item.name }}
        </button>
        <p class="content-card__description">{{ item.description || '—' }}</p>

        <!-- 三项横向数据条 -->
        <div class="app-cassette__stats">
          <div class="app-stat-cell">
            <span>工作流</span>
            <strong class="mono">{{ item.workflowCount ?? 0 }}</strong>
          </div>
          <div class="app-stat-cell">
            <span>知识库</span>
            <strong class="mono">{{ datasetTotal ?? '—' }}</strong>
          </div>
          <div class="app-stat-cell">
            <span>最近更新</span>
            <strong class="mono">{{ new Date(item.updatedAt).toLocaleDateString() }}</strong>
          </div>
        </div>

        <!-- 双明确行动出口 -->
        <div class="app-cassette__actions">
          <button
            type="button"
            class="button button--secondary app-action-btn"
            @click="router.push({ path: '/', query: { applicationId: item.id } })"
          >
            <AppIcon name="canvas" :size="14" />
            <span>编排工作流</span>
          </button>
          <button
            type="button"
            class="button button--primary app-action-btn"
            @click="
              router.push({
                name: 'agent-workbench',
                query: {
                  workspaceId: workspace.currentWorkspaceId ?? undefined,
                  applicationId: item.id,
                },
              })
            "
          >
            <span>打开对话测试</span>
            <AppIcon name="arrow-right" :size="14" />
          </button>
        </div>
      </article>
    </div>

    <nav v-if="total > 12" class="pagination" aria-label="应用列表分页">
      <button
        class="button button--secondary"
        type="button"
        :disabled="page <= 1"
        @click="page -= 1"
      >
        上一页
      </button>
      <span class="mono">第 {{ page }} 页</span>
      <button
        class="button button--secondary"
        type="button"
        :disabled="page * 12 >= total"
        @click="page += 1"
      >
        下一页
      </button>
    </nav>

    <dialog
      v-if="dialogOpen"
      open
      class="content-dialog"
      aria-labelledby="application-dialog-title"
    >
      <form class="content-dialog__panel" @submit.prevent="submit">
        <div class="dialog-head">
          <GeometricBadge
            :icon="totemChoices[selectedTotem]?.icon ?? 'cube'"
            :tone="totemChoices[selectedTotem]?.tone ?? 'blue'"
            size="md"
          />
          <div>
            <h2 id="application-dialog-title">铸造 AI 应用</h2>
            <p class="dialog-subtitle">选择专属几何图腾并填写应用基础信息</p>
          </div>
        </div>

        <div class="totem-picker" role="group" aria-label="选择几何图腾">
          <span class="totem-picker__label">几何图腾</span>
          <div class="totem-picker__grid">
            <button
              v-for="(totem, idx) in totemChoices"
              :key="totem.label"
              type="button"
              class="totem-option"
              :class="{ 'totem-option--selected': selectedTotem === idx }"
              :aria-pressed="selectedTotem === idx"
              @click="selectedTotem = idx"
            >
              <GeometricBadge :icon="totem.icon" :tone="totem.tone" size="sm" />
              <span>{{ totem.label }}</span>
            </button>
          </div>
        </div>

        <label class="field-label">
          应用名称
          <input
            v-model="name"
            class="text-input"
            maxlength="160"
            placeholder="例如：企业知识客服智能体"
            required
            autofocus
          />
        </label>
        <label class="field-label">
          描述
          <textarea
            v-model="description"
            class="text-input"
            rows="3"
            maxlength="2000"
            placeholder="简述该 AI 应用的业务目标与能力边界"
          />
        </label>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <div class="dialog-actions">
          <button
            class="button button--secondary"
            type="button"
            :disabled="submitting"
            @click="dialogOpen = false"
          >
            取消
          </button>
          <button class="button button--primary" type="submit" :disabled="submitting">
            {{ submitting ? '铸造中…' : '创建应用' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.compact-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.compact-top-row__left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.studio-hero__lead {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}

.studio-hero__copy h1 {
  margin: 6px 0 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--af-color-text);
}

.studio-hero__copy p {
  margin: 4px 0 0;
  color: var(--af-color-text-muted);
  font-size: 13.5px;
}

.progress-capsule {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 3px 10px;
  border: 1px solid var(--af-color-violet-soft-border);
  border-radius: var(--af-radius-pill);
  background: var(--af-color-violet-soft);
  color: var(--af-color-violet-hover);
  font-size: 11.5px;
  font-weight: 600;
}

.progress-capsule__dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--af-color-violet);
}

.studio-hero__right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.app-cassette {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 24px;
}

.app-cassette__stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--af-color-border);
  border-radius: 13px;
  background: var(--af-color-canvas);
}

.app-stat-cell {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.app-stat-cell span {
  color: var(--af-color-text-subtle);
  font-size: 11px;
  font-weight: 600;
}

.app-stat-cell strong {
  color: var(--af-color-text);
  font-size: 13px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-cassette__actions {
  display: grid;
  grid-template-columns: 1fr 1.15fr;
  gap: 8px;
  margin-top: auto;
  padding-top: 4px;
}

.app-action-btn {
  min-height: 36px;
  padding: 0 10px;
  font-size: 12.5px;
}

.app-cassette__ridge {
  position: absolute;
  top: 9px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  gap: 4px;
}

.app-cassette__ridge span {
  width: 14px;
  height: 3px;
  border-radius: 999px;
  background: var(--af-color-border);
}

.cassette-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-surface-muted);
  color: var(--af-color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
}

.dialog-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.dialog-subtitle {
  margin: 3px 0 0;
  color: var(--af-color-text-muted);
  font-size: 12.5px;
}

.totem-picker {
  display: grid;
  gap: 8px;
}

.totem-picker__label {
  color: var(--af-color-text-muted);
  font-size: 12.5px;
  font-weight: 600;
}

.totem-picker__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.totem-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border: 1.5px solid var(--af-color-border);
  border-bottom-width: 3px;
  border-radius: 13px;
  background: var(--af-color-surface);
  color: var(--af-color-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    transform 160ms var(--af-ease-spring),
    border-color 140ms ease,
    background-color 140ms ease;
}

.totem-option:hover {
  background: var(--af-color-surface-muted);
}

.totem-option--selected {
  border-color: var(--af-color-primary);
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary-hover);
}
</style>
