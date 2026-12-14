import { describe, expect, it, vi } from 'vitest';
import {
  EMBEDDING_MAX_BATCH_CHARS,
  EMBEDDING_MAX_BATCH_ITEMS,
  MockEmbeddingProvider,
} from '@agentflow/document-indexing';
import type { EmbeddingProvider, IndexedChunk } from '@agentflow/document-indexing';
import { embedChunks } from '../src/ingestion/document-index-processor.js';

function makeChunk(chunkIndex: number, text: string): IndexedChunk {
  return {
    chunkIndex,
    text,
    charCount: [...text].length,
    pageNumber: null,
    sourceStart: chunkIndex * 100,
    sourceEnd: chunkIndex * 100 + text.length,
    contentHash: String(chunkIndex).padStart(64, '0'),
  };
}

describe('embedChunks batching', () => {
  it('advances by batch size and respects both item and character batch limits', async () => {
    const baseProvider = new MockEmbeddingProvider();
    const observedBatches: number[] = [];
    const provider: EmbeddingProvider = {
      provider: baseProvider.provider,
      model: baseProvider.model,
      dimension: baseProvider.dimension,
      embeddingVersion: baseProvider.embeddingVersion,
      maxInputChars: baseProvider.maxInputChars,
      async embed(texts) {
        observedBatches.push(texts.length);
        const totalChars = texts.reduce((sum, item) => sum + [...item].length, 0);
        expect(texts.length).toBeLessThanOrEqual(EMBEDDING_MAX_BATCH_ITEMS);
        expect(totalChars).toBeLessThanOrEqual(EMBEDDING_MAX_BATCH_CHARS);
        return baseProvider.embed(texts);
      },
    };
    const renewLease = vi.fn(async () => undefined);
    // 40 chunks * 1200 chars = 48,000 chars (> 32,000 batch char limit and > 32 item limit)
    const chunks = Array.from({ length: 40 }, (_, index) =>
      makeChunk(index, `chunk-${index}-` + 'x'.repeat(1_200 - `chunk-${index}-`.length)),
    );

    const vectors = await embedChunks(provider, chunks, renewLease);

    expect(vectors).toHaveLength(chunks.length);
    expect(observedBatches.reduce((sum, count) => sum + count, 0)).toBe(chunks.length);
    expect(observedBatches.length).toBe(2);
    expect(renewLease).toHaveBeenCalledTimes(observedBatches.length);

    // Verify vector alignment: first and last vectors match independent single-chunk embeddings.
    const [firstExpected] = await baseProvider.embed([chunks[0]!.text]);
    const [lastExpected] = await baseProvider.embed([chunks[39]!.text]);
    expect(vectors[0]).toEqual(firstExpected);
    expect(vectors[39]).toEqual(lastExpected);
  });
});
