<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { ElDialog, ElMessage } from 'element-plus';
import type { Citation } from '@agentflow/shared-types';
import { downloadDocument, listDocumentChunks } from '@/api/datasets';
import type { DocumentChunkPage } from '@/api/datasets';
import { ApiError } from '@/api/http';

export interface GroundedCitation extends Citation {
  nodeId: string;
  nodeName?: string;
}

const props = defineProps<{
  workspaceId: string;
  citations: readonly GroundedCitation[];
  notice?: string | undefined;
  emptyText?: string | undefined;
  heading?: string | undefined;
}>();

const previewOpen = ref(false);
const previewLoading = ref(false);
const previewError = ref('');
const previewCitation = ref<GroundedCitation | null>(null);
const chunkPage = ref<DocumentChunkPage | null>(null);

const locationText = (citation: Citation) =>
  citation.page !== undefined
    ? `第 ${citation.page} 页`
    : `分块 #${citation.chunkIndex + 1} · 字符 ${citation.sourceStart}–${citation.sourceEnd}`;

const previewTitle = computed(() =>
  previewCitation.value ? `来源文档预览 · ${previewCitation.value.documentName}` : '来源文档预览',
);

async function openPreview(citation: GroundedCitation, page = 1) {
  previewCitation.value = citation;
  previewOpen.value = true;
  previewLoading.value = true;
  previewError.value = '';
  try {
    const targetPage = page === 1 ? Math.floor(citation.chunkIndex / 20) + 1 : page;
    chunkPage.value = await listDocumentChunks(
      props.workspaceId,
      citation.datasetId,
      citation.documentId,
      targetPage,
    );
  } catch (cause) {
    chunkPage.value = null;
    previewError.value =
      cause instanceof ApiError ? cause.message : '无法加载来源文档分块，请确认您有该知识库权限。';
  } finally {
    previewLoading.value = false;
  }
}

async function handleDownload(citation: GroundedCitation) {
  try {
    const { blob, filename } = await downloadDocument(
      props.workspaceId,
      citation.datasetId,
      citation.documentId,
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename || citation.documentName;
    anchor.click();
    URL.revokeObjectURL(url);
  } catch (cause) {
    ElMessage.error(cause instanceof ApiError ? cause.message : '原文件下载失败。');
  }
}
</script>

<template>
  <section class="citation-panel" :aria-label="heading ?? '引用来源与证据溯源'">
    <div class="citation-panel__header">
      <div>
        <h4>{{ heading ?? '引用来源与证据溯源' }}</h4>
        <p v-if="notice" class="citation-panel__notice">{{ notice }}</p>
      </div>
      <span class="citation-panel__count">共 {{ citations.length }} 条真实证据</span>
    </div>

    <p v-if="!citations.length" class="citation-panel__empty">
      {{ emptyText ?? '本次检索未命中满足条件的文档分块，未生成来源引用。' }}
    </p>

    <ol v-else class="citation-list">
      <li
        v-for="(citation, index) in citations"
        :key="`${citation.nodeId}-${citation.chunkId}-${index}`"
        class="citation-item"
      >
        <div class="citation-item__top">
          <div class="citation-item__title">
            <span class="citation-badge">来源 {{ index + 1 }}</span>
            <strong>{{ citation.documentName }}</strong>
            <span class="citation-location">{{ locationText(citation) }}</span>
          </div>
          <div class="citation-item__meta">
            <span>相似度 {{ citation.score.toFixed(3) }}</span>
            <span>版本 v{{ citation.indexVersion }}</span>
          </div>
        </div>
        <p v-if="citation.excerpt" class="citation-item__excerpt">{{ citation.excerpt }}</p>
        <div class="citation-item__actions">
          <button
            class="editor-button editor-button--secondary"
            type="button"
            @click="openPreview(citation)"
          >
            预览文档分块
          </button>
          <button
            class="editor-button editor-button--secondary"
            type="button"
            @click="handleDownload(citation)"
          >
            下载原文件
          </button>
          <RouterLink
            class="text-link"
            :to="{ name: 'knowledge-detail', params: { datasetId: citation.datasetId } }"
          >
            打开所属知识库
          </RouterLink>
        </div>
      </li>
    </ol>

    <ElDialog v-model="previewOpen" :title="previewTitle" width="760px" destroy-on-close>
      <div v-if="previewCitation" class="citation-preview-summary">
        <strong>定位目标：{{ locationText(previewCitation) }}</strong>
        <span>
          相似度 {{ previewCitation.score.toFixed(3) }} · 索引版本 v{{
            previewCitation.indexVersion
          }}
        </span>
      </div>
      <p v-if="previewLoading" class="citation-panel__empty">正在加载文档分块…</p>
      <p v-else-if="previewError" class="citation-preview-error" role="alert">
        {{ previewError }}
      </p>
      <template v-else-if="chunkPage">
        <p class="citation-panel__notice">
          {{ chunkPage.index.model }} · {{ chunkPage.index.dimension }} 维 · 共
          {{ chunkPage.total }} 个分块
        </p>
        <ol class="citation-preview-chunks">
          <li
            v-for="chunk in chunkPage.items"
            :key="chunk.id"
            class="citation-preview-chunk"
            :class="{
              'citation-preview-chunk--matched':
                previewCitation && chunk.id === previewCitation.chunkId,
            }"
          >
            <div class="citation-preview-chunk__meta">
              <strong>
                分块 #{{ chunk.chunkIndex + 1 }}
                <template v-if="chunk.pageNumber !== null">
                  · 第 {{ chunk.pageNumber }} 页</template
                >
                <template v-else>
                  · 字符 {{ chunk.sourceStart }}–{{ chunk.sourceEnd }}（无页码文档）
                </template>
              </strong>
              <span
                v-if="previewCitation && chunk.id === previewCitation.chunkId"
                class="citation-matched-tag"
              >
                命中证据
              </span>
            </div>
            <pre>{{ chunk.text }}</pre>
          </li>
        </ol>
        <div v-if="chunkPage.total > chunkPage.pageSize" class="citation-preview-pager">
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="chunkPage.page <= 1"
            @click="previewCitation && openPreview(previewCitation, chunkPage.page - 1)"
          >
            上一页
          </button>
          <span>第 {{ chunkPage.page }} 页</span>
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="chunkPage.page * chunkPage.pageSize >= chunkPage.total"
            @click="previewCitation && openPreview(previewCitation, chunkPage.page + 1)"
          >
            下一页
          </button>
        </div>
      </template>
    </ElDialog>
  </section>
</template>

<style scoped>
.citation-panel {
  display: grid;
  gap: 10px;
}
.citation-panel__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}
.citation-panel__header h4 {
  margin: 0;
  color: var(--af-color-text);
  font-size: 14px;
}
.citation-panel__notice,
.citation-panel__empty {
  margin: 4px 0 0;
  color: var(--af-color-text-muted);
  font-size: 12px;
}
.citation-panel__count {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary);
  font-size: 12px;
  font-weight: 500;
}
.citation-list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.citation-item {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-md);
  background: var(--af-color-surface);
}
.citation-item__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.citation-item__title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.citation-badge {
  padding: 2px 7px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary);
  font-size: 11px;
  font-weight: 600;
}
.citation-location {
  padding: 2px 7px;
  border-radius: var(--af-radius-sm);
  background: var(--af-color-surface-muted);
  color: var(--af-color-text);
  font-size: 12px;
}
.citation-item__meta {
  display: flex;
  gap: 10px;
  color: var(--af-color-text-muted);
  font-size: 12px;
}
.citation-item__excerpt {
  margin: 0;
  color: var(--af-color-text);
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.citation-item__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.citation-preview-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  margin-bottom: 10px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-sm);
  background: var(--af-color-surface-muted);
  font-size: 13px;
}
.citation-preview-error {
  color: var(--af-color-danger);
  font-size: 13px;
}
.citation-preview-chunks {
  display: grid;
  gap: 10px;
  max-height: 420px;
  overflow: auto;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.citation-preview-chunk {
  display: grid;
  gap: 6px;
  padding: 12px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-sm);
  background: var(--af-color-surface);
}
.citation-preview-chunk--matched {
  border-color: var(--af-color-primary);
  background: var(--af-color-primary-soft);
}
.citation-preview-chunk__meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.citation-matched-tag {
  padding: 2px 8px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-primary);
  color: #fff;
  font-size: 11px;
}
.citation-preview-chunk pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  font-size: 13px;
  line-height: 1.55;
}
.citation-preview-pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 12px;
  font-size: 12px;
}
</style>
