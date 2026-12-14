import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import CitationPanel from './CitationPanel.vue';
import type { GroundedCitation } from './CitationPanel.vue';

const listDocumentChunks = vi.fn();

vi.mock('@/api/datasets', () => ({
  listDocumentChunks: (...args: unknown[]) => listDocumentChunks(...args),
  downloadDocument: vi.fn(),
}));

describe('CitationPanel', () => {
  it('renders grounded page numbers for PDF citations and chunk offsets without fabricating pages for unpaged docs', () => {
    const citations: GroundedCitation[] = [
      {
        nodeId: 'knowledge',
        datasetId: 'ds-1',
        documentId: 'doc-pdf',
        documentName: '运维手册.pdf',
        chunkId: 'chunk-pdf-2',
        chunkIndex: 1,
        page: 2,
        excerpt: 'Worker 通过 BullMQ 消费任务。',
        sourceStart: 80,
        sourceEnd: 140,
        score: 0.785,
        indexVersion: 1,
      },
      {
        nodeId: 'knowledge',
        datasetId: 'ds-1',
        documentId: 'doc-txt',
        documentName: '架构评审纪要.txt',
        chunkId: 'chunk-txt-1',
        chunkIndex: 0,
        excerpt: '无页码文档不得虚构页码。',
        sourceStart: 0,
        sourceEnd: 42,
        score: 0.612,
        indexVersion: 2,
      },
    ];

    const wrapper = mount(CitationPanel, {
      props: {
        workspaceId: 'ws-1',
        citations,
        notice: '当前为确定性 MockEmbedding 测试管线，不代表真实语义检索质量。',
      },
      global: {
        stubs: {
          RouterLink: { template: '<a><slot /></a>' },
          ElDialog: { template: '<div v-if="modelValue"><slot /></div>', props: ['modelValue'] },
        },
      },
    });

    const items = wrapper.findAll('.citation-item');
    expect(items).toHaveLength(2);
    expect(items[0]!.text()).toContain('运维手册.pdf');
    expect(items[0]!.text()).toContain('第 2 页');
    expect(items[0]!.text()).toContain('相似度 0.785');

    expect(items[1]!.text()).toContain('架构评审纪要.txt');
    expect(items[1]!.text()).toContain('分块 #1 · 字符 0–42');
    expect(items[1]!.text()).not.toMatch(/第\s*\d+\s*页/u);
  });

  it('loads and highlights the matched chunk when previewing a citation', async () => {
    listDocumentChunks.mockResolvedValueOnce({
      index: {
        id: 'ver-1',
        version: 1,
        status: 'completed',
        provider: 'mock',
        model: 'mock-hash-bow-384',
        dimension: 384,
        embeddingVersion: 'mock-hash-bow-v1',
        chunkSize: 1200,
        chunkOverlap: 150,
        chunkCount: 2,
        extractedCharacters: 200,
        pageCount: 2,
        errorStage: null,
        errorCode: null,
        errorMessage: null,
        finishedAt: '2026-12-14T12:00:00.000Z',
        createdAt: '2026-12-14T12:00:00.000Z',
      },
      items: [
        {
          id: 'chunk-pdf-2',
          chunkIndex: 1,
          text: 'Worker 通过 BullMQ 消费任务。',
          charCount: 18,
          pageNumber: 2,
          sourceStart: 80,
          sourceEnd: 140,
          contentHash: 'a'.repeat(64),
        },
      ],
      page: 1,
      pageSize: 20,
      total: 1,
    });

    const wrapper = mount(CitationPanel, {
      props: {
        workspaceId: 'ws-1',
        citations: [
          {
            nodeId: 'knowledge',
            datasetId: 'ds-1',
            documentId: 'doc-pdf',
            documentName: '运维手册.pdf',
            chunkId: 'chunk-pdf-2',
            chunkIndex: 1,
            page: 2,
            excerpt: 'Worker 通过 BullMQ 消费任务。',
            sourceStart: 80,
            sourceEnd: 140,
            score: 0.785,
            indexVersion: 1,
          },
        ],
      },
      global: {
        stubs: {
          RouterLink: { template: '<a><slot /></a>' },
          ElDialog: { template: '<div v-if="modelValue"><slot /></div>', props: ['modelValue'] },
        },
      },
    });

    await wrapper.find('button').trigger('click');
    await Promise.resolve();
    await Promise.resolve();

    expect(listDocumentChunks).toHaveBeenCalledWith('ws-1', 'ds-1', 'doc-pdf', 1);
    expect(wrapper.find('.citation-preview-chunk--matched').exists()).toBe(true);
    expect(wrapper.text()).toContain('命中证据');
    expect(wrapper.text()).toContain('第 2 页');
  });
});
