<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type {
  DatasetRecord,
  DatasetSearchResult,
  DocumentChunkPage,
  DocumentRecord,
  UploadPolicy,
} from '@/api/datasets';
import {
  createDataset,
  deleteDataset,
  deleteDocument,
  downloadDocument,
  getDataset,
  getUploadPolicy,
  listDocumentChunks,
  listDatasets,
  listDocuments,
  searchDataset,
  startDocumentIndex,
  uploadDocument,
} from '@/api/datasets';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { datasetListCache, useDelayedLoading } from '@/stores/workspace-list-cache';
import GeometricBadge from '@/components/ui/GeometricBadge.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useWorkspaceStore } from '@/stores/workspaces';
import { ApiError } from '@/api/http';

interface UploadTask {
  key: string;
  file: File;
  name: string;
  percent: number | null;
  state: 'uploading' | 'failed' | 'completed';
  error: string;
  retryDocumentId?: string;
}

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const { confirm } = useConfirm();

const datasets = ref<DatasetRecord[]>([]);
const datasetWorkflowRefs = ref<Record<string, number>>({});
const datasetSearch = ref('');
const datasetReadiness = ref<'all' | 'ready' | 'empty'>('all');
const datasetReadinessOptions: readonly TactileSelectOption[] = [
  { value: 'all', label: '全部状态' },
  { value: 'ready', label: '已就绪' },
  { value: 'empty', label: '待上传' },
];

const filteredDatasets = computed(() => {
  const keyword = datasetSearch.value.trim().toLowerCase();
  return datasets.value.filter((item) => {
    if (datasetReadiness.value === 'ready' && item.documentCount <= 0) return false;
    if (datasetReadiness.value === 'empty' && item.documentCount > 0) return false;
    if (!keyword) return true;
    return (
      item.name.toLowerCase().includes(keyword) ||
      (item.description ?? '').toLowerCase().includes(keyword)
    );
  });
});

const documents = ref<DocumentRecord[]>([]);
const selectedDataset = ref<DatasetRecord | null>(null);
const uploadPolicy = ref<UploadPolicy | null>(null);
const loading = ref(false);
const hasLoaded = ref(false);
const delayedLoader = useDelayedLoading(150);
const error = ref('');

const datasetDialog = ref(false);
const editingDataset = ref<DatasetRecord | null>(null);
const datasetName = ref('');
const datasetDescription = ref('');
const datasetNameError = ref('');
const submitting = ref(false);

const uploadInput = ref<HTMLInputElement | null>(null);
const uploadPickerOpen = ref(false);
const dragOver = ref(false);

const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? ''),
);
const datasetId = computed(() =>
  typeof route.params.datasetId === 'string' ? route.params.datasetId : '',
);

const tasks = ref<UploadTask[]>([]);
const retryInput = ref<HTMLInputElement | null>(null);
const retryDocumentId = ref<string | null>(null);
const indexingIds = ref<string[]>([]);

const chunkDialog = ref(false);
const chunkDocument = ref<DocumentRecord | null>(null);
const chunkPage = ref<DocumentChunkPage | null>(null);
const chunkPageNumber = ref(1);

const searchInputRef = ref<HTMLTextAreaElement | null>(null);
const searchQuery = ref('');
const searchTopK = ref('5');
const topKOptions: readonly TactileSelectOption[] = [
  { value: '3', label: 'Top K: 3' },
  { value: '5', label: 'Top K: 5' },
  { value: '10', label: 'Top K: 10' },
];
const searchResults = ref<DatasetSearchResult[]>([]);
const searchNotice = ref('');
const searching = ref(false);

let indexPollTimer: number | undefined;
let requestSequence = 0;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtBadge(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'PDF';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'MD';
  if (lower.endsWith('.txt')) return 'TXT';
  return 'DOC';
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    uploading: '上传中',
    pending: '待开始索引',
    processing: '处理中',
    deleting: '删除中',
    ready: '待开始索引',
    not_started: '待索引',
    queued: '排队中',
    parsing: '解析中',
    chunking: '分块中',
    embedding: '向量化中',
    indexing: '索引中',
    completed: '已索引',
    failed: '处理失败',
  };
  return labels[status] ?? status;
}

function isIndexActive(status: string): boolean {
  return ['queued', 'parsing', 'chunking', 'embedding', 'indexing'].includes(status);
}

async function load() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestSequence;
  if (!workspaceId) {
    datasets.value = [];
    documents.value = [];
    hasLoaded.value = false;
    loading.value = false;
    delayedLoader.stop();
    error.value = '请选择一个工作空间。';
    return;
  }
  const cached = !datasetId.value ? datasetListCache.get(workspaceId) : undefined;
  if (cached) {
    datasets.value = cached.items as DatasetRecord[];
    hasLoaded.value = true;
    loading.value = false;
    delayedLoader.stop();
  } else if (!hasLoaded.value) {
    loading.value = true;
    delayedLoader.start();
  }
  error.value = '';
  try {
    const page = await listDatasets(workspaceId);
    if (request !== requestSequence) return;
    datasets.value = page.items;
    datasetListCache.set(workspaceId, page.items, page.total);
    hasLoaded.value = true;
    const counts: Record<string, number> = {};
    for (const dataset of page.items) {
      counts[dataset.id] =
        typeof dataset.workflowRefCount === 'number' ? dataset.workflowRefCount : 0;
    }
    datasetWorkflowRefs.value = counts;
    if (!datasetId.value) {
      selectedDataset.value = null;
      documents.value = [];
      uploadPolicy.value = null;
      return;
    }
    const [detail, files, policy] = await Promise.all([
      getDataset(workspaceId, datasetId.value),
      listDocuments(workspaceId, datasetId.value),
      getUploadPolicy(workspaceId, datasetId.value),
    ]);
    if (request !== requestSequence) return;
    selectedDataset.value = detail;
    documents.value = files.items;
    uploadPolicy.value = policy;

    if (route.query.focus === 'recall') {
      await nextTick();
      searchInputRef.value?.focus();
    }
  } catch (cause) {
    if (request === requestSequence) {
      if (cause instanceof ApiError && cause.status === 404 && cause.code === 'DATASET_NOT_FOUND') {
        showToast('知识库不存在或已删除，已返回知识库列表。', 'error');
        await router.replace({ name: 'knowledge-list' });
        return;
      }
      error.value = cause instanceof Error ? cause.message : '知识库加载失败。';
    }
  } finally {
    if (request === requestSequence) {
      loading.value = false;
      delayedLoader.stop();
    }
  }
}

watch(
  () => documents.value.some((document) => isIndexActive(document.indexStatus)),
  (active) => {
    if (!active && indexPollTimer !== undefined) {
      window.clearInterval(indexPollTimer);
      indexPollTimer = undefined;
      return;
    }
    if (active && indexPollTimer === undefined) {
      indexPollTimer = window.setInterval(() => {
        const workspaceId = workspace.currentWorkspaceId;
        const currentDatasetId = datasetId.value;
        if (!workspaceId || !currentDatasetId) return;
        void listDocuments(workspaceId, currentDatasetId)
          .then((page) => {
            if (
              workspace.currentWorkspaceId === workspaceId &&
              datasetId.value === currentDatasetId
            ) {
              documents.value = page.items;
            }
          })
          .catch(() => undefined);
      }, 1_500);
    }
  },
);

onUnmounted(() => {
  if (indexPollTimer !== undefined) window.clearInterval(indexPollTimer);
});

watch(
  () => [workspace.currentWorkspaceId, datasetId.value] as const,
  () => {
    tasks.value = [];
    searchResults.value = [];
    searchNotice.value = '';
    void load();
  },
  { immediate: true },
);

function openCreate(preset?: { name: string; description: string }) {
  editingDataset.value = null;
  datasetName.value = preset?.name ?? '';
  datasetDescription.value = preset?.description ?? '';
  datasetNameError.value = '';
  datasetDialog.value = true;
}

function openEditDataset(dataset: DatasetRecord) {
  editingDataset.value = dataset;
  datasetName.value = dataset.name;
  datasetDescription.value = dataset.description ?? '';
  datasetNameError.value = '';
  datasetDialog.value = true;
}

function closeDatasetDialog() {
  datasetDialog.value = false;
  editingDataset.value = null;
  datasetName.value = '';
  datasetDescription.value = '';
  datasetNameError.value = '';
}

function clearDatasetFilters() {
  datasetSearch.value = '';
  datasetReadiness.value = 'all';
}

async function submitDataset() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || submitting.value) return;
  if (!datasetName.value.trim()) {
    datasetNameError.value = '请输入知识库名称';
    return;
  }
  if (editingDataset.value) {
    datasetDialog.value = false;
    datasetNameError.value = '';
    ElMessage.info('当前服务端暂未开放修改知识库名称与简介接口。');
    return;
  }
  submitting.value = true;
  datasetNameError.value = '';
  try {
    const dataset = await createDataset(
      workspaceId,
      datasetName.value.trim(),
      datasetDescription.value.trim(),
    );
    datasetDialog.value = false;
    await router.push({ name: 'knowledge-detail', params: { datasetId: dataset.id } });
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 409) {
      datasetNameError.value = cause.message || '工作空间中已存在同名知识库';
      return;
    }
    ElMessage.error(cause instanceof Error ? cause.message : '创建知识库失败。');
  } finally {
    submitting.value = false;
  }
}

async function handleDeleteDataset(dataset: DatasetRecord) {
  if (!canWrite.value) return;
  const references =
    dataset.workflowReferences && dataset.workflowReferences.length
      ? dataset.workflowReferences
      : [];
  const refCount =
    typeof dataset.workflowRefCount === 'number' ? dataset.workflowRefCount : references.length;

  if (refCount > 0 || references.length) {
    const names = references.map((item) => item.name).filter(Boolean);
    const suffix = names.length
      ? `引用工作流：${names.join('、')}`
      : '请先解除画布中的知识检索节点引用后再删除。';
    const firstReference = references[0];
    await confirm({
      title: '知识库正在被引用',
      message: `知识库「${dataset.name}」正被 ${refCount} 个工作流引用。${suffix ? ` ${suffix}` : ''}`,
      confirmText: firstReference ? '进入画布' : '知道了',
      cancelText: '稍后处理',
      type: 'warning',
      onConfirm: firstReference
        ? () => {
            void router.push({
              name: 'workflow-editor',
              params: { workflowId: firstReference.id },
            });
            return true;
          }
        : () => true,
    });
    return;
  }

  const ok = await confirm({
    title: '删除知识库',
    message:
      dataset.documentCount > 0
        ? `知识库「${dataset.name}」包含 ${dataset.documentCount} 份文档。确定删除后，这些文档将从工作空间列表中隐藏吗？`
        : `确定删除知识库「${dataset.name}」吗？删除后将从工作空间中移除。`,
    confirmText: '确认删除',
    cancelText: '取消',
    type: 'danger',
    onConfirm: async () => {
      const workspaceId = workspace.currentWorkspaceId;
      if (!workspaceId) return false;
      try {
        await deleteDataset(workspaceId, dataset.id);
        datasets.value = datasets.value.filter((item) => item.id !== dataset.id);
        datasetListCache.set(workspaceId, datasets.value, datasets.value.length);
        showToast(`已删除「${dataset.name}」`);
        if (datasetId.value === dataset.id) {
          await router.replace({ name: 'knowledge-list' });
        }
        return true;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 409) {
          const details = cause.details as
            { refCount?: number; references?: Array<{ id: string; name: string }> } | undefined;
          const fallbackRefs = details?.references ?? [];
          const fallbackCount = details?.refCount ?? fallbackRefs.length;
          if (fallbackCount > 0) {
            const names = fallbackRefs.map((item) => item.name).filter(Boolean);
            const first = fallbackRefs[0];
            await confirm({
              title: '知识库正在被引用',
              message: `该知识库正被 ${fallbackCount} 个工作流引用。${names.length ? `引用工作流：${names.join('、')}` : '请先解除画布中的引用。'}`,
              confirmText: first ? '进入画布' : '知道了',
              cancelText: '稍后处理',
              type: 'warning',
              onConfirm: first
                ? () => {
                    void router.push({ name: 'workflow-editor', params: { workflowId: first.id } });
                    return true;
                  }
                : () => true,
            });
          } else {
            showToast(cause.message || '删除知识库失败，请稍后重试。', 'error');
          }
        } else {
          showToast(
            cause instanceof ApiError ? cause.message : '删除知识库失败，请稍后重试。',
            'error',
          );
        }
        return false;
      }
    },
  });
  void ok;
}

function goDatasetDetail(id: string, focusRecall = false) {
  void router.push({
    name: 'knowledge-detail',
    params: { datasetId: id },
    ...(focusRecall ? { query: { focus: 'recall' } } : {}),
  });
}

function newTask(file: File, retryDocumentId?: string): UploadTask {
  return {
    key: crypto.randomUUID(),
    file,
    name: file.name,
    percent: 0,
    state: 'uploading',
    error: '',
    ...(retryDocumentId ? { retryDocumentId } : {}),
  };
}

async function sendTask(task: UploadTask) {
  const workspaceId = workspace.currentWorkspaceId;
  const dataset = selectedDataset.value;
  if (!workspaceId || !dataset || !canWrite.value) return;
  task.state = 'uploading';
  task.percent = 0;
  task.error = '';
  try {
    const result = await uploadDocument(
      workspaceId,
      dataset.id,
      task.file,
      task.key,
      (progress) => (task.percent = progress.percent),
      task.retryDocumentId,
    );
    task.percent = 100;
    task.retryDocumentId = result.id;
    task.state = 'completed';
    await load();
    ElMessage.success(`${task.name} 上传成功，可以开始索引。`);
  } catch (cause) {
    task.state = 'failed';
    task.error = cause instanceof Error ? cause.message : '上传失败。';
    ElMessage.error(task.error);
    await load();
  }
}

async function indexDocument(document: DocumentRecord) {
  const workspaceId = workspace.currentWorkspaceId;
  const dataset = selectedDataset.value;
  if (!workspaceId || !dataset || !canWrite.value || indexingIds.value.includes(document.id))
    return;
  indexingIds.value.push(document.id);
  try {
    await startDocumentIndex(workspaceId, dataset.id, document.id);
    ElMessage.success('文档索引任务已提交。');
    await load();
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '启动文档索引失败。');
  } finally {
    indexingIds.value = indexingIds.value.filter((id) => id !== document.id);
  }
}

async function openChunks(document: DocumentRecord, page = 1) {
  const workspaceId = workspace.currentWorkspaceId;
  const dataset = selectedDataset.value;
  if (!workspaceId || !dataset || !document.latestIndex) return;
  chunkDocument.value = document;
  chunkDialog.value = true;
  chunkPageNumber.value = page;
  try {
    chunkPage.value = await listDocumentChunks(
      workspaceId,
      dataset.id,
      document.id,
      page,
      document.latestIndex.id,
    );
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '加载文本分块失败。');
  }
}

async function runSearch() {
  const workspaceId = workspace.currentWorkspaceId;
  const dataset = selectedDataset.value;
  if (!workspaceId || !dataset || !searchQuery.value.trim() || searching.value) return;
  searching.value = true;
  searchResults.value = [];
  searchNotice.value = '';
  try {
    const result = await searchDataset(
      workspaceId,
      dataset.id,
      searchQuery.value.trim(),
      Number(searchTopK.value) || 5,
    );
    searchResults.value = [...result.items].sort((a, b) => b.similarityScore - a.similarityScore);
    searchNotice.value = result.notice;
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '测试检索失败。');
  } finally {
    searching.value = false;
  }
}

function enqueueFiles(selected: File[]) {
  if (!selected.length || !canWrite.value) return;
  const added = selected.map((file) => newTask(file));
  tasks.value.push(...added);
  void added.forEach((task) => void sendTask(task));
}

function selectFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = Array.from(input.files ?? []);
  uploadPickerOpen.value = false;
  input.value = '';
  enqueueFiles(selected);
}

function handleDropFiles(event: DragEvent) {
  dragOver.value = false;
  if (!canWrite.value) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  enqueueFiles(files);
}

function openFilePicker() {
  const input = uploadInput.value;
  if (!input || uploadPickerOpen.value) return;
  input.value = '';
  uploadPickerOpen.value = true;
  try {
    input.click();
  } catch {
    uploadPickerOpen.value = false;
  }
}

function cancelFileSelection() {
  uploadPickerOpen.value = false;
  if (uploadInput.value) uploadInput.value.value = '';
}

async function retry(task: UploadTask) {
  if (task.state !== 'failed') return;
  await sendTask(task);
}

function dismissTask(key: string) {
  tasks.value = tasks.value.filter((t) => t.key !== key);
}

function chooseDocumentRetry(documentId: string) {
  retryDocumentId.value = documentId;
  if (retryInput.value) retryInput.value.value = '';
  retryInput.value?.click();
}

function cancelDocumentRetry() {
  retryDocumentId.value = null;
  if (retryInput.value) retryInput.value.value = '';
}

async function retryDocumentUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const documentId = retryDocumentId.value;
  retryDocumentId.value = null;
  if (!file || !documentId) return;
  const document = documents.value.find((item) => item.id === documentId);
  if (!document || file.name !== document.name) {
    ElMessage.error('请选择名称与失败记录一致的原文件。');
    return;
  }
  const task = newTask(file, documentId);
  tasks.value.push(task);
  await sendTask(task);
}

async function download(document: DocumentRecord) {
  const workspaceId = workspace.currentWorkspaceId;
  const dataset = selectedDataset.value;
  if (!workspaceId || !dataset) return;
  try {
    const file = await downloadDocument(workspaceId, dataset.id, document.id);
    const href = URL.createObjectURL(file.blob);
    const anchor = window.document.createElement('a');
    anchor.href = href;
    anchor.download = file.filename || document.name;
    anchor.click();
    URL.revokeObjectURL(href);
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '文件下载失败。');
  }
}

async function remove(document: DocumentRecord) {
  const workspaceId = workspace.currentWorkspaceId;
  const dataset = selectedDataset.value;
  if (!workspaceId || !dataset || !canWrite.value) return;
  const ok = await confirm({
    title: '删除文档',
    message: `确定删除「${document.name}」及其原始文件吗？删除后对应的向量分块也将一并清除。`,
    confirmText: '确认删除',
    cancelText: '取消',
    type: 'danger',
  });
  if (!ok) return;
  try {
    await deleteDocument(workspaceId, dataset.id, document.id);
    ElMessage.success('文档已删除。');
    await load();
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '删除失败。');
  }
}

const actionToast = ref<{ id: number; message: string; tone: 'success' | 'error' | 'info' } | null>(
  null,
);
let toastTimer: number | undefined;
let toastId = 0;

function showToast(message: string, tone: 'success' | 'error' | 'info' = 'success') {
  actionToast.value = { id: ++toastId, message, tone };
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => {
      actionToast.value = null;
    },
    tone === 'error' ? 3500 : 2500,
  );
}
</script>

<template>
  <div class="content-page knowledge-page">
    <!-- 列表页：单行紧凑悬浮筛选栏（仅在确认有数据或处于筛选态时渲染，消除闪跳） -->
    <section
      v-if="
        !datasetId &&
        hasLoaded &&
        !error &&
        (datasets.length > 0 || datasetSearch || datasetReadiness !== 'all')
      "
      class="floating-filter-bar"
      aria-label="知识库筛选"
    >
      <div class="floating-filter-bar__controls">
        <div class="search-capsule">
          <AppIcon name="search" :size="16" class="search-capsule__icon" />
          <input
            v-model="datasetSearch"
            class="search-capsule__input"
            type="search"
            placeholder="搜索知识库..."
            aria-label="搜索知识库"
          />
          <button
            v-if="datasetSearch"
            type="button"
            class="search-capsule__clear"
            aria-label="清空搜索"
            @click="datasetSearch = ''"
          >
            <AppIcon name="x" :size="12" />
          </button>
          <span class="search-capsule__count mono" aria-label="匹配知识库数量">{{
            filteredDatasets.length
          }}</span>
        </div>

        <div class="filter-select-wrap">
          <TactileSelect
            :model-value="datasetReadiness"
            :options="datasetReadinessOptions"
            variant="surface"
            aria-label="按知识库状态筛选"
            @update:model-value="datasetReadiness = $event as 'all' | 'ready' | 'empty'"
          />
        </div>
      </div>

      <button
        v-if="canWrite"
        class="button button--primary toolbar-primary-btn"
        type="button"
        @click="openCreate()"
      >
        <AppIcon name="plus" :size="15" />
        <span>创建知识库</span>
      </button>
    </section>

    <!-- 详情页：清爽上下文页头 -->
    <header v-else-if="datasetId" class="detail-header" aria-label="知识库详情操作栏">
      <div class="detail-header__left">
        <span class="torn-btn-wrap">
          <button
            class="back-pill torn-btn"
            type="button"
            @click="router.push({ name: 'knowledge-list' })"
          >
            <AppIcon name="arrow-left" :size="15" />
            <span>全部知识库</span>
          </button>
        </span>
      </div>

      <div class="detail-header__right">
        <button
          v-if="canWrite && selectedDataset"
          type="button"
          class="header-icon-btn"
          title="编辑知识库"
          aria-label="编辑知识库"
          @click="openEditDataset(selectedDataset)"
        >
          <AppIcon name="edit" :size="15" />
        </button>
        <button
          v-if="canWrite && selectedDataset"
          type="button"
          class="header-icon-btn is-danger"
          title="删除知识库"
          aria-label="删除知识库"
          @click="handleDeleteDataset(selectedDataset)"
        >
          <AppIcon name="trash" :size="15" />
        </button>
        <button
          v-if="canWrite && documents.length > 0"
          class="button button--primary knowledge-upload-trigger"
          type="button"
          :disabled="uploadPickerOpen"
          @click="openFilePicker"
        >
          <AppIcon name="upload" :size="14" />
          <span>上传文件</span>
        </button>
        <input
          v-if="canWrite"
          ref="uploadInput"
          class="knowledge-upload-input"
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          multiple
          @change="selectFiles"
          @cancel="cancelFileSelection"
        />
        <input
          v-if="canWrite"
          ref="retryInput"
          class="knowledge-retry-input"
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          @change="retryDocumentUpload"
          @cancel="cancelDocumentRetry"
        />
      </div>
    </header>

    <div v-if="!hasLoaded && !error" class="kb-boot-gate">
      <LoadingState v-if="delayedLoader.visible.value" message="正在加载知识库…" />
    </div>
    <ErrorState v-else-if="error && !hasLoaded" :description="error" @retry="load" />

    <!-- 一、知识库列表页（三列 Bento 网格） -->
    <template v-else-if="!datasetId">
      <div v-if="filteredDatasets.length === 0">
        <!-- 筛选 / 搜索无结果态（无框平铺在点阵画布上） -->
        <section v-if="datasetSearch || datasetReadiness !== 'all'" class="kb-filter-empty">
          <span class="kb-filter-empty__badge" aria-hidden="true">
            <AppIcon name="search" :size="20" />
          </span>
          <p class="kb-filter-empty__title">没有找到匹配的知识库</p>
          <p class="kb-filter-empty__hint">试试更换关键词，或重置筛选条件</p>
          <button type="button" class="kb-filter-empty__btn" @click="clearDatasetFilters">
            清空筛选
          </button>
        </section>

        <!-- 真 0 条数据：开放式 3 列 Bento 引导区（与工作室空态保持一致基准线） -->
        <section v-else class="kb-bento-empty">
          <h2 class="kb-bento-empty__title">从这里建立你的第一个知识库</h2>
          <p class="kb-bento-empty__desc">选一个常见场景直接创建，上传文档后即可在画布中检索引用</p>

          <div class="kb-bento-empty__grid">
            <button type="button" class="kb-tpl-card" :disabled="!canWrite" @click="openCreate()">
              <div class="kb-tpl-card__top">
                <span class="kb-tpl-card__badge is-blank" aria-hidden="true">
                  <AppIcon name="knowledge" :size="20" />
                </span>
              </div>
              <strong class="kb-tpl-card__title">空白知识库</strong>
              <span class="kb-tpl-card__desc">从零建立并自由上传资料</span>
              <div class="kb-tpl-chain is-blank">+ 自定义名称与描述</div>
            </button>

            <button
              type="button"
              class="kb-tpl-card is-recommended"
              :disabled="!canWrite"
              @click="
                openCreate({
                  name: '产品问答库',
                  description: '汇总产品手册与常见问题，供 Agent 检索回答',
                })
              "
            >
              <div class="kb-tpl-card__top">
                <span class="kb-tpl-card__badge is-faq" aria-hidden="true">
                  <AppIcon name="template" :size="20" />
                </span>
                <span class="kb-tpl-card__pill">推荐</span>
              </div>
              <strong class="kb-tpl-card__title">问答与手册</strong>
              <span class="kb-tpl-card__desc">FAQ、产品手册与帮助文档</span>
              <div class="kb-tpl-chain">
                <span class="kb-dot is-emerald" />上传
                <span class="kb-sep">›</span>
                <span class="kb-dot is-violet" />切片
                <span class="kb-sep">›</span>
                <span class="kb-dot is-rose" />检索
              </div>
            </button>

            <button
              type="button"
              class="kb-tpl-card"
              :disabled="!canWrite"
              @click="
                openCreate({
                  name: '团队规范库',
                  description: '沉淀内部流程与参考资料',
                })
              "
            >
              <div class="kb-tpl-card__top">
                <span class="kb-tpl-card__badge is-doc" aria-hidden="true">
                  <AppIcon name="layers" :size="20" />
                </span>
              </div>
              <strong class="kb-tpl-card__title">项目与规范</strong>
              <span class="kb-tpl-card__desc">制度流程与内部参考文档</span>
              <div class="kb-tpl-chain">
                <span class="kb-dot is-emerald" />PDF
                <span class="kb-sep">·</span>
                <span class="kb-dot is-teal" />Markdown
                <span class="kb-sep">·</span>
                <span class="kb-dot is-violet" />TXT
              </div>
            </button>
          </div>
        </section>
      </div>

      <div v-else class="knowledge-grid">
        <div
          v-for="dataset in filteredDatasets"
          :key="dataset.id"
          class="kb-card-shell torn-card-wrap torn-card-wrap--interactive"
        >
          <article class="kb-card torn-card" @click="goDatasetDetail(dataset.id)">
            <div class="kb-card__head">
              <span class="kb-card-layer-icon" aria-hidden="true">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 20 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M10 3L17 6.8L10 10.6L3 6.8L10 3Z"
                    stroke="currentColor"
                    stroke-width="1.65"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M3 10.5L10 14.3L17 10.5"
                    stroke="currentColor"
                    stroke-width="1.65"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <path
                    d="M3 14L10 17.8L17 14"
                    stroke="currentColor"
                    stroke-width="1.65"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              <div class="kb-card__identity">
                <strong class="kb-card__title">{{ dataset.name }}</strong>
              </div>
              <span
                class="kb-status-pill"
                :class="dataset.documentCount > 0 ? 'is-ready' : 'is-empty'"
              >
                {{ dataset.documentCount > 0 ? '已就绪' : '待上传' }}
              </span>
            </div>

            <div class="kb-card__body">
              <p v-if="dataset.description" class="kb-card__desc">{{ dataset.description }}</p>
              <div class="kb-card__stats">
                <span class="stat-tag">{{ dataset.documentCount }} 份文档</span>
                <span class="stat-tag">被 {{ dataset.workflowRefCount ?? 0 }} 个工作流引用</span>
              </div>
            </div>

            <footer class="kb-card__foot" @click.stop>
              <div class="kb-card__foot-left">
                <button type="button" class="kb-btn-manage" @click="goDatasetDetail(dataset.id)">
                  管理文档
                </button>
                <button
                  v-if="dataset.documentCount > 0"
                  type="button"
                  class="kb-btn-recall"
                  @click="goDatasetDetail(dataset.id, true)"
                >
                  <AppIcon name="search" :size="13" />
                  <span>召回测试</span>
                </button>
              </div>
              <div v-if="canWrite" class="kb-card__foot-right">
                <button
                  type="button"
                  class="kb-icon-btn"
                  title="编辑知识库"
                  aria-label="编辑知识库"
                  @click="openEditDataset(dataset)"
                >
                  <AppIcon name="edit" :size="14" />
                </button>
                <button
                  type="button"
                  class="kb-icon-btn is-danger"
                  title="删除知识库"
                  aria-label="删除知识库"
                  @click="handleDeleteDataset(dataset)"
                >
                  <AppIcon name="trash" :size="14" />
                </button>
              </div>
            </footer>
          </article>
        </div>
      </div>
    </template>

    <!-- 二、知识库详情页（左文档上传 + 右召回测试工作台） -->
    <template v-else-if="selectedDataset">
      <div class="detail-workspace">
        <!-- 左侧主区：统一「文档与上传」手撕档案纸卡片 -->
        <div class="doc-panel-wrap torn-wrapper">
          <section
            class="doc-panel torn-card"
            :class="{ 'is-drag-over': dragOver }"
            aria-label="文档列表"
            @dragover.prevent="dragOver = true"
            @dragleave.prevent="dragOver = false"
            @drop.prevent="handleDropFiles"
          >
            <div class="doc-panel__head">
              <div class="doc-panel__title">
                <h2>文档列表</h2>
                <span class="doc-count mono">{{ documents.length }}</span>
              </div>
              <button
                v-if="canWrite && documents.length > 0"
                type="button"
                class="mini-drop-trigger"
                :disabled="uploadPickerOpen"
                @click="openFilePicker"
              >
                <AppIcon name="upload" :size="13" />
                <span>拖拽或点击上传</span>
              </button>
            </div>

            <!-- 按需出现的轻量上传进度条 -->
            <div v-if="tasks.length > 0" class="task-stack" aria-label="上传进度">
              <div v-for="task in tasks" :key="task.key" class="task-row">
                <div class="task-row__info">
                  <span class="task-row__name">{{ task.name }}</span>
                  <span class="task-row__size mono">{{ formatSize(task.file.size) }}</span>
                </div>
                <div v-if="task.state === 'uploading'" class="task-row__progress">
                  <div class="progress-track">
                    <div class="progress-fill" :style="{ width: `${task.percent ?? 0}%` }" />
                  </div>
                  <span class="mono task-row__pct">{{ task.percent ?? 0 }}%</span>
                </div>
                <div v-else-if="task.state === 'completed'" class="task-row__done">
                  <span class="task-badge-ok">上传成功</span>
                  <button
                    type="button"
                    class="task-dismiss"
                    aria-label="关闭提示"
                    @click="dismissTask(task.key)"
                  >
                    <AppIcon name="x" :size="12" />
                  </button>
                </div>
                <div v-else class="task-row__fail">
                  <span class="task-badge-err">{{ task.error }}</span>
                  <button type="button" class="task-retry-btn" @click="retry(task)">重试</button>
                </div>
              </div>
            </div>

            <!-- 0 文档空态 = 可直接拖拽上传的大圆角温柔投放区 -->
            <button
              v-if="documents.length === 0"
              type="button"
              class="dropzone-empty knowledge-upload-trigger"
              :disabled="!canWrite || uploadPickerOpen"
              @click="canWrite && openFilePicker()"
            >
              <div class="dropzone-empty__badge">
                <AppIcon name="upload" :size="22" />
              </div>
              <p class="dropzone-empty__title">点击或拖拽文件到这里上传</p>
              <p class="dropzone-empty__sub">
                支持 PDF、TXT、Markdown · 上限
                {{ uploadPolicy ? formatSize(uploadPolicy.maxFileSizeBytes) : '10 MB' }}
              </p>
            </button>

            <!-- 有文档态：简洁卡片行 -->
            <div v-else class="doc-list">
              <article v-for="document in documents" :key="document.id" class="knowledge-document">
                <div class="doc-item__left">
                  <span class="doc-ext-badge mono">{{ fileExtBadge(document.name) }}</span>
                  <div class="doc-item__meta">
                    <div class="doc-item__name-row">
                      <strong class="doc-item__name">{{ document.name }}</strong>
                      <span class="doc-status-pill" :class="`is-${document.indexStatus}`">
                        {{ statusLabel(document.indexStatus) }}
                      </span>
                    </div>
                    <div class="doc-item__sub mono">
                      <span>{{ formatSize(document.fileSize) }}</span>
                      <template v-if="document.latestIndex">
                        <span>·</span>
                        <span>{{ document.latestIndex.chunkCount }} 切片</span>
                      </template>
                      <span v-if="document.errorMessage" class="doc-err-inline">
                        · {{ document.errorMessage }}
                      </span>
                    </div>
                  </div>
                </div>

                <div class="doc-item__actions knowledge-document__actions">
                  <button
                    v-if="canWrite && document.canStartIndex"
                    class="doc-action-pill is-primary"
                    type="button"
                    :disabled="
                      isIndexActive(document.indexStatus) || indexingIds.includes(document.id)
                    "
                    @click="indexDocument(document)"
                  >
                    {{
                      isIndexActive(document.indexStatus)
                        ? statusLabel(document.indexStatus)
                        : document.latestIndex
                          ? '重新索引'
                          : '开始索引'
                    }}
                  </button>
                  <button
                    v-if="document.latestIndex?.status === 'completed'"
                    class="doc-action-pill"
                    type="button"
                    @click="openChunks(document)"
                  >
                    查看分块
                  </button>
                  <button
                    class="doc-icon-btn"
                    type="button"
                    :disabled="!document.downloadable"
                    title="下载原文件"
                    aria-label="下载原文件"
                    @click="download(document)"
                  >
                    <AppIcon name="download" :size="14" />
                  </button>
                  <button
                    v-if="canWrite && document.canRetryUpload"
                    class="doc-action-pill"
                    type="button"
                    @click="chooseDocumentRetry(document.id)"
                  >
                    重试上传
                  </button>
                  <button
                    v-if="canWrite"
                    class="doc-icon-btn is-danger"
                    type="button"
                    title="删除文档"
                    aria-label="删除文档"
                    @click="remove(document)"
                  >
                    <AppIcon name="trash" :size="14" />
                  </button>
                </div>
              </article>
            </div>
          </section>
        </div>

        <!-- 右侧常驻侧栏：「召回测试」手撕档案纸卡片 -->
        <div class="recall-panel-wrap torn-wrapper">
          <aside class="recall-panel torn-card" aria-label="召回测试">
            <div class="recall-panel__head">
              <div class="recall-panel__head-left">
                <div class="recall-panel__badge">
                  <AppIcon name="search" :size="16" />
                </div>
                <div class="recall-panel__title">
                  <h2>召回测试</h2>
                  <span>预览命中切片与相似度</span>
                </div>
              </div>
              <div v-if="documents.length > 0" class="recall-topk-wrap">
                <TactileSelect
                  :model-value="searchTopK"
                  :options="topKOptions"
                  :disabled="searching"
                  aria-label="返回条数 Top K"
                  @update:model-value="searchTopK = $event"
                />
              </div>
            </div>

            <!-- 0 文档空态：干净清晰的未解锁展示 -->
            <div v-if="documents.length === 0" class="recall-locked">
              <div class="recall-locked__badge">
                <AppIcon name="search" :size="20" />
              </div>
              <p class="recall-locked__title">等待上传文档</p>
              <p class="recall-locked__sub">上传并完成索引后，即可在这里预览命中切片</p>
            </div>

            <template v-else>
              <form class="recall-form knowledge-search" @submit.prevent="runSearch">
                <div class="recall-composer">
                  <textarea
                    ref="searchInputRef"
                    v-model="searchQuery"
                    class="recall-textarea knowledge-search__input"
                    rows="3"
                    maxlength="2000"
                    placeholder="输入测试问题，按 Ctrl+Enter 或点击开始测试..."
                    aria-label="召回测试问句"
                    @keydown.ctrl.enter.prevent="runSearch"
                    @keydown.meta.enter.prevent="runSearch"
                  />
                  <div class="recall-composer__foot">
                    <button
                      class="recall-submit-btn"
                      type="submit"
                      :disabled="!searchQuery.trim() || searching"
                    >
                      <AppIcon name="sparkles" :size="13" />
                      <span>{{ searching ? '测试中…' : '开始测试' }}</span>
                    </button>
                  </div>
                </div>
              </form>

              <p v-if="searchNotice" class="recall-notice">{{ searchNotice }}</p>

              <!-- 检索结果 -->
              <div v-if="searchResults.length > 0" class="recall-results">
                <article
                  v-for="result in searchResults"
                  :key="result.chunkId"
                  class="recall-result-card"
                >
                  <div class="recall-result-card__head">
                    <span class="recall-result-source"
                      >{{ result.documentName }} · #{{ result.chunkIndex + 1 }}</span
                    >
                    <span class="recall-score-pill mono">
                      {{ (result.similarityScore * 100).toFixed(1) }}%
                    </span>
                  </div>
                  <div class="recall-score-bar" aria-hidden="true">
                    <div
                      class="recall-score-bar__fill"
                      :style="{
                        width: `${Math.min(100, Math.max(4, result.similarityScore * 100))}%`,
                      }"
                    />
                  </div>
                  <p class="recall-result-text">{{ result.text }}</p>
                </article>
              </div>

              <div v-else-if="searchNotice" class="recall-empty">
                <p>暂无匹配的已索引切片，请确认文档已完成索引。</p>
              </div>
            </template>
          </aside>
        </div>
      </div>
    </template>

    <!-- 文本分块预览弹窗 -->
    <dialog v-if="chunkDialog" open class="content-dialog" aria-labelledby="chunk-dialog-title">
      <div class="content-dialog__panel chunk-modal-panel">
        <div class="chunk-modal-head">
          <div>
            <h2 id="chunk-dialog-title">文本分块预览</h2>
            <p v-if="chunkDocument && chunkPage" class="chunk-modal-sub mono">
              {{ chunkDocument.name }} · {{ chunkPage.total }} 个切片
            </p>
          </div>
          <button
            type="button"
            class="modal-close-btn"
            aria-label="关闭分块预览"
            @click="chunkDialog = false"
          >
            <AppIcon name="x" :size="15" />
          </button>
        </div>

        <div v-if="chunkPage" class="chunk-list">
          <article v-for="chunk in chunkPage.items" :key="chunk.id" class="chunk-item">
            <div class="chunk-item__head mono">
              <span>切片 #{{ chunk.chunkIndex + 1 }}</span>
              <span>{{ chunk.charCount }} 字符</span>
            </div>
            <pre class="chunk-item__text">{{ chunk.text }}</pre>
          </article>
        </div>
        <p v-else class="chunk-modal-sub">正在加载分块…</p>

        <div class="dialog-actions">
          <button
            class="button button--secondary"
            type="button"
            :disabled="chunkPageNumber <= 1"
            @click="chunkDocument && openChunks(chunkDocument, chunkPageNumber - 1)"
          >
            上一页
          </button>
          <span v-if="chunkPage" class="chunk-modal-sub mono">
            {{ chunkPage.page }} /
            {{ Math.max(1, Math.ceil(chunkPage.total / chunkPage.pageSize)) }}
          </span>
          <button
            class="button button--secondary"
            type="button"
            :disabled="!chunkPage || chunkPage.page * chunkPage.pageSize >= chunkPage.total"
            @click="chunkDocument && openChunks(chunkDocument, chunkPageNumber + 1)"
          >
            下一页
          </button>
        </div>
      </div>
    </dialog>

    <!-- 创建知识库弹簧弹窗 -->
    <dialog v-if="datasetDialog" open class="content-dialog" aria-labelledby="create-dataset-title">
      <form
        class="content-dialog__panel dataset-modal-panel"
        novalidate
        @submit.prevent="submitDataset"
      >
        <div class="dataset-modal-head">
          <div class="dataset-modal-head__left">
            <GeometricBadge icon="knowledge" tone="violet" size="md" />
            <div>
              <h2 id="create-dataset-title">{{ editingDataset ? '编辑知识库' : '创建知识库' }}</h2>
              <p class="chunk-modal-sub">创建后可上传 PDF、TXT 或 Markdown 文档构建向量索引</p>
            </div>
          </div>
          <button
            type="button"
            class="dataset-modal-close"
            aria-label="关闭弹窗"
            @click="closeDatasetDialog"
          >
            <AppIcon name="x" :size="16" />
          </button>
        </div>

        <label class="field">
          <span>知识库名称</span>
          <input
            v-model="datasetName"
            type="text"
            maxlength="160"
            placeholder="例如：产品帮助文档"
            :class="{ 'is-error': Boolean(datasetNameError) }"
            :disabled="submitting"
            @input="datasetNameError = ''"
          />
          <p v-if="datasetNameError" class="kb-inline-error" role="alert">
            <AppIcon name="alert" :size="14" />
            <span>{{ datasetNameError }}</span>
          </p>
        </label>

        <label class="field">
          <span>简介（可选）</span>
          <textarea
            v-model="datasetDescription"
            rows="3"
            maxlength="2000"
            placeholder="简要说明该知识库的用途..."
            :disabled="submitting"
          />
        </label>

        <div class="dialog-actions">
          <button
            class="button button--secondary"
            type="button"
            :disabled="submitting"
            @click="closeDatasetDialog"
          >
            取消
          </button>
          <button class="kb-submit-btn" type="submit" :disabled="submitting">
            {{ submitting ? '保存中…' : editingDataset ? '保存修改' : '创建知识库' }}
          </button>
        </div>
      </form>
    </dialog>

    <!-- 状态提示 Toast -->
    <transition name="fade" appear>
      <div
        v-if="actionToast"
        class="action-toast"
        :class="`tone-${actionToast.tone}`"
        aria-live="polite"
        aria-atomic="true"
      >
        <div class="action-toast__content">
          <AppIcon
            v-if="actionToast.tone === 'success'"
            name="check-circle"
            class="action-toast__icon"
            :size="16"
          />
          <AppIcon
            v-if="actionToast.tone === 'error'"
            name="alert"
            class="action-toast__icon"
            :size="16"
          />
          <AppIcon
            v-if="actionToast.tone === 'info'"
            name="alert"
            class="action-toast__icon"
            :size="16"
          />
          <div class="action-toast__message">{{ actionToast.message }}</div>
        </div>
      </div>
    </transition>
  </div>
</template>

<style scoped lang="scss">
.knowledge-page {
  display: grid;
  gap: 18px;
}

.knowledge-upload-input,
.knowledge-retry-input {
  display: none;
}

/* 一、知识库列表页三列手撕拼贴网格（与工作室严格对齐） */
.knowledge-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}

@media (max-width: 1080px) {
  .knowledge-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 680px) {
  .knowledge-grid {
    grid-template-columns: 1fr;
  }
}

.kb-card-shell {
  height: 100%;
}

.kb-card {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 226px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
  cursor: pointer;
  transition: background-color 160ms ease;

  &:hover {
    background-color: var(--paper-sheet-bright, #fcfaf6);
  }
}

.kb-card__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 20px 10px;
  background: transparent;
}

.kb-card__identity {
  min-width: 0;
  flex: 1;
}

.kb-card__title {
  display: block;
  color: var(--paper-ink, #23211e);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kb-status-pill {
  flex-shrink: 0;
  padding: 3px 9px;
  clip-path: var(--clip-torn-btn);
  font-size: 11px;
  font-weight: 700;

  &.is-ready {
    background: #e6f1ed;
    color: #3d7a68;
  }

  &.is-empty {
    background: var(--paper-sheet-muted, #f1eee7);
    color: var(--paper-ink-muted, #6c665d);
  }
}

.kb-card__body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 20px 14px;
}

.kb-card__desc {
  margin: 0;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  line-height: 1.5;
  min-height: 39px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.kb-card__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
}

.stat-tag {
  padding: 3px 9px;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 11.5px;
  font-weight: 600;
}

.kb-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 20px 14px;
  background: rgba(242, 239, 232, 0.55);
  border-top: 1px dashed rgba(35, 33, 30, 0.1);
}

.kb-card__foot-left {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
}

.kb-card__foot-right {
  display: flex;
  align-items: center;
  gap: 4px;
}

.kb-btn-manage,
.kb-btn-recall {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease,
    color 140ms ease;

  &:hover {
    transform: translateY(-1.5px) rotate(-0.4deg);
  }
}

.kb-btn-manage {
  background: #ffffff;
  color: var(--paper-ink, #23211e);

  &:hover {
    background: var(--paper-sheet-muted, #f1eee7);
  }
}

.kb-btn-recall {
  background: #efebf2;
  color: #6e5b7b;

  &:hover {
    background: #e4dce9;
  }
}

.kb-icon-btn,
.header-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: #71717a;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: #f4f4f5;
    color: #18181b;
  }

  &.is-danger {
    color: #a1a1aa;

    &:hover {
      background: #fff1f2;
      color: #f43f5e;
    }
  }
}

/* 二、知识库详情页：上下文页头 */
.detail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
}

.detail-header__left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  min-width: 0;
}

.back-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px 0 12px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms ease;

  &:hover {
    background-color: var(--paper-sheet-bright, #fcfaf6);
  }
}

.detail-header__info {
  min-width: 0;
}

.detail-header__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.detail-header__title {
  margin: 0;
  color: #18181b;
  font-size: 18px;
  font-weight: 700;
}

.detail-count-pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 11.5px;
  font-weight: 600;
}

.detail-header__desc {
  margin: 2px 0 0;
  color: #71717a;
  font-size: 12.5px;
}

.detail-header__right {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* 左右分栏工作台 */
.detail-workspace {
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
  gap: 20px;
  align-items: stretch;
}

@media (max-width: 1024px) {
  .detail-workspace {
    grid-template-columns: 1fr;
  }
}

/* 左侧：统一文档与上传卡片 */
.doc-panel-wrap {
  min-width: 0;
}

.doc-panel {
  background-color: var(--paper-sheet-bg, #faf8f3);
  padding: 20px 22px;
  min-height: 320px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  transition: background-color 160ms ease;

  &.is-drag-over {
    background-color: var(--paper-sheet-warm, #f4efe4);
  }
}

.doc-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.doc-panel__title {
  display: flex;
  align-items: center;
  gap: 8px;

  h2 {
    margin: 0;
    color: #18181b;
    font-size: 15px;
    font-weight: 700;
  }
}

.doc-count {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 11.5px;
  font-weight: 600;
}

.mini-drop-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border: 1px dashed #d4d4d8;
  border-radius: 10px;
  background: #fafafa;
  color: #52525b;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;

  &:hover:not(:disabled) {
    border-color: #6366f1;
    background: #eef2ff;
    color: #4f46e5;
  }
}

/* 按需上传进度条 */
.task-stack {
  display: grid;
  gap: 8px;
}

.task-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 14px;
  background: #fafafa;
  border: 1px solid #f4f4f5;
  font-size: 12.5px;
}

.task-row__info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.task-row__name {
  font-weight: 600;
  color: #18181b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-row__size {
  color: #71717a;
  font-size: 11.5px;
  flex-shrink: 0;
}

.task-row__progress {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 160px;
  flex-shrink: 0;
}

.progress-track {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: #e4e4e7;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: #3b82f6;
  transition: width 140ms ease;
}

.task-row__pct {
  color: #52525b;
  font-size: 11.5px;
}

.task-row__done,
.task-row__fail {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.task-badge-ok {
  padding: 2px 8px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #059669;
  font-size: 11.5px;
  font-weight: 600;
}

.task-badge-err {
  color: #e11d48;
  font-size: 12px;
}

.task-dismiss {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #71717a;
  cursor: pointer;

  &:hover {
    background: #e4e7eb;
  }
}

.task-retry-btn {
  padding: 3px 10px;
  border: 1px solid #fecdd3;
  border-radius: 8px;
  background: #fff1f2;
  color: #e11d48;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

/* 0 文档拖拽投放区 */
.dropzone-empty {
  flex: 1;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 28px 20px;
  border: 1.5px dashed #d6d3cd;
  border-radius: 20px;
  background: rgba(245, 244, 240, 0.45);
  cursor: pointer;
  transition:
    border-color 160ms ease,
    background-color 160ms ease;

  &:hover:not(:disabled) {
    border-color: #a8a29e;
    background: rgba(245, 244, 240, 0.85);
  }

  &:disabled {
    cursor: default;
  }
}

.dropzone-empty__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 16px;
  background: #eef2ff;
  color: #4f46e5;
  margin-bottom: 12px;
}

.dropzone-empty__title {
  margin: 0;
  color: #18181b;
  font-size: 14px;
  font-weight: 600;
}

.dropzone-empty__sub {
  margin: 5px 0 0;
  color: #71717a;
  font-size: 12px;
}

/* 文档列表行 */
.doc-list {
  display: grid;
}

.knowledge-document {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 4px;
  border-top: 1px solid #f4f4f5;
}

.doc-item__left {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  flex: 1;
}

.doc-ext-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  border-radius: 11px;
  background: #eef2ff;
  color: #4f46e5;
  font-size: 10.5px;
  font-weight: 700;
}

.doc-item__meta {
  min-width: 0;
  flex: 1;
}

.doc-item__name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.doc-item__name {
  color: #18181b;
  font-size: 13.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-status-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #52525b;
  font-size: 11px;
  font-weight: 600;

  &.is-completed {
    background: #ecfdf5;
    color: #059669;
  }

  &.is-failed {
    background: #fff1f2;
    color: #e11d48;
  }

  &.is-queued,
  &.is-parsing,
  &.is-chunking,
  &.is-embedding,
  &.is-indexing {
    background: #f5f3ff;
    color: #7c3aed;
  }
}

.doc-item__sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 3px;
  color: #71717a;
  font-size: 11.5px;
}

.doc-err-inline {
  color: #e11d48;
}

.doc-item__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.doc-action-pill {
  height: 28px;
  padding: 0 10px;
  border: 1px solid #e4e4e7;
  border-radius: 9px;
  background: #ffffff;
  color: #3f3f46;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease;

  &:hover:not(:disabled) {
    background: #f4f4f5;
  }

  &.is-primary {
    border-color: #c7d2fe;
    background: #eef2ff;
    color: #4f46e5;

    &:hover:not(:disabled) {
      background: #e0e7ff;
    }
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
}

.doc-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: #71717a;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: #f4f4f5;
    color: #18181b;
  }

  &.is-danger:hover:not(:disabled) {
    background: #fff1f2;
    color: #e11d48;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

/* 右侧常驻侧栏：召回测试（手撕档案纸） */
.recall-panel-wrap {
  position: sticky;
  top: 84px;
}

.recall-panel {
  min-height: 320px;
  display: flex;
  flex-direction: column;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
}

.recall-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 18px 20px 12px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.1);
  background: transparent;
}

.recall-panel__head-left {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.recall-locked {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 28px 20px 36px;
}

.recall-locked__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 15px;
  background: #f4f4f5;
  color: #a1a1aa;
  margin-bottom: 12px;
}

.recall-locked__title {
  margin: 0;
  color: #3f3f46;
  font-size: 14px;
  font-weight: 600;
}

.recall-locked__sub {
  margin: 5px 0 0;
  color: #a1a1aa;
  font-size: 12px;
  line-height: 1.5;
}

.recall-panel__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  clip-path: var(--clip-torn-btn);
  background: #efebf2;
  color: #6e5b7b;
}

.recall-panel__title {
  h2 {
    margin: 0;
    color: var(--paper-ink, #23211e);
    font-size: 15px;
    font-weight: 700;
  }

  span {
    color: var(--paper-ink-muted, #6c665d);
    font-size: 12px;
  }
}

.recall-form {
  display: grid;
  gap: 10px;
  padding: 12px 20px 18px;
}

.recall-topk-wrap {
  width: 116px;
  flex-shrink: 0;
}

.recall-composer {
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  padding: 10px 12px;
  transition:
    border-color 140ms ease,
    background-color 140ms ease;

  &:focus-within:not(.is-disabled) {
    background: var(--paper-sheet-bright, #fcfaf6);
    border-bottom-style: solid;
    border-bottom-color: rgba(35, 33, 30, 0.42);
    box-shadow: none;
  }

  &.is-disabled {
    opacity: 0.65;
  }
}

.recall-textarea {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--paper-ink, #23211e);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  resize: none;

  &:focus {
    outline: none;
  }
}

.recall-composer__foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-top: 6px;
}

.recall-submit-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 15px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: #23211e;
  color: #faf8f3;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease;

  &:hover:not(:disabled) {
    background: #35322d;
    transform: translateY(-1.5px) rotate(-0.4deg);
  }

  &:active:not(:disabled) {
    transform: translateY(1px);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.recall-empty {
  padding: 16px 18px 22px;
  text-align: center;

  p {
    margin: 0;
    color: #a1a1aa;
    font-size: 12.5px;
    line-height: 1.6;
  }
}

.recall-notice {
  margin: 0;
  padding: 0 18px 10px;
  color: #71717a;
  font-size: 12px;
}

.recall-results {
  display: grid;
  gap: 10px;
  padding: 0 18px 18px;
  max-height: 460px;
  overflow-y: auto;
}

.recall-result-card {
  display: grid;
  gap: 7px;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid #f4f4f5;
  background: #fafafa;
}

.recall-result-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.recall-result-source {
  color: #18181b;
  font-size: 12px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recall-score-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #059669;
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}

.recall-score-bar {
  height: 5px;
  border-radius: 999px;
  background: #e4e4e7;
  overflow: hidden;
}

.recall-score-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6366f1 0%, #10b981 100%);
}

.recall-result-text {
  margin: 0;
  color: #52525b;
  font-size: 12.5px;
  line-height: 1.55;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* 弹窗样式 */
.chunk-modal-panel {
  width: min(100%, 760px);
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.chunk-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    color: #18181b;
  }
}

.chunk-modal-sub {
  margin: 2px 0 0;
  color: #71717a;
  font-size: 12px;
}

.modal-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 10px;
  background: #f4f4f5;
  color: #52525b;
  cursor: pointer;

  &:hover {
    background: #e4e7eb;
    color: #18181b;
  }
}

.chunk-list {
  display: grid;
  gap: 10px;
  overflow-y: auto;
  padding-right: 4px;
}

.chunk-item {
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid #e4e4e7;
  background: #fafafa;
}

.chunk-item__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #71717a;
  font-size: 11.5px;
  margin-bottom: 6px;
}

.chunk-item__text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  font-size: 12.5px;
  color: #18181b;
}

.dataset-modal-panel {
  width: min(100%, 460px);
}

.dataset-modal-head {
  display: flex;
  align-items: center;
  gap: 12px;

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    color: #18181b;
  }
}

.field {
  display: grid;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: #52525b;

  input,
  textarea {
    padding: 9px 12px;
    border: 1px solid #e4e4e7;
    border-radius: 12px;
    background: rgba(250, 250, 250, 0.8);
    color: #18181b;
    font: inherit;
    font-weight: 400;
    resize: none;

    &:focus {
      outline: none;
      background: #ffffff;
      border-color: #3b82f6;
      box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.1);
    }
  }
}

@media (max-width: 680px) {
  .knowledge-document {
    flex-direction: column;
    align-items: flex-start;
  }

  .doc-item__actions {
    flex-wrap: wrap;
  }
}

/* 状态提示 Toast（底部正中，无左侧粗彩条） */
.action-toast {
  position: fixed;
  z-index: 70;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  max-width: min(520px, calc(100vw - 32px));
  width: max-content;
  min-width: 200px;
  padding: 10px 16px;
  border-radius: 16px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  background: rgba(255, 255, 255, 0.95);
  box-shadow: 0 10px 30px -10px rgba(24, 24, 27, 0.14);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  pointer-events: none;

  &.tone-success .action-toast__icon {
    color: #10b981;
  }

  &.tone-error .action-toast__icon {
    color: #f43f5e;
  }

  &.tone-info .action-toast__icon {
    color: #6366f1;
  }

  &.fade-enter-active,
  &.fade-leave-active {
    transition:
      opacity 160ms ease,
      transform 160ms ease;
  }

  &.fade-enter-from,
  &.fade-leave-to {
    opacity: 0;
    transform: translate(-50%, 8px);
  }
}

.action-toast__content {
  display: flex;
  align-items: center;
  gap: 8px;
}

.action-toast__icon {
  flex-shrink: 0;
}

.action-toast__message {
  margin: 0;
  color: #27272a;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}

/* 知识库开放式 3 列 Bento 引导区（与工作室空态保持完全一致的尺寸、阴影与悬停过渡） */
.kb-bento-empty {
  max-width: 920px;
  width: 100%;
  margin: 56px auto 0;
  padding: 0 8px;
  text-align: center;
}

.kb-bento-empty__title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: #18181b;
}

.kb-bento-empty__desc {
  margin: 8px 0 0;
  font-size: 13px;
  color: #71717a;
}

.kb-bento-empty__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
  margin-top: 32px;
}

@media (max-width: 820px) {
  .kb-bento-empty__grid {
    grid-template-columns: 1fr;
  }
}

.kb-tpl-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  padding: 24px;
  border-radius: 24px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  background: #ffffff;
  box-shadow: 0 6px 24px -12px rgba(24, 24, 27, 0.08);
  cursor: pointer;
  transition:
    transform 180ms ease,
    border-color 180ms ease,
    box-shadow 180ms ease;

  &.is-recommended {
    background: linear-gradient(180deg, rgba(245, 243, 255, 0.65) 0%, #ffffff 55%);
  }

  &:hover:not(:disabled) {
    transform: translateY(-2px);
    border-color: #c7d2fe;
    box-shadow: 0 14px 32px -12px rgba(79, 70, 229, 0.14);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.kb-tpl-card__top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.kb-tpl-card__badge {
  width: 42px;
  height: 42px;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;

  &.is-blank {
    background: #f4f4f5;
    color: #52525b;
  }

  &.is-faq {
    background: #f5f3ff;
    color: #7c3aed;
  }

  &.is-doc {
    background: #ecfeff;
    color: #0891b2;
  }
}

.kb-tpl-card__pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: #18181b;
  color: #ffffff;
  font-size: 11px;
  font-weight: 500;
}

.kb-card-layer-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  color: #18181b;
  flex-shrink: 0;
}

.kb-tpl-card__title {
  margin-top: 18px;
  font-size: 15px;
  font-weight: 600;
  color: #18181b;
}

.kb-tpl-card__desc {
  margin-top: 6px;
  font-size: 12.5px;
  color: #71717a;
}

.kb-tpl-chain {
  width: 100%;
  margin-top: auto;
  padding-top: 16px;
  border-top: 1px solid #f4f4f5;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: #71717a;
  white-space: nowrap;

  &.is-blank {
    color: #a1a1aa;
  }
}

.kb-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;

  &.is-emerald,
  &.is-violet,
  &.is-teal,
  &.is-rose {
    background: #a1a1aa;
  }
}

.kb-sep {
  color: #d4d4d8;
}

.kb-filter-empty {
  max-width: 380px;
  margin: 0 auto;
  padding: 72px 24px 56px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}

.kb-filter-empty__badge {
  width: 48px;
  height: 48px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.05);
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}

.kb-filter-empty__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: #18181b;
}

.kb-filter-empty__hint {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: #71717a;
}

.kb-filter-empty__btn {
  margin-top: 8px;
  height: 34px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid rgba(24, 24, 27, 0.12);
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #27272a;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: #ffffff;
    border-color: rgba(24, 24, 27, 0.24);
    color: #18181b;
  }
}

.dataset-modal-head__left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.dataset-modal-close {
  width: 32px;
  height: 32px;
  margin-right: -6px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #a1a1aa;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;

  &:hover {
    background: #f4f4f5;
    color: #3f3f46;
  }
}

.field input.is-error {
  border-color: #fda4af;
  background: rgba(255, 241, 242, 0.35);

  &:focus {
    border-color: #fb7185;
    box-shadow: 0 0 0 3px #ffe4e6;
  }
}

.kb-inline-error {
  margin: 4px 0 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 400;
  color: #e11d48;
}

.kb-submit-btn {
  height: 36px;
  padding: 0 18px;
  border: 0;
  border-radius: 11px;
  background: #3b82f6;
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(37, 99, 235, 0.2);

  &:hover:not(:disabled) {
    background: #2563eb;
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}
</style>
