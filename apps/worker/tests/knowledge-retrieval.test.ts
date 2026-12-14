import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chunkTextSegments, MockEmbeddingProvider } from '@agentflow/document-indexing';
import { buildKnowledgeResponse } from '../src/knowledge/retrieval.js';
import type { RetrievedChunkRow } from '../src/knowledge/retrieval.js';

interface EvalFixture {
  version: string;
  documents: Array<{
    id: string;
    name: string;
    hasPageNumbers: boolean;
    segments: Array<{ text: string; pageNumber?: number }>;
  }>;
  questions: Array<{
    id: string;
    question: string;
    minScore: number;
    expectedDocumentId: string | null;
    expectedEvidence: string | null;
    expectPage: number | null;
  }>;
}

const currentDir = dirname(fileURLToPath(import.meta.url));
const evalPath = resolve(currentDir, '../../../docs/testing/rag-eval-5c.json');
const evalFixture = JSON.parse(readFileSync(evalPath, 'utf8')) as EvalFixture;

function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    sum += left[index]! * right[index]!;
  }
  return sum;
}

describe('5C RAG retrieval evaluation dataset and citation grounding', () => {
  it('evaluates all 6 benchmark questions with traceable citations and zero fabricated pages', async () => {
    const provider = new MockEmbeddingProvider();
    const datasetId = '11111111-1111-4111-8111-111111111111';
    const corpus: Array<{
      documentId: string;
      documentName: string;
      chunkId: string;
      chunkIndex: number;
      text: string;
      pageNumber: number | null;
      sourceStart: number;
      sourceEnd: number;
      vector: number[];
    }> = [];

    for (const doc of evalFixture.documents) {
      const chunks = chunkTextSegments(doc.segments, { chunkSize: 1200, chunkOverlap: 150 });
      const vectors = await provider.embed(chunks.map((chunk) => chunk.text));
      chunks.forEach((chunk, index) => {
        corpus.push({
          documentId: doc.id,
          documentName: doc.name,
          chunkId: `${doc.id}-chunk-${chunk.chunkIndex}`,
          chunkIndex: chunk.chunkIndex,
          text: chunk.text,
          pageNumber: chunk.pageNumber,
          sourceStart: chunk.sourceStart,
          sourceEnd: chunk.sourceEnd,
          vector: vectors[index]!,
        });
      });
    }

    expect(evalFixture.questions.length).toBeGreaterThanOrEqual(5);

    for (const item of evalFixture.questions) {
      const [queryVector] = await provider.embed([item.question]);
      const ranked: RetrievedChunkRow[] = corpus
        .map((entry) => ({
          documentId: entry.documentId,
          documentName: entry.documentName,
          chunkId: entry.chunkId,
          chunkIndex: entry.chunkIndex,
          text: entry.text,
          pageNumber: entry.pageNumber,
          sourceStart: entry.sourceStart,
          sourceEnd: entry.sourceEnd,
          indexVersion: 1,
          similarityScore: cosineSimilarity(queryVector!, entry.vector),
        }))
        .sort((left, right) => right.similarityScore - left.similarityScore)
        .slice(0, 5);

      const response = buildKnowledgeResponse({
        datasetId,
        rows: ranked,
        minScore: item.minScore,
        provider,
      });

      if (item.expectedDocumentId === null) {
        expect(response.hitCount).toBe(0);
        expect(response.citations).toEqual([]);
        expect(response.context).toContain('不得编造文档名、内容或页码');
        continue;
      }

      expect(response.hitCount).toBeGreaterThan(0);
      const top = response.citations[0]!;
      expect(top.documentId).toBe(item.expectedDocumentId);
      expect(top.excerpt).toContain(item.expectedEvidence!);
      if (item.expectPage !== null) {
        expect(top.page).toBe(item.expectPage);
        expect(response.context).toContain(`第 ${item.expectPage} 页`);
      } else {
        expect(top.page).toBeUndefined();
        expect('page' in top).toBe(false);
        expect(response.context).toContain(`分块 #${top.chunkIndex + 1}`);
      }
      // Every citation must correspond to a real indexed chunk in the corpus.
      for (const citation of response.citations) {
        const real = corpus.find((entry) => entry.chunkId === citation.chunkId);
        expect(real).toBeDefined();
        expect(citation.documentName).toBe(real!.documentName);
        expect(citation.page ?? null).toBe(real!.pageNumber);
      }
    }
  });
});
