import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { IndexingError } from '@agentflow/document-indexing';
import { parseStoredDocument } from '../src/ingestion/document-parser.js';
import { readStoredDocument } from '../src/ingestion/file-reader.js';

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('stored document parsing', () => {
  it('parses UTF-8 TXT and Markdown without executing embedded HTML', async () => {
    const txt = await parseStoredDocument(
      file('note.txt', 'text/plain'),
      Buffer.from('\uFEFF第一段\r\n第二段', 'utf8'),
    );
    const markdown = await parseStoredDocument(
      file('readme.md', 'text/markdown'),
      Buffer.from('# 标题\n<script>ignored()</script>', 'utf8'),
    );

    expect(txt).toMatchObject({ extractedCharacters: 7, pageCount: null });
    expect(txt.segments[0]?.text).toBe('第一段\n第二段');
    expect(markdown.segments[0]?.text).toContain('<script>ignored()</script>');
  });

  it('rejects unsupported text encodings and empty extraction', async () => {
    await expect(
      parseStoredDocument(file('invalid.txt', 'text/plain'), Buffer.from([0xff, 0xfe])),
    ).rejects.toMatchObject({ code: 'DOCUMENT_TEXT_ENCODING_INVALID', stage: 'parse' });
    await expect(
      parseStoredDocument(file('empty.txt', 'text/plain'), Buffer.from('\uFEFF \r\n', 'utf8')),
    ).rejects.toMatchObject({ code: 'DOCUMENT_TEXT_EMPTY', stage: 'parse' });
  });

  it('extracts ordered page text from a multi-page PDF', async () => {
    const parsed = await parseStoredDocument(
      file('sample.pdf', 'application/pdf'),
      createPdf(['First page text', 'Second page text']),
    );

    expect(parsed.pageCount).toBe(2);
    expect(parsed.segments).toHaveLength(2);
    expect(parsed.segments[0]).toMatchObject({ pageNumber: 1 });
    expect(parsed.segments[1]).toMatchObject({ pageNumber: 2 });
    expect(parsed.segments.map((segment) => segment.text).join(' ')).toContain('Second page text');
  });

  it('reports damaged PDFs and PDFs with no extractable text as failures', async () => {
    await expect(
      parseStoredDocument(file('broken.pdf', 'application/pdf'), Buffer.from('%PDF-not-valid')),
    ).rejects.toMatchObject({ code: 'PDF_PARSE_FAILED', stage: 'parse' });
    await expect(
      parseStoredDocument(file('image.pdf', 'application/pdf'), createPdf(['   '])),
    ).rejects.toMatchObject({ code: 'PDF_NO_EXTRACTABLE_TEXT', stage: 'parse' });
  });

  it('rejects extension and MIME mismatches', async () => {
    await expect(
      parseStoredDocument(file('document.pdf', 'text/plain'), Buffer.from('text')),
    ).rejects.toBeInstanceOf(IndexingError);
  });
});

describe('worker file reader', () => {
  it('reads only a stored UUID key under the configured root and verifies its checksum', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentflow-index-'));
    temporaryRoots.push(root);
    const key = 'ab66e8f5-32c7-4c57-8e62-18f8e02a73c1';
    const bytes = Buffer.from('verified local content');
    await writeFile(join(root, key), bytes, { flag: 'wx' });
    const record = {
      ...file('note.txt', 'text/plain'),
      storedKey: key,
      fileSize: BigInt(bytes.length),
      checksum: createHash('sha256').update(bytes).digest('hex'),
    };

    await expect(readStoredDocument(record, { FILE_STORAGE_DIR: root })).resolves.toEqual(bytes);
    await expect(
      readStoredDocument({ ...record, storedKey: '../outside' }, { FILE_STORAGE_DIR: root }),
    ).rejects.toMatchObject({ code: 'DOCUMENT_STORAGE_KEY_INVALID' });
    await expect(
      readStoredDocument({ ...record, checksum: '0'.repeat(64) }, { FILE_STORAGE_DIR: root }),
    ).rejects.toMatchObject({ code: 'DOCUMENT_CHECKSUM_MISMATCH' });
  });
});

function file(originalName: string, mimeType: string) {
  return {
    originalName,
    mimeType,
    storedKey: 'ab66e8f5-32c7-4c57-8e62-18f8e02a73c1',
    fileSize: 1n,
    checksum: '0'.repeat(64),
  };
}

function createPdf(pages: string[]): Buffer {
  const firstPageObject = 3;
  const fontObject = firstPageObject + pages.length * 2;
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${firstPageObject + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  ];
  for (let index = 0; index < pages.length; index += 1) {
    const pageObject = firstPageObject + index * 2;
    const streamObject = pageObject + 1;
    const text = pages[index]!.replace(/[\\()]/gu, '\\$&');
    const stream = `BT /F1 14 Tf 24 100 Td (${text}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Resources << /Font << /F1 ${fontObject} 0 R >> >> /Contents ${streamObject} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
    );
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let output = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(output, 'ascii'));
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(output, 'ascii');
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  output += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output, 'ascii');
}
