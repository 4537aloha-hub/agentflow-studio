<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElDialog, ElInput, ElMessage, ElMessageBox } from 'element-plus';
import type {
  DatasetRecord,
  DatasetSearchResult,
  DocumentChunkPage,
  DocumentRecord,
  UploadPolicy,
} from '@/api/datasets';
import {
  createDataset,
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
import PageHeader from '@/components/common/PageHeader.vue';
import EmptyState from '@/components/feedback/EmptyState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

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
const datasets = ref<DatasetRecord[]>([]);
const documents = ref<DocumentRecord[]>([]);
const selectedDataset = ref<DatasetRecord | null>(null);
const uploadPolicy = ref<UploadPolicy | null>(null);
const loading = ref(false);
const error = ref('');
const datasetDialog = ref(false);
const datasetName = ref('');
const datasetDescription = ref('');
const submitting = ref(false);
const uploadInput = ref<HTMLInputElement | null>(null);
const uploadPickerOpen = ref(false);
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
const searchQuery = ref('');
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

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    uploading: '上传中',
    pending: '待开始索引',
    processing: '处理中',
    deleting: '删除中',
    ready: '待开始索引',
    not_started: '待开始索引',
    queued: '排队中',
    parsing: '解析中',
    chunking: '分块中',
    embedding: '向量化中',
    indexing: '写入向量索引中',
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
    error.value = '请选择一个工作空间。';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const page = await listDatasets(workspaceId);
    if (request !== requestSequence) return;
    datasets.value = page.items;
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
  } catch (cause) {
    if (request === requestSequence)
      error.value = cause instanceof Error ? cause.message : '知识库加载失败。';
  } finally {
    if (request === requestSequence) loading.value = false;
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
    void load();
  },
  { immediate: true },
);

function openCreate() {
  datasetName.value = '';
  datasetDescription.value = '';
  datasetDialog.value = true;
}

async function submitDataset() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || submitting.value || !datasetName.value.trim()) return;
  submitting.value = true;
  try {
    const dataset = await createDataset(
      workspaceId,
      datasetName.value.trim(),
      datasetDescription.value.trim(),
    );
    datasetDialog.value = false;
    await router.push({ name: 'knowledge-detail', params: { datasetId: dataset.id } });
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '创建知识库失败。');
  } finally {
    submitting.value = false;
  }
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
    const result = await searchDataset(workspaceId, dataset.id, searchQuery.value.trim(), 5);
    searchResults.value = result.items;
    searchNotice.value = result.notice;
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '测试检索失败。');
  } finally {
    searching.value = false;
  }
}

function selectFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = Array.from(input.files ?? []);
  uploadPickerOpen.value = false;
  input.value = '';
  const added = selected.map((file) => newTask(file));
  tasks.value.push(...added);
  void added.forEach((task) => void sendTask(task));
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
  try {
    await ElMessageBox.confirm(`确定删除「${document.name}」及其原始文件吗？`, '删除文档', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
    await deleteDocument(workspaceId, dataset.id, document.id);
    ElMessage.success('文档已删除。');
    await load();
  } catch (cause) {
    if (cause !== 'cancel' && cause !== 'close')
      ElMessage.error(cause instanceof Error ? cause.message : '删除失败。');
  }
}
</script>

<template>
  <div class="content-page knowledge-page">
    <PageHeader
      :title="selectedDataset?.name ?? '知识库'"
      :description="
        selectedDataset?.description || '管理工作空间文档，查看解析、分块、向量化和测试检索状态。'
      "
    >
      <template #actions>
        <button
          v-if="datasetId"
          class="button"
          type="button"
          @click="router.push({ name: 'knowledge-list' })"
        >
          全部知识库
        </button>
        <button
          v-if="canWrite && !datasetId"
          class="button button--primary"
          type="button"
          @click="openCreate"
        >
          创建知识库
        </button>
        <button
          v-if="canWrite && datasetId"
          class="button button--primary knowledge-upload-trigger"
          type="button"
          :disabled="uploadPickerOpen"
          @click="openFilePicker"
        >
          上传文件
        </button>
        <input
          v-if="canWrite && datasetId"
          ref="uploadInput"
          class="knowledge-upload-input"
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          multiple
          @change="selectFiles"
          @cancel="cancelFileSelection"
        />
        <input
          v-if="canWrite && datasetId"
          ref="retryInput"
          class="knowledge-retry-input"
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          @change="retryDocumentUpload"
          @cancel="cancelDocumentRetry"
        />
      </template>
    </PageHeader>

    <section v-if="datasetId" class="knowledge-upload-hint">
      支持 PDF、TXT、Markdown（.md），单个文件最大
      {{
        uploadPolicy ? formatSize(uploadPolicy.maxFileSizeBytes) : '读取中'
      }}。上传进度来自浏览器实际传输事件。
    </section>
    <LoadingState v-if="loading" message="正在加载知识库…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />

    <template v-else-if="!datasetId">
      <EmptyState
        v-if="datasets.length === 0"
        title="还没有知识库"
        description="创建一个知识库后，可以上传并管理原始文档。"
      />
      <div v-else class="knowledge-grid">
        <button
          v-for="dataset in datasets"
          :key="dataset.id"
          type="button"
          class="knowledge-card"
          @click="router.push({ name: 'knowledge-detail', params: { datasetId: dataset.id } })"
        >
          <span class="knowledge-card__mark">库</span>
          <span class="knowledge-card__title">{{ dataset.name }}</span>
          <span class="knowledge-card__description">{{ dataset.description || '暂无描述' }}</span>
          <span class="knowledge-card__meta"
            >{{ dataset.documentCount }} 个文档 · 更新于
            {{ new Date(dataset.updatedAt).toLocaleString() }}</span
          >
        </button>
      </div>
    </template>

    <template v-else-if="selectedDataset">
      <section class="knowledge-panel" aria-label="上传任务">
        <h2>上传任务</h2>
        <p v-if="tasks.length === 0" class="knowledge-muted">
          选择 PDF、TXT 或 Markdown 文件开始上传。
        </p>
        <div v-for="task in tasks" :key="task.key" class="knowledge-task">
          <div class="knowledge-task__copy">
            <strong>{{ task.name }}</strong><span>{{ formatSize(task.file.size) }}</span>
          </div>
          <progress
            v-if="task.state === 'uploading'"
            :value="task.percent ?? 0"
            max="100"
            aria-label="上传进度"
          />
          <span v-if="task.state === 'uploading'"
            >{{ task.percent ?? 0 }}% ·
            {{ task.percent === 100 ? '正在保存文件…' : '上传中' }}</span
          >
          <span v-else-if="task.state === 'completed'" class="knowledge-complete">
            上传成功 · 待开始索引
          </span>
          <span v-else class="knowledge-error">{{ task.error }}</span>
          <button v-if="task.state === 'failed'" class="button" type="button" @click="retry(task)">
            重试
          </button>
        </div>
      </section>
      <section class="knowledge-panel" aria-label="文档列表">
        <div class="knowledge-panel__heading">
          <div>
            <h2>文档</h2>
            <p>{{ documents.length }} 个文件 · 状态由服务端持久化</p>
          </div>
        </div>
        <EmptyState
          v-if="documents.length === 0"
          title="还没有文档"
          description="上传 PDF、TXT 或 Markdown 文件后，文档会显示在这里。"
          compact
        />
        <div v-else class="knowledge-document-list">
          <article v-for="document in documents" :key="document.id" class="knowledge-document">
            <div class="knowledge-document__main">
              <strong>{{ document.name }}</strong>
              <span
                >{{ document.mimeType || '未知类型' }} · {{ formatSize(document.fileSize) }} ·
                {{ new Date(document.createdAt).toLocaleString() }}</span
              >
              <span class="knowledge-status" :class="`knowledge-status--${document.status}`">{{
                `索引：${statusLabel(document.indexStatus)}`
              }}</span>
              <span v-if="document.latestIndex">
                v{{ document.latestIndex.version }} · {{ document.latestIndex.provider }} /
                {{ document.latestIndex.model }} · {{ document.latestIndex.dimension }} 维 ·
                {{ document.latestIndex.chunkCount }}
                个分块
              </span>
              <span v-if="document.latestIndex?.errorStage" class="knowledge-error">
                失败阶段：{{ document.latestIndex.errorStage }} ·
                {{ document.latestIndex.errorMessage || document.latestIndex.errorCode }}
              </span>
              <span v-if="document.errorMessage" class="knowledge-error">{{
                document.errorMessage
              }}</span>
            </div>
            <div class="knowledge-document__actions">
              <button
                v-if="canWrite && document.canStartIndex"
                class="button button--primary"
                type="button"
                :disabled="isIndexActive(document.indexStatus) || indexingIds.includes(document.id)"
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
                class="button"
                type="button"
                @click="openChunks(document)"
              >
                查看分块
              </button>
              <button
                class="button"
                type="button"
                :disabled="!document.downloadable"
                @click="download(document)"
              >
                下载原文件
              </button>
              <button
                v-if="canWrite && document.canRetryUpload"
                class="button"
                type="button"
                @click="chooseDocumentRetry(document.id)"
              >
                重新选择并重试
              </button>
              <button
                v-if="canWrite"
                class="button button--danger"
                type="button"
                @click="remove(document)"
              >
                删除
              </button>
            </div>
          </article>
        </div>
      </section>
      <section class="knowledge-panel" aria-label="测试检索">
        <h2>测试检索</h2>
        <p class="knowledge-muted">
          使用同一 Embedding 配置检索当前知识库的已索引分块，不会生成 AI 回答。
        </p>
        <form class="knowledge-search" @submit.prevent="runSearch">
          <input
            v-model="searchQuery"
            class="knowledge-search__input"
            type="search"
            maxlength="2000"
            placeholder="输入关键词或测试问题"
            aria-label="测试检索内容"
          />
          <button
            class="button button--primary"
            type="submit"
            :disabled="!searchQuery.trim() || searching"
          >
            {{ searching ? '检索中…' : '测试检索' }}
          </button>
        </form>
        <p v-if="searchNotice" class="knowledge-muted">{{ searchNotice }}</p>
        <div v-if="searchResults.length" class="knowledge-search-results">
          <article
            v-for="result in searchResults"
            :key="result.chunkId"
            class="knowledge-search-result"
          >
            <strong>{{ result.documentName }} · 分块 {{ result.chunkIndex + 1 }}</strong>
            <span>
              相似度 {{ result.similarityScore.toFixed(3) }} ·
              {{
                result.pageNumber
                  ? `第 ${result.pageNumber} 页`
                  : `字符 ${result.sourceStart}–${result.sourceEnd}`
              }}
              · 索引版本 {{ result.indexVersion }}
            </span>
            <pre>{{ result.text }}</pre>
          </article>
        </div>
        <p v-else-if="searchNotice" class="knowledge-muted">没有匹配的已索引分块。</p>
      </section>
    </template>

    <el-dialog v-model="chunkDialog" title="文本分块预览" width="min(900px, 96vw)">
      <p v-if="chunkDocument && chunkPage" class="knowledge-muted">
        {{ chunkDocument.name }} · {{ chunkPage.index.model }} · {{ chunkPage.index.dimension }} 维
        · {{ chunkPage.total }} 个分块 · {{ chunkPage.index.extractedCharacters }} 个提取字符
      </p>
      <div v-if="chunkPage" class="knowledge-chunk-list">
        <article v-for="chunk in chunkPage.items" :key="chunk.id" class="knowledge-chunk">
          <strong>
            分块 {{ chunk.chunkIndex + 1 }} · {{ chunk.charCount }} 字符 ·
            {{
              chunk.pageNumber
                ? `第 ${chunk.pageNumber} 页`
                : `字符 ${chunk.sourceStart}–${chunk.sourceEnd}`
            }}
          </strong>
          <pre>{{ chunk.text }}</pre>
        </article>
      </div>
      <p v-else class="knowledge-muted">正在加载分块…</p>
      <template #footer>
        <button
          class="button"
          type="button"
          :disabled="chunkPageNumber <= 1"
          @click="chunkDocument && openChunks(chunkDocument, chunkPageNumber - 1)"
        >
          上一页
        </button>
        <span v-if="chunkPage" class="knowledge-muted">
          {{ chunkPage.page }} / {{ Math.max(1, Math.ceil(chunkPage.total / chunkPage.pageSize)) }}
        </span>
        <button
          class="button"
          type="button"
          :disabled="!chunkPage || chunkPage.page * chunkPage.pageSize >= chunkPage.total"
          @click="chunkDocument && openChunks(chunkDocument, chunkPageNumber + 1)"
        >
          下一页
        </button>
      </template>
    </el-dialog>

    <el-dialog v-model="datasetDialog" title="创建知识库" width="min(460px, 92vw)">
      <label class="field-label"
        >名称<el-input v-model="datasetName" maxlength="160" show-word-limit
      /></label>
      <label class="field-label knowledge-dialog-description"
        >描述（可选）<el-input
          v-model="datasetDescription"
          type="textarea"
          maxlength="2000"
          :rows="3"
      /></label>
      <template #footer>
        <button class="button" type="button" @click="datasetDialog = false">取消</button>
        <button
          class="button button--primary"
          type="button"
          :disabled="!datasetName.trim() || submitting"
          @click="submitDataset"
        >
          {{ submitting ? '创建中…' : '创建' }}
        </button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.knowledge-page {
  display: grid;
  gap: 20px;
}
.knowledge-upload-input,
.knowledge-retry-input {
  display: none;
}
.knowledge-upload-hint,
.knowledge-panel {
  padding: 18px 20px;
  border: 1px solid var(--af-color-border);
  border-radius: 14px;
  background: var(--af-color-surface);
  color: var(--af-color-text-muted);
}
.knowledge-panel h2 {
  margin: 0 0 12px;
  color: var(--af-color-text);
  font-size: 16px;
}
.knowledge-panel__heading,
.knowledge-document,
.knowledge-task {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.knowledge-panel__heading p,
.knowledge-muted {
  margin: 4px 0 0;
  color: var(--af-color-text-muted);
  font-size: 13px;
}
.knowledge-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 16px;
}
.knowledge-card {
  display: grid;
  gap: 10px;
  padding: 20px;
  border: 1px solid var(--af-color-border);
  border-radius: 14px;
  background: var(--af-color-surface);
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.knowledge-card:hover {
  border-color: var(--af-color-primary);
}
.knowledge-card__mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #edf2ff;
  color: #4b68a8;
}
.knowledge-card__title,
.knowledge-document__main strong,
.knowledge-task__copy strong {
  color: var(--af-color-text);
}
.knowledge-card__description,
.knowledge-card__meta,
.knowledge-task__copy span {
  color: var(--af-color-text-muted);
  font-size: 13px;
}
.knowledge-task {
  justify-content: flex-start;
  padding: 12px 0;
  border-top: 1px solid var(--af-color-border);
}
.knowledge-task__copy {
  display: grid;
  gap: 4px;
  min-width: 200px;
}
.knowledge-task progress {
  width: min(360px, 40%);
  accent-color: var(--af-color-primary);
}
.knowledge-document-list {
  display: grid;
}
.knowledge-document {
  padding: 16px 0;
  border-top: 1px solid var(--af-color-border);
}
.knowledge-document__main {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.knowledge-document__main span {
  color: var(--af-color-text-muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.knowledge-document__actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.knowledge-status {
  width: fit-content;
  padding: 4px 9px;
  border-radius: 999px;
  background: #eef2f7;
}
.knowledge-status--pending {
  color: #586b92 !important;
  background: #eef2ff;
}
.knowledge-status--failed {
  color: #b42318 !important;
  background: #fef3f2;
}
.knowledge-status--queued,
.knowledge-status--parsing,
.knowledge-status--chunking,
.knowledge-status--embedding,
.knowledge-status--indexing {
  color: #6941c6 !important;
  background: #f4f3ff;
}
.knowledge-status--completed {
  color: #2d805c !important;
  background: #ecfdf3;
}
.knowledge-search {
  display: flex;
  gap: 10px;
  margin-top: 14px;
}
.knowledge-search__input {
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--af-color-border);
  border-radius: 9px;
  color: var(--af-color-text);
}
.knowledge-search-results,
.knowledge-chunk-list {
  display: grid;
  gap: 12px;
  margin-top: 16px;
}
.knowledge-search-result,
.knowledge-chunk {
  display: grid;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--af-color-border);
  border-radius: 10px;
  color: var(--af-color-text-muted);
}
.knowledge-search-result strong,
.knowledge-chunk strong {
  color: var(--af-color-text);
}
.knowledge-search-result pre,
.knowledge-chunk pre {
  max-height: 300px;
  margin: 0;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--af-color-text);
  font: inherit;
  font-size: 13px;
}
.knowledge-error {
  color: #b42318 !important;
}
.knowledge-complete {
  color: #2d805c !important;
}
.knowledge-dialog-description {
  margin-top: 18px;
}
@media (max-width: 700px) {
  .knowledge-document,
  .knowledge-task {
    align-items: flex-start;
    flex-direction: column;
  }
  .knowledge-document__actions {
    flex-wrap: wrap;
  }
  .knowledge-search {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
