import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';

export interface UploadedDocumentFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface ValidatedDocumentUpload {
  originalName: string;
  mimeType: 'application/pdf' | 'text/plain' | 'text/markdown';
  fileSize: number;
  checksum: string;
  content: Buffer;
}

const acceptedMimeTypes: Record<string, ReadonlySet<string>> = {
  '.pdf': new Set(['application/pdf']),
  '.txt': new Set(['text/plain']),
  '.md': new Set(['text/markdown', 'text/x-markdown', 'text/plain']),
};
const dangerousEarlierExtensions = new Set([
  '.bat',
  '.cmd',
  '.com',
  '.exe',
  '.html',
  '.js',
  '.php',
  '.ps1',
  '.scr',
  '.sh',
  '.svg',
]);

export async function validateDocumentUpload(
  file: UploadedDocumentFile | undefined,
  maxBytes: number,
): Promise<ValidatedDocumentUpload> {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new BadRequestException({
      code: 'DOCUMENT_FILE_REQUIRED',
      message: '请选择要上传的文件。',
    });
  }
  if (!file.buffer.byteLength) {
    throw new BadRequestException({ code: 'DOCUMENT_FILE_EMPTY', message: '空文件不能上传。' });
  }
  if (file.size !== file.buffer.byteLength) {
    throw new BadRequestException({
      code: 'DOCUMENT_SIZE_MISMATCH',
      message: '上传文件的实际大小与请求信息不一致。',
    });
  }
  if (file.buffer.byteLength > maxBytes) {
    throw new PayloadTooLargeException({
      code: 'DOCUMENT_TOO_LARGE',
      message: `文件超过当前 ${maxBytes} 字节的上传限制。`,
    });
  }

  const originalName = sanitizeOriginalName(file.originalname);
  const extension = extname(originalName).toLowerCase();
  const acceptedTypes = acceptedMimeTypes[extension];
  if (!acceptedTypes) {
    throw new BadRequestException({
      code: 'DOCUMENT_TYPE_NOT_ALLOWED',
      message: '仅支持 PDF、TXT 和 Markdown（.md）文件。',
    });
  }
  const earlierExtensions = originalName
    .slice(0, -extension.length)
    .split('.')
    .slice(1)
    .map((part) => `.${part.toLowerCase()}`);
  if (earlierExtensions.some((part) => dangerousEarlierExtensions.has(part))) {
    throw new BadRequestException({
      code: 'DOCUMENT_FILENAME_NOT_ALLOWED',
      message: '文件名包含不允许的双扩展名。',
    });
  }

  const suppliedMime = file.mimetype.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (!acceptedTypes.has(suppliedMime)) {
    throw new BadRequestException({
      code: 'DOCUMENT_MIME_NOT_ALLOWED',
      message: '文件 MIME 类型与支持的格式不匹配。',
    });
  }

  let mimeType: ValidatedDocumentUpload['mimeType'];
  if (extension === '.pdf') {
    const detected = await fileTypeFromBuffer(file.buffer);
    const tail = file.buffer.subarray(Math.max(0, file.buffer.length - 1024)).toString('latin1');
    if (
      detected?.mime !== 'application/pdf' ||
      !file.buffer.subarray(0, 8).toString('latin1').startsWith('%PDF-') ||
      !tail.includes('%%EOF')
    ) {
      throw new BadRequestException({
        code: 'DOCUMENT_SIGNATURE_INVALID',
        message: 'PDF 文件签名或结尾标记无效。',
      });
    }
    mimeType = 'application/pdf';
  } else {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer);
    } catch {
      throw new BadRequestException({
        code: 'DOCUMENT_TEXT_ENCODING_INVALID',
        message: 'TXT/Markdown 文件必须使用有效的 UTF-8 文本编码。',
      });
    }
    if (containsForbiddenTextControls(text)) {
      throw new BadRequestException({
        code: 'DOCUMENT_TEXT_CONTENT_INVALID',
        message: 'TXT/Markdown 文件包含二进制控制字符。',
      });
    }
    mimeType = extension === '.md' ? 'text/markdown' : 'text/plain';
  }

  return {
    originalName,
    mimeType,
    fileSize: file.buffer.byteLength,
    checksum: createHash('sha256').update(file.buffer).digest('hex'),
    content: file.buffer,
  };
}

export function sanitizeOriginalName(value: string): string {
  const name = value.normalize('NFC').trim();
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    name.length > 300 ||
    /[/\\:]/u.test(name) ||
    containsNameControlCharacters(name)
  ) {
    throw new BadRequestException({
      code: 'DOCUMENT_FILENAME_NOT_ALLOWED',
      message: '文件名为空、过长或包含路径/控制字符。',
    });
  }
  return name;
}

function containsForbiddenTextControls(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 9 || (code > 13 && code < 32) || code === 127) return true;
  }
  return false;
}

function containsNameControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 127) return true;
  }
  return false;
}
