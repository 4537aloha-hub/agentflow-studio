import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { DatasetRecord, DocumentRecord } from '@/api/datasets';
import KnowledgePage from './KnowledgePage.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const apiMocks = vi.hoisted(() => ({
  createDataset: vi.fn(),
  deleteDataset: vi.fn(),
  deleteDocument: vi.fn(),
  downloadDocument: vi.fn(),
  getDataset: vi.fn(),
  getUploadPolicy: vi.fn(),
  listDocumentChunks: vi.fn(),
  listDatasets: vi.fn(),
  listDocuments: vi.fn(),
  searchDataset: vi.fn(),
  startDocumentIndex: vi.fn(),
  uploadDocument: vi.fn(),
  showSuccess: vi.fn(),
  showError: vi.fn(),
}));

vi.mock('@/api/datasets', () => ({
  createDataset: apiMocks.createDataset,
  deleteDataset: apiMocks.deleteDataset,
  deleteDocument: apiMocks.deleteDocument,
  downloadDocument: apiMocks.downloadDocument,
  getDataset: apiMocks.getDataset,
  getUploadPolicy: apiMocks.getUploadPolicy,
  listDocumentChunks: apiMocks.listDocumentChunks,
  listDatasets: apiMocks.listDatasets,
  listDocuments: apiMocks.listDocuments,
  searchDataset: apiMocks.searchDataset,
  startDocumentIndex: apiMocks.startDocumentIndex,
  uploadDocument: apiMocks.uploadDocument,
}));

vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>();
  return {
    ...actual,
    ElMessage: { success: apiMocks.showSuccess, error: apiMocks.showError },
  };
});

const dataset: DatasetRecord = {
  id: 'dataset-1',
  workspaceId: 'workspace-1',
  name: '文件验收库',
  description: null,
  documentCount: 0,
  createdAt: '2026-12-08T00:00:00.000Z',
  updatedAt: '2026-12-08T00:00:00.000Z',
};

function documentRecord(name: string, id = `document-${name}`): DocumentRecord {
  return {
    id,
    datasetId: dataset.id,
    name,
    mimeType: 'text/plain',
    fileSize: 12,
    checksum: 'sha256',
    status: 'pending',
    statusDescription: '待开始索引',
    errorCode: null,
    errorMessage: null,
    indexStatus: 'not_started',
    latestIndex: null,
    canStartIndex: true,
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
    downloadable: true,
    canRetryUpload: false,
    canRetryDelete: false,
  };
}

describe('KnowledgePage file picker and repeated uploads', () => {
  let pinia = createPinia();
  let persistedDocuments: DocumentRecord[] = [];
  let mountedPages: ReturnType<typeof mount>[] = [];

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    persistedDocuments = [];
    mountedPages = [];

    apiMocks.createDataset.mockReset();
    apiMocks.deleteDataset.mockReset();
    apiMocks.deleteDocument.mockReset();
    apiMocks.downloadDocument.mockReset();
    apiMocks.getDataset.mockReset().mockResolvedValue(dataset);
    apiMocks.getUploadPolicy.mockReset().mockResolvedValue({
      maxFileSizeBytes: 10 * 1024 * 1024,
      acceptedExtensions: ['.pdf', '.txt', '.md'],
      processingNote: '5B Mock 索引管线。',
    });
    apiMocks.listDocumentChunks.mockReset();
    apiMocks.listDatasets.mockReset().mockResolvedValue({
      items: [dataset],
      page: 1,
      pageSize: 50,
      total: 1,
    });
    apiMocks.listDocuments.mockReset().mockImplementation(async () => ({
      items: [...persistedDocuments],
      page: 1,
      pageSize: 100,
      total: persistedDocuments.length,
    }));
    apiMocks.uploadDocument.mockReset().mockImplementation(async (...args: unknown[]) => {
      const file = args[2] as File;
      const onProgress = args[4] as
        ((progress: { loaded: number; total: number; percent: number }) => void) | undefined;
      onProgress?.({ loaded: file.size, total: file.size, percent: 100 });
      if (file.name === 'invalid.exe') throw new Error('仅支持 PDF、TXT 和 Markdown（.md）文件。');
      if (file.name === 'oversize.txt') throw new Error('文件超过当前上传限制。');
      if (file.name === 'network-failure.txt') throw new Error('网络连接失败。');
      const record = documentRecord(file.name, `document-${persistedDocuments.length + 1}`);
      persistedDocuments = [record, ...persistedDocuments];
      return record;
    });
    apiMocks.searchDataset.mockReset().mockResolvedValue({
      provider: 'mock',
      model: 'mock-hash-bow-384',
      dimension: 384,
      embeddingVersion: 'mock-hash-bow-v1',
      topK: 5,
      notice: 'MockEmbedding 仅验证管线。',
      searchMode: 'Cosine',
      items: [],
    });
    apiMocks.startDocumentIndex.mockReset();
    apiMocks.showSuccess.mockReset();
    apiMocks.showError.mockReset();

    const workspace = useWorkspaceStore(pinia);
    workspace.workspaces = [
      {
        id: 'workspace-1',
        name: '文件验收空间',
        slug: 'file-acceptance',
        createdAt: '2026-12-08T00:00:00.000Z',
        role: 'owner',
      },
    ];
    workspace.currentWorkspaceId = 'workspace-1';
  });

  afterEach(() => {
    for (const page of mountedPages) page.unmount();
    disposePinia(pinia);
  });

  async function mountPage() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/knowledge/:datasetId?', component: { template: '<div />' } }],
    });
    await router.push(`/knowledge/${dataset.id}`);
    await router.isReady();
    const page = mount(KnowledgePage, {
      global: {
        plugins: [pinia, router],
        stubs: { ElDialog: true, ElInput: true },
      },
    });
    mountedPages.push(page);
    await flushPromises();
    return page;
  }

  function fileInput(page: ReturnType<typeof mount>) {
    return page.get('input.knowledge-upload-input[type="file"]').element as HTMLInputElement;
  }

  async function choose(page: ReturnType<typeof mount>, file: File) {
    await page.get('.knowledge-upload-trigger').trigger('click');
    const input = fileInput(page);
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
  }

  it('supports first, second, third, and same-file selections after success', async () => {
    const page = await mountPage();
    const input = fileInput(page);
    const openPicker = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    const selections = [
      new File(['one'], '第一份.txt', { type: 'text/plain' }),
      new File(['two'], 'second.pdf', { type: 'application/pdf' }),
      new File(['three'], '第三份.md', { type: 'text/markdown' }),
      new File(['three'], '第三份.md', { type: 'text/markdown' }),
    ];

    for (const [index, file] of selections.entries()) {
      await choose(page, file);
      expect(page.get('.knowledge-upload-trigger').attributes('disabled')).toBeUndefined();
      expect(openPicker).toHaveBeenCalledTimes(index + 1);
    }

    expect(apiMocks.uploadDocument).toHaveBeenCalledTimes(4);
    expect(apiMocks.uploadDocument.mock.calls.map((call) => (call[2] as File).name)).toEqual(
      selections.map((file) => file.name),
    );
    expect(page.text()).toContain('第一份.txt');
    expect(page.text()).toContain('第三份.md');
    expect(page.text()).toContain('上传成功');
    expect(page.findAll('.knowledge-document').map((item) => item.text())).toHaveLength(4);
  });

  it('reopens after picker cancellation, server rejection, and upload failure', async () => {
    const page = await mountPage();
    const input = fileInput(page);
    const openPicker = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    const button = page.get('.knowledge-upload-trigger');

    await button.trigger('click');
    await button.trigger('click');
    expect(openPicker).toHaveBeenCalledTimes(1);
    expect((button.element as HTMLButtonElement).disabled).toBe(true);

    input.dispatchEvent(new Event('cancel', { bubbles: true }));
    await flushPromises();
    expect((button.element as HTMLButtonElement).disabled).toBe(false);
    await button.trigger('click');
    expect(openPicker).toHaveBeenCalledTimes(2);

    for (const rejected of ['invalid.exe', 'oversize.txt', 'network-failure.txt']) {
      const file = new File(['test'], rejected, { type: 'text/plain' });
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await flushPromises();
      expect((button.element as HTMLButtonElement).disabled).toBe(false);
      expect(page.text()).toContain(rejected);
      await button.trigger('click');
    }

    const valid = new File(['recovered'], '重试后成功.txt', { type: 'text/plain' });
    Object.defineProperty(input, 'files', { configurable: true, value: [valid] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
    expect(apiMocks.uploadDocument).toHaveBeenCalledTimes(4);
    expect(page.text()).toContain('重试后成功.txt');
    expect(page.text()).toContain('上传成功');
  });

  it('keeps the picker available during another upload and after page remount', async () => {
    const page = await mountPage();
    const input = fileInput(page);
    const openPicker = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    let finishFirst!: (document: DocumentRecord) => void;
    apiMocks.uploadDocument.mockImplementationOnce(async () => {
      return await new Promise<DocumentRecord>((resolve) => {
        finishFirst = resolve;
      }).then((record) => {
        persistedDocuments = [record, ...persistedDocuments];
        return record;
      });
    });

    await page.get('.knowledge-upload-trigger').trigger('click');
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['pending'], 'pending.txt', { type: 'text/plain' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
    expect((page.get('.knowledge-upload-trigger').element as HTMLButtonElement).disabled).toBe(
      false,
    );

    await page.get('.knowledge-upload-trigger').trigger('click');
    expect(openPicker).toHaveBeenCalledTimes(2);
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['next'], 'while-pending.txt', { type: 'text/plain' })],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
    finishFirst(documentRecord('pending.txt', 'document-pending'));
    await flushPromises();

    expect(apiMocks.uploadDocument).toHaveBeenCalledTimes(2);
    expect(persistedDocuments.map((item) => item.name)).toEqual([
      'pending.txt',
      'while-pending.txt',
    ]);

    page.unmount();
    const refreshedPage = await mountPage();
    expect(refreshedPage.findAll('.knowledge-document')).toHaveLength(2);
    await choose(
      refreshedPage,
      new File(['after refresh'], 'refresh-后.txt', { type: 'text/plain' }),
    );
    expect(apiMocks.uploadDocument).toHaveBeenCalledTimes(3);
    expect(refreshedPage.text()).toContain('refresh-后.txt');
  });

  it('starts indexing through the service and exposes a mock-only retrieval test', async () => {
    const document = documentRecord('index-this.txt', 'document-index');
    persistedDocuments = [document];
    const page = await mountPage();
    apiMocks.startDocumentIndex.mockResolvedValue({
      id: 'index-version-1',
      version: 1,
      status: 'queued',
      provider: 'mock',
      model: 'mock-hash-bow-384',
      dimension: 384,
      embeddingVersion: 'mock-hash-bow-v1',
      chunkSize: 1200,
      chunkOverlap: 150,
      chunkCount: 0,
      extractedCharacters: 0,
      pageCount: null,
      errorStage: null,
      errorCode: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
    });

    await page
      .get('.knowledge-document__actions')
      .get('button.doc-action-pill.is-primary')
      .trigger('click');
    await flushPromises();
    expect(apiMocks.startDocumentIndex).toHaveBeenCalledWith(
      'workspace-1',
      dataset.id,
      'document-index',
    );
    expect(apiMocks.showSuccess).toHaveBeenCalledWith('文档索引任务已提交。');

    await page.get('.knowledge-search__input').setValue('中文文档索引');
    await page.get('form.knowledge-search').trigger('submit');
    await flushPromises();
    expect(apiMocks.searchDataset).toHaveBeenCalledWith(
      'workspace-1',
      dataset.id,
      '中文文档索引',
      5,
    );
    expect(page.text()).toContain('MockEmbedding 仅验证管线。');
  });

  it('redirects back to knowledge list when opening a soft-deleted dataset detail (404)', async () => {
    const { ApiError } = await import('@/api/http');
    apiMocks.getDataset.mockRejectedValueOnce(
      new ApiError('知识库不存在或已删除。', 404, 'DATASET_NOT_FOUND'),
    );
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/knowledge', name: 'knowledge-list', component: { template: '<div />' } },
        {
          path: '/knowledge/:datasetId',
          name: 'knowledge-detail',
          component: { template: '<div />' },
        },
      ],
    });
    await router.push('/knowledge/deleted-id');
    await router.isReady();
    const page = mount(KnowledgePage, {
      global: {
        plugins: [pinia, router],
        stubs: { ElDialog: true, ElInput: true },
      },
    });
    mountedPages.push(page);
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('knowledge-list');
    expect(page.text()).toContain('知识库不存在或已删除');
  });
});
