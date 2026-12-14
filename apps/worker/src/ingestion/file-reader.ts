import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IndexingError } from '@agentflow/document-indexing';

const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;
const storageKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const monorepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../');

export interface StoredDocumentRecord {
  originalName: string;
  storedKey: string;
  mimeType: string;
  fileSize: bigint;
  checksum: string;
}

export async function readStoredDocument(
  record: StoredDocumentRecord,
  environment: { FILE_STORAGE_DIR?: string } = process.env,
): Promise<Buffer> {
  if (!storageKeyPattern.test(record.storedKey)) {
    throw new IndexingError('DOCUMENT_STORAGE_KEY_INVALID', 'parse', 'Stored file key is invalid.');
  }
  const fileSize = Number(record.fileSize);
  if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_DOCUMENT_BYTES) {
    throw new IndexingError(
      'DOCUMENT_SIZE_LIMIT',
      'parse',
      'Stored file size is outside the processing limit.',
    );
  }

  const configured = environment.FILE_STORAGE_DIR?.trim();
  const rootPath = configured
    ? isAbsolute(configured)
      ? resolve(configured)
      : resolve(monorepoRoot, configured)
    : resolve(monorepoRoot, 'var', 'agentflow-files');

  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const root = await realpath(rootPath);
    const target = resolve(root, record.storedKey);
    if (dirname(target) !== root) {
      throw new IndexingError(
        'DOCUMENT_STORAGE_PATH_INVALID',
        'parse',
        'Stored file path is invalid.',
      );
    }
    const pathDetails = await lstat(target);
    if (pathDetails.isSymbolicLink() || !pathDetails.isFile() || pathDetails.size !== fileSize) {
      throw new IndexingError(
        'DOCUMENT_STORAGE_FILE_INVALID',
        'parse',
        'Stored file is missing or invalid.',
      );
    }
    if (resolve(await realpath(target)) !== target) {
      throw new IndexingError(
        'DOCUMENT_STORAGE_PATH_INVALID',
        'parse',
        'Stored file path escaped its storage root.',
      );
    }
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== fileSize) {
      throw new IndexingError(
        'DOCUMENT_STORAGE_FILE_INVALID',
        'parse',
        'Stored file size does not match its record.',
      );
    }
    const bytes = await handle.readFile();
    if (bytes.byteLength !== fileSize) {
      throw new IndexingError(
        'DOCUMENT_STORAGE_SIZE_MISMATCH',
        'parse',
        'Stored file size changed while reading.',
      );
    }
    const checksum = createHash('sha256').update(bytes).digest('hex');
    if (checksum !== record.checksum) {
      throw new IndexingError(
        'DOCUMENT_CHECKSUM_MISMATCH',
        'parse',
        'Stored file checksum does not match its record.',
      );
    }
    return bytes;
  } catch (error) {
    if (error instanceof IndexingError) throw error;
    throw new IndexingError(
      'DOCUMENT_STORAGE_READ_FAILED',
      'parse',
      'Stored file could not be read safely.',
    );
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export function documentFormat(
  record: Pick<StoredDocumentRecord, 'originalName' | 'mimeType'>,
): 'pdf' | 'text' {
  const extension = extname(record.originalName).toLowerCase();
  if (extension === '.pdf' && record.mimeType === 'application/pdf') return 'pdf';
  if (
    (extension === '.txt' && record.mimeType === 'text/plain') ||
    (extension === '.md' &&
      ['text/markdown', 'text/x-markdown', 'text/plain'].includes(record.mimeType))
  ) {
    return 'text';
  }
  throw new IndexingError(
    'DOCUMENT_TYPE_UNSUPPORTED',
    'parse',
    'Stored document format is not supported.',
  );
}
