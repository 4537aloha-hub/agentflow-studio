import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { IndexingError, normalizeExtractedText } from '@agentflow/document-indexing';
import { documentFormat } from './file-reader.js';
import type { StoredDocumentRecord } from './file-reader.js';

const MAX_EXTRACTED_CHARACTERS = 5_000_000;
const MAX_PDF_PAGES = 2_000;
const PDF_TIMEOUT_MS = 30_000;

export interface ParsedDocument {
  segments: Array<{ text: string; pageNumber?: number }>;
  extractedCharacters: number;
  pageCount: number | null;
}

export async function parseStoredDocument(
  record: StoredDocumentRecord,
  bytes: Buffer,
): Promise<ParsedDocument> {
  const format = documentFormat(record);
  if (format === 'text') return parseUtf8Text(bytes);
  return parsePdf(bytes);
}

function countCodePoints(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) index += 1;
    }
    count += 1;
  }
  return count;
}

function withDeadline<T>(promise: Promise<T>, deadlineMs: number): Promise<T> {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 0) {
    return Promise.reject(
      new IndexingError('PDF_PROCESSING_TIMEOUT', 'parse', 'PDF 解析超过时间限制。'),
    );
  }
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new IndexingError('PDF_PROCESSING_TIMEOUT', 'parse', 'PDF 解析超过时间限制。')),
      remaining,
    );
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function parseUtf8Text(bytes: Buffer): ParsedDocument {
  if (!bytes.byteLength) {
    throw new IndexingError('DOCUMENT_TEXT_EMPTY', 'parse', '文档没有可解析的文本内容。');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new IndexingError(
      'DOCUMENT_TEXT_ENCODING_INVALID',
      'parse',
      'TXT/Markdown 必须使用有效的 UTF-8 编码。',
    );
  }
  const normalized = normalizeExtractedText(text);
  if (!normalized.trim()) {
    throw new IndexingError('DOCUMENT_TEXT_EMPTY', 'parse', '文档没有可解析的文本内容。');
  }
  const extractedCharacters = countCodePoints(normalized);
  if (extractedCharacters > MAX_EXTRACTED_CHARACTERS) {
    throw new IndexingError('DOCUMENT_TEXT_LIMIT', 'parse', '提取文本超过单文档处理上限。');
  }
  return {
    segments: [{ text: normalized }],
    extractedCharacters,
    pageCount: null,
  };
}

async function parsePdf(bytes: Buffer): Promise<ParsedDocument> {
  let loadingTask: PDFDocumentLoadingTask | undefined;
  let document: PDFDocumentProxy | undefined;
  const deadlineMs = Date.now() + PDF_TIMEOUT_MS;
  try {
    loadingTask = getDocument({
      data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      disableFontFace: true,
      enableXfa: false,
      stopAtErrors: true,
      useSystemFonts: false,
      useWasm: false,
      useWorkerFetch: false,
      verbosity: 0,
    });
    document = await withDeadline(loadingTask.promise, deadlineMs);
    if (document.numPages < 1) {
      throw new IndexingError('PDF_NO_PAGES', 'parse', 'PDF 没有可读取的页面。');
    }
    if (document.numPages > MAX_PDF_PAGES) {
      throw new IndexingError(
        'PDF_PAGE_LIMIT',
        'parse',
        `PDF 页面数超过 ${MAX_PDF_PAGES} 页处理上限。`,
      );
    }

    const segments: ParsedDocument['segments'] = [];
    let extractedCharacters = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await withDeadline(document.getPage(pageNumber), deadlineMs);
      try {
        const content = await withDeadline(
          page.getTextContent({ includeMarkedContent: false }),
          deadlineMs,
        );
        const text = content.items
          .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : ''))
          .join('')
          .trim();
        if (text) {
          const normalized = normalizeExtractedText(text);
          extractedCharacters += countCodePoints(normalized);
          if (extractedCharacters > MAX_EXTRACTED_CHARACTERS) {
            throw new IndexingError('DOCUMENT_TEXT_LIMIT', 'parse', '提取文本超过单文档处理上限。');
          }
          segments.push({ text: normalized, pageNumber });
        }
      } finally {
        page.cleanup();
      }
    }
    if (!segments.length) {
      throw new IndexingError(
        'PDF_NO_EXTRACTABLE_TEXT',
        'parse',
        'PDF 没有可提取的文本；扫描件 OCR 尚未支持。',
      );
    }
    return { segments, extractedCharacters, pageCount: document.numPages };
  } catch (error) {
    if (error instanceof IndexingError) throw error;
    const errorName =
      error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
    if (errorName === 'PasswordException') {
      throw new IndexingError('PDF_ENCRYPTED', 'parse', '加密 PDF 暂不支持解析。');
    }
    throw new IndexingError('PDF_PARSE_FAILED', 'parse', 'PDF 文件损坏或无法解析。');
  } finally {
    await loadingTask?.destroy().catch(() => undefined);
  }
}
