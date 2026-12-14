import type { JsonValue } from './index.js';

const sensitiveNameParts = new Set([
  'auth',
  'authentication',
  'authorization',
  'cookie',
  'credential',
  'credentials',
  'jwt',
  'key',
  'keys',
  'password',
  'passwd',
  'secret',
  'session',
  'signature',
  'token',
]);
const sensitiveCompactNames = new Set([
  'databaseurl',
  'databasepassword',
  'redisurl',
  'redispassword',
]);

export function isSensitiveCredentialName(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  const parts = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  const compact = key.toLowerCase().replace(/[^a-z]/g, '');
  return (
    sensitiveCompactNames.has(compact) ||
    parts.some((part) => sensitiveNameParts.has(part)) ||
    parts.some((part, index) => part === 'api' && parts[index + 1] === 'key') ||
    parts.some((part) => /^api[-_]?key$/.test(part))
  );
}

function isSensitiveStoredFieldName(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  const parts = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  // `key` is also a common structural name in maps and key/value form fields.
  // Treat it as a credential marker only when paired with a credential qualifier.
  if (
    parts.some((part) => part === 'key' || part === 'keys') &&
    !parts.some((part) =>
      ['api', 'secret', 'private', 'access', 'signing', 'encryption'].includes(part),
    )
  ) {
    return parts.some((part) => sensitiveNameParts.has(part) && part !== 'key' && part !== 'keys');
  }
  return isSensitiveCredentialName(key);
}

const tokenCountFieldNames = new Set([
  'completiontokens',
  'inputtokens',
  'maxtokens',
  'maxoutputtokens',
  'prompttokens',
  'tokencount',
  'tokenbudget',
  'totaltokens',
  'usedtokens',
]);

function isNumericTokenCountField(key: string, value: JsonValue): boolean {
  const compact = key.toLowerCase().replace(/[^a-z]/g, '');
  return tokenCountFieldNames.has(compact) && typeof value === 'number' && Number.isFinite(value);
}

export function containsRunCredentials(value: JsonValue): boolean {
  if (typeof value === 'string') return sensitiveText(value);
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) => {
    if (isSensitiveStoredFieldName(key) && !isNumericTokenCountField(key, item)) return true;
    return containsRunCredentials(item);
  });
}

function sensitiveText(value: string): boolean {
  return /\bBearer\s+[^\s]+|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\b(?:postgres(?:ql)?|rediss?):\/\/[^\s]+|\bsk-[A-Za-z0-9_-]{12,}/i.test(
    value,
  );
}

export function redactRunData(value: JsonValue, exactSecret?: string): JsonValue {
  if (typeof value === 'string')
    return sensitiveText(value) || (exactSecret && value.includes(exactSecret))
      ? '[redacted]'
      : value;
  if (Array.isArray(value)) return value.map((item) => redactRunData(item, exactSecret));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      exactSecret && key.includes(exactSecret) ? '[redacted-key]' : key,
      isSensitiveStoredFieldName(key) && !isNumericTokenCountField(key, item)
        ? '[redacted]'
        : redactRunData(item, exactSecret),
    ]),
  );
}
