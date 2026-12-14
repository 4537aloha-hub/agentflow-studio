import { describe, expect, it } from 'vitest';
import {
  chunkTextSegments,
  IndexingError,
  MockEmbeddingProvider,
  normalizeExtractedText,
  validateEmbedding,
} from '../src/index.js';

describe('document chunking', () => {
  it('normalizes BOM and newlines while keeping Chinese text and page provenance', () => {
    const chunks = chunkTextSegments(
      [
        { pageNumber: 1, text: '\uFEFF第一段。\r\n第二段。' },
        { pageNumber: 2, text: '第三段。' },
      ],
      { chunkSize: 64, chunkOverlap: 0 },
    );

    expect(chunks.map(({ text, pageNumber }) => [text, pageNumber])).toEqual([
      ['第一段。\n第二段。', 1],
      ['第三段。', 2],
    ]);
  });

  it('creates deterministic ordered chunks with configured overlap', () => {
    const input = [
      { text: 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo. '.repeat(8) },
    ];
    const options = { chunkSize: 64, chunkOverlap: 12 };
    const first = chunkTextSegments(input, options);
    const second = chunkTextSegments(input, options);

    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThan(2);
    expect(first.map((chunk) => chunk.chunkIndex)).toEqual(first.map((_, index) => index));
    expect(first.every((chunk) => chunk.charCount <= options.chunkSize)).toBe(true);
    expect(first[0]!.sourceEnd).toBeGreaterThan(first[1]!.sourceStart);
    expect(first.every((chunk) => /^[0-9a-f]{64}$/u.test(chunk.contentHash))).toBe(true);
  });

  it('returns no chunks for empty text and rejects invalid limits', () => {
    expect(chunkTextSegments([{ text: ' \n\t ' }], { chunkSize: 100, chunkOverlap: 0 })).toEqual(
      [],
    );
    expect(() => chunkTextSegments([{ text: 'x' }], { chunkSize: 0, chunkOverlap: 0 })).toThrow(
      '64–4000',
    );
    expect(() => chunkTextSegments([{ text: 'x' }], { chunkSize: 64, chunkOverlap: 64 })).toThrow(
      'smaller than chunk size',
    );
    expect(() =>
      chunkTextSegments([{ text: 'x'.repeat(1_000) }], {
        chunkSize: 64,
        chunkOverlap: 0,
        maxChunks: 2,
      }),
    ).toThrow('chunk processing limit');
  });

  it('removes control characters without executing Markdown or embedded HTML', () => {
    expect(normalizeExtractedText('\uFEFFA\u0000B\rC')).toBe('AB\nC');
    expect(
      chunkTextSegments([{ text: '<script>alert(1)</script>\n# Title' }], {
        chunkSize: 64,
        chunkOverlap: 0,
      })[0]?.text,
    ).toBe('<script>alert(1)</script>\n# Title');
  });

  it('preserves UTF-16 surrogate pairs and prefers the boundary closest to chunkSize', () => {
    const emojiText = '😀'.repeat(50);
    const chunks = chunkTextSegments([{ text: emojiText }], { chunkSize: 65, chunkOverlap: 5 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.includes('\uFFFD')).toBe(false);
      expect(Buffer.from(chunk.text, 'utf8').toString('utf8')).toBe(chunk.text);
    }

    const sentenceText = `${'甲'.repeat(45)}。${'乙'.repeat(12)}。${'丙'.repeat(30)}`;
    const sentenceChunks = chunkTextSegments([{ text: sentenceText }], {
      chunkSize: 64,
      chunkOverlap: 0,
    });
    expect(sentenceChunks[0]?.text).toBe(`${'甲'.repeat(45)}。${'乙'.repeat(12)}。`);
  });
});

describe('deterministic mock embeddings', () => {
  const provider = new MockEmbeddingProvider();

  it('returns repeatable normalized finite vectors with stable metadata', async () => {
    const [first] = await provider.embed(['工作流文档检索测试']);
    const [second] = await provider.embed(['工作流文档检索测试']);

    expect(provider).toMatchObject({
      provider: 'mock',
      model: 'mock-hash-bow-384',
      dimension: 384,
      embeddingVersion: 'mock-hash-bow-v1',
    });
    expect(first).toEqual(second);
    expect(first).toHaveLength(provider.dimension);
    expect(first!.every(Number.isFinite)).toBe(true);
    expect(Math.sqrt(first!.reduce((sum, value) => sum + value * value, 0))).toBeCloseTo(1);
  });

  it('produces overlapping Chinese term vectors without claiming semantic embeddings', async () => {
    const [document] = await provider.embed(['AgentFlow 工作流检索说明']);
    const [query] = await provider.embed(['工作流检索']);
    const similarity = document!.reduce((sum, value, index) => sum + value * query![index]!, 0);

    expect(similarity).toBeGreaterThan(0);
    expect(provider.model).toContain('mock');
  });

  it('enforces input, batch and vector shape limits', async () => {
    await expect(provider.embed([''])).rejects.toBeInstanceOf(IndexingError);
    await expect(provider.embed(['x'.repeat(provider.maxInputChars + 1)])).rejects.toMatchObject({
      code: 'EMBEDDING_INPUT_LIMIT',
    });
    await expect(provider.embed(Array.from({ length: 33 }, () => 'x'))).rejects.toMatchObject({
      code: 'EMBEDDING_BATCH_LIMIT',
    });
    expect(() => validateEmbedding([0, Number.NaN], 2)).toThrow('non-finite');
    expect(() => validateEmbedding([0], 2)).toThrow('dimension mismatch');
  });
});
