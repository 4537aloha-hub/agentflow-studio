import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

const FORMAT_VERSION = 'v1';

function deriveAesKey(secretSeed: string): Buffer {
  return createHash('sha256').update(`agentflow:model-profile-key:${secretSeed}`).digest();
}

export function encryptModelApiKey(plainApiKey: string, secretSeed: string): string {
  const key = deriveAesKey(secretSeed);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainApiKey, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${FORMAT_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptModelApiKey(ciphertext: string, secretSeed: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
    throw new Error('Unsupported encrypted model credential format.');
  }
  const [, ivHex, tagHex, dataHex] = parts;
  const key = deriveAesKey(secretSeed);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex!, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex!, 'hex'));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataHex!, 'hex')), decipher.final()]);
  return plain.toString('utf8');
}

export function maskModelApiKey(plainApiKey: string): string {
  const trimmed = plainApiKey.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipVersion = isIP(lower);
  if (ipVersion === 4) {
    const octets = lower.split('.').map(Number);
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVersion === 6) {
    return (
      lower === '::' ||
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80')
    );
  }
  return false;
}

export function validateModelBaseUrl(
  rawUrl: string,
  options: { allowLoopbackInTest?: boolean } = {},
): { ok: true; normalizedUrl: string } | { ok: false; message: string } {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: 'Base URL 格式无效，请输入完整的 HTTPS 地址。' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: 'Base URL 不得内嵌用户名或密码。' };
  }
  if (
    parsed.protocol !== 'https:' &&
    !(options.allowLoopbackInTest && parsed.protocol === 'http:')
  ) {
    return { ok: false, message: '仅允许使用 HTTPS 协议的外部模型供应商地址。' };
  }
  if (!options.allowLoopbackInTest && isPrivateOrLocalHostname(parsed.hostname)) {
    return {
      ok: false,
      message: '禁止配置本机回环或内网地址作为模型供应商 Base URL（SSRF 防护）。',
    };
  }
  return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}
