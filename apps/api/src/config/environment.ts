import { config as loadDotEnv } from 'dotenv';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const monorepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
loadDotEnv({ path: resolve(monorepoRoot, '.env') });

export interface ApiEnvironment {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  jwtSecret: string;
  webOrigin: string;
  secureCookies: boolean;
  fileStorageDir: string;
  maxDocumentUploadBytes: number;
}

const DEFAULT_DOCUMENT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const MAX_DOCUMENT_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

export function readApiEnvironment(environment: NodeJS.ProcessEnv = process.env): ApiEnvironment {
  const nodeEnv = environment.NODE_ENV ?? 'development';
  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    throw new Error('NODE_ENV must be development, test, or production.');
  }

  const rawPort = environment.PORT ?? '3000';
  if (!/^\d+$/.test(rawPort)) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  const jwtSecret = environment.AUTH_JWT_SECRET ?? '';
  if (Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    throw new Error('AUTH_JWT_SECRET must contain at least 32 bytes.');
  }

  const rawWebOrigin =
    environment.WEB_ORIGIN ?? (nodeEnv === 'production' ? '' : 'http://127.0.0.1:5173');
  let webOrigin: string;
  try {
    const url = new URL(rawWebOrigin);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== rawWebOrigin) {
      throw new Error('invalid origin');
    }
    webOrigin = url.origin;
  } catch {
    throw new Error('WEB_ORIGIN must be a single http(s) origin without a path.');
  }

  const configuredStorageDir = environment.FILE_STORAGE_DIR;
  if (nodeEnv === 'production' && !configuredStorageDir) {
    throw new Error('FILE_STORAGE_DIR must be configured with a persistent absolute path.');
  }
  const fileStorageDir = configuredStorageDir
    ? isAbsolute(configuredStorageDir)
      ? resolve(configuredStorageDir)
      : resolve(monorepoRoot, configuredStorageDir)
    : resolve(monorepoRoot, 'var', 'agentflow-files');

  const rawMaxUploadBytes = environment.DOCUMENT_UPLOAD_MAX_BYTES ?? '';
  const maxDocumentUploadBytes = rawMaxUploadBytes
    ? Number(rawMaxUploadBytes)
    : DEFAULT_DOCUMENT_UPLOAD_MAX_BYTES;
  if (
    !Number.isSafeInteger(maxDocumentUploadBytes) ||
    maxDocumentUploadBytes < 1_024 ||
    maxDocumentUploadBytes > MAX_DOCUMENT_UPLOAD_MAX_BYTES
  ) {
    throw new Error(
      `DOCUMENT_UPLOAD_MAX_BYTES must be an integer from 1024 through ${MAX_DOCUMENT_UPLOAD_MAX_BYTES}.`,
    );
  }

  return {
    nodeEnv,
    port,
    jwtSecret,
    webOrigin,
    secureCookies: nodeEnv === 'production',
    fileStorageDir,
    maxDocumentUploadBytes,
  };
}

export const API_ENVIRONMENT = Symbol('API_ENVIRONMENT');
