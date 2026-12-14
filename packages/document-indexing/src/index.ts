import { createHash } from 'node:crypto';

export const MOCK_EMBEDDING_PROVIDER = 'mock';
export const MOCK_EMBEDDING_MODEL = 'mock-hash-bow-384';
export const MOCK_EMBEDDING_VERSION = 'mock-hash-bow-v1';
export const MOCK_EMBEDDING_DIMENSION = 384;
export const EMBEDDING_MAX_INPUT_CHARS = 4_000;
export const EMBEDDING_MAX_BATCH_ITEMS = 32;
export const EMBEDDING_MAX_BATCH_CHARS = 32_000;
export const DEFAULT_CHUNK_SIZE = 1_200;
export const DEFAULT_CHUNK_OVERLAP = 150;

export interface TextSegment {
  text: string;
  pageNumber?: number;
}

export interface ChunkOptions {
  chunkSize: number;
  chunkOverlap: number;
  maxChunks?: number;
}

export interface IndexedChunk {
  chunkIndex: number;
  text: string;
  charCount: number;
  pageNumber: number | null;
  sourceStart: number;
  sourceEnd: number;
  contentHash: string;
}

export interface EmbeddingProvider {
  readonly provider: string;
  readonly model: string;
  readonly dimension: number;
  readonly embeddingVersion: string;
  readonly maxInputChars: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}

export class IndexingError extends Error {
  constructor(
    readonly code: string,
    readonly stage: 'parse' | 'chunk' | 'embedding' | 'index',
    message: string,
  ) {
    super(message);
    this.name = 'IndexingError';
  }
}

const utf8Encoder = new TextEncoder();

function adjustHighSurrogateBoundary(text: string, index: number, minIndex: number): number {
  if (index <= minIndex || index >= text.length) return index;
  const prev = text.charCodeAt(index - 1);
  if (prev >= 0xd800 && prev <= 0xdbff) return index - 1;
  return index;
}

function adjustLowSurrogateStart(text: string, index: number): number {
  if (index >= text.length) return index;
  const code = text.charCodeAt(index);
  if (code >= 0xdc00 && code <= 0xdfff) return index + 1;
  return index;
}

export function chunkTextSegments(
  segments: readonly TextSegment[],
  options: ChunkOptions,
): IndexedChunk[] {
  const maxChunks = options.maxChunks ?? 5_000;
  if (!Number.isInteger(options.chunkSize) || options.chunkSize < 64 || options.chunkSize > 4_000) {
    throw new IndexingError(
      'CHUNK_SIZE_INVALID',
      'chunk',
      'Chunk size must be 64–4000 characters.',
    );
  }
  if (
    !Number.isInteger(options.chunkOverlap) ||
    options.chunkOverlap < 0 ||
    options.chunkOverlap >= options.chunkSize
  ) {
    throw new IndexingError(
      'CHUNK_OVERLAP_INVALID',
      'chunk',
      'Chunk overlap must be at least zero and smaller than chunk size.',
    );
  }
  if (!Number.isInteger(maxChunks) || maxChunks < 1 || maxChunks > 10_000) {
    throw new IndexingError('CHUNK_LIMIT_INVALID', 'chunk', 'Maximum chunk count is invalid.');
  }

  const chunks: IndexedChunk[] = [];
  let sourceOffset = 0;
  for (const segment of segments) {
    const normalized = normalizeExtractedText(segment.text);
    const baseOffset = sourceOffset;
    sourceOffset += normalized.length + 1;
    const trimmed = normalized.trim();
    if (!trimmed) continue;

    let cursor = 0;
    while (cursor < normalized.length) {
      const start = skipWhitespace(normalized, cursor);
      if (start >= normalized.length) break;
      const hardEnd = adjustHighSurrogateBoundary(
        normalized,
        Math.min(start + options.chunkSize, normalized.length),
        start + 1,
      );
      const end = adjustHighSurrogateBoundary(
        normalized,
        hardEnd < normalized.length ? preferredBoundary(normalized, start, hardEnd) : hardEnd,
        start + 1,
      );
      const contentStart = skipWhitespace(normalized, start);
      const contentEnd = trimEnd(normalized, end, contentStart);
      if (contentEnd > contentStart) {
        const text = normalized.slice(contentStart, contentEnd);
        chunks.push({
          chunkIndex: chunks.length,
          text,
          charCount: [...text].length,
          pageNumber: Number.isInteger(segment.pageNumber) ? segment.pageNumber! : null,
          sourceStart: baseOffset + contentStart,
          sourceEnd: baseOffset + contentEnd,
          contentHash: createHash('sha256').update(text, 'utf8').digest('hex'),
        });
        if (chunks.length > maxChunks) {
          throw new IndexingError(
            'CHUNK_COUNT_LIMIT',
            'chunk',
            `The document exceeds the ${maxChunks} chunk processing limit.`,
          );
        }
      }
      if (end >= normalized.length) break;
      const proposed = adjustLowSurrogateStart(
        normalized,
        Math.max(start + 1, end - options.chunkOverlap),
      );
      cursor = skipWhitespace(normalized, proposed);
    }
  }
  return chunks;
}

export function normalizeExtractedText(input: string): string {
  const withoutControlCharacters = input.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu,
    '',
  );
  return withoutControlCharacters
    .replace(/^\uFEFF/u, '')
    .replace(/\r\n?/gu, '\n')
    .normalize('NFC');
}

export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly provider = MOCK_EMBEDDING_PROVIDER;
  readonly model = MOCK_EMBEDDING_MODEL;
  readonly dimension = MOCK_EMBEDDING_DIMENSION;
  readonly embeddingVersion = MOCK_EMBEDDING_VERSION;
  readonly maxInputChars = EMBEDDING_MAX_INPUT_CHARS;

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length > EMBEDDING_MAX_BATCH_ITEMS) {
      throw new IndexingError(
        'EMBEDDING_BATCH_LIMIT',
        'embedding',
        'Embedding batch is too large.',
      );
    }
    const totalChars = texts.reduce((sum, text) => sum + [...text].length, 0);
    if (totalChars > EMBEDDING_MAX_BATCH_CHARS) {
      throw new IndexingError(
        'EMBEDDING_BATCH_LIMIT',
        'embedding',
        'Embedding batch is too large.',
      );
    }
    return texts.map((text) => this.embedOne(text));
  }

  private embedOne(input: string): number[] {
    const text = normalizeExtractedText(input).trim().toLocaleLowerCase('und');
    const charCount = [...text].length;
    if (!charCount || charCount > this.maxInputChars) {
      throw new IndexingError(
        charCount ? 'EMBEDDING_INPUT_LIMIT' : 'EMBEDDING_INPUT_EMPTY',
        'embedding',
        charCount
          ? 'An embedding input exceeds the character limit.'
          : 'An embedding input is empty.',
      );
    }

    const vector = Array.from({ length: this.dimension }, () => 0);
    for (const token of tokenize(text)) {
      const hash = fnv1a(token);
      const index = hash % this.dimension;
      vector[index] = vector[index]! + ((hash & 0x8000_0000) !== 0 ? -1 : 1);
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (!norm) throw new IndexingError('EMBEDDING_INPUT_EMPTY', 'embedding', 'No tokens to embed.');
    return vector.map((value) => value / norm);
  }
}

export function loadEmbeddingProvider(
  environment: { DOCUMENT_EMBEDDING_PROVIDER?: string } = {},
): EmbeddingProvider {
  const configured = environment.DOCUMENT_EMBEDDING_PROVIDER ?? 'mock';
  if (configured !== 'mock') {
    throw new IndexingError(
      'EMBEDDING_PROVIDER_UNSUPPORTED',
      'embedding',
      'Only the deterministic mock embedding provider is configured for this stage.',
    );
  }
  return new MockEmbeddingProvider();
}

export function validateEmbedding(vector: readonly number[], dimension: number): void {
  if (vector.length !== dimension) {
    throw new IndexingError(
      'EMBEDDING_DIMENSION_MISMATCH',
      'embedding',
      'Embedding dimension mismatch.',
    );
  }
  if (vector.some((value) => !Number.isFinite(value))) {
    throw new IndexingError(
      'EMBEDDING_VALUE_INVALID',
      'embedding',
      'Embedding contains non-finite values.',
    );
  }
}

function preferredBoundary(text: string, start: number, hardEnd: number): number {
  const floor = Math.max(start + 1, hardEnd - Math.floor((hardEnd - start) * 0.35));
  let fallback = -1;
  for (let index = hardEnd - 1; index >= floor; index -= 1) {
    const ch = text[index]!;
    if (ch === '\n') return index + 1;
    if (fallback < 0 && '。！？!?；;.,， '.includes(ch)) {
      fallback = index + 1;
    }
  }
  return fallback > start ? fallback : hardEnd;
}

function skipWhitespace(text: string, index: number): number {
  while (index < text.length && /\s/u.test(text[index]!)) index += 1;
  return index;
}

function trimEnd(text: string, end: number, start: number): number {
  while (end > start && /\s/u.test(text[end - 1]!)) end -= 1;
  return end;
}

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const blocks = text.match(/[\u3400-\u9fff\uf900-\ufaff]+|[\p{L}\p{N}_-]+/gu) ?? [];
  for (const block of blocks) {
    if (/^[\u3400-\u9fff\uf900-\ufaff]+$/u.test(block)) {
      const chars = [...block];
      tokens.push(...chars);
      for (let index = 0; index < chars.length - 1; index += 1) {
        tokens.push(chars[index]! + chars[index + 1]!);
      }
    } else {
      tokens.push(block);
    }
  }
  return tokens;
}

function fnv1a(value: string): number {
  let hash = 0x811c9dc5;
  for (const byte of utf8Encoder.encode(value)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
