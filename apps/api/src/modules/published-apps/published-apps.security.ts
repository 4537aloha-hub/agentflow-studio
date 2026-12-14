import { createHash, randomBytes } from 'node:crypto';
import type { JsonSchema, PublishedAppInputField } from '@agentflow/shared-types';

export const PUBLISHED_APP_TOKEN_PREFIX = 'af_app_';

export function generatePublishedAppToken(): {
  plainToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const secretHex = randomBytes(24).toString('hex');
  const plainToken = `${PUBLISHED_APP_TOKEN_PREFIX}${secretHex}`;
  const tokenPrefix = plainToken.slice(0, 15);
  const tokenHash = hashPublishedAppToken(plainToken);
  return { plainToken, tokenPrefix, tokenHash };
}

export function hashPublishedAppToken(plainToken: string): string {
  return createHash('sha256').update(plainToken).digest('hex');
}

export function extractPublishedAppApiToken(headers: {
  authorization?: string;
  'x-api-key'?: string | string[];
}): string | null {
  const rawApiKey = Array.isArray(headers['x-api-key'])
    ? headers['x-api-key'][0]
    : headers['x-api-key'];
  if (typeof rawApiKey === 'string') {
    const trimmed = rawApiKey.trim();
    if (trimmed.startsWith(PUBLISHED_APP_TOKEN_PREFIX)) return trimmed;
  }
  const auth = headers.authorization;
  if (typeof auth === 'string') {
    const match = auth.trim().match(/^Bearer\s+(\S+)$/i);
    if (match?.[1]?.startsWith(PUBLISHED_APP_TOKEN_PREFIX)) {
      return match[1];
    }
  }
  return null;
}

export function extractBearerJwt(authorization?: string): string | null {
  if (typeof authorization !== 'string') return null;
  const match = authorization.trim().match(/^Bearer\s+(\S+)$/i);
  const token = match?.[1];
  if (!token || token.startsWith(PUBLISHED_APP_TOKEN_PREFIX)) return null;
  return token;
}

export function deriveDefaultSlug(name: string, workflowId: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const suffix = workflowId.replace(/-/g, '').slice(0, 8).toLowerCase();
  const base = ascii.length >= 3 ? `${ascii}-${suffix}` : `app-${suffix}`;
  return base.slice(0, 64);
}

export function deriveInputFieldsFromSchema(schema: JsonSchema | null): PublishedAppInputField[] {
  if (!schema || schema.type !== 'object' || !schema.properties) {
    return [];
  }
  const requiredSet = new Set(schema.required ?? []);
  return Object.entries(schema.properties).map(([name, prop]) => {
    let type: PublishedAppInputField['type'] = 'string';
    if (prop.type === 'number' || prop.type === 'integer') type = 'number';
    else if (prop.type === 'boolean') type = 'boolean';
    else if (prop.type === 'object' || prop.type === 'array') type = 'json';
    return {
      name,
      label: name,
      type,
      required: requiredSet.has(name),
    };
  });
}

export function normalizeStoredInputFields(raw: unknown): PublishedAppInputField[] {
  if (!Array.isArray(raw)) return [];
  const fields: PublishedAppInputField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    if (typeof row.name !== 'string' || typeof row.label !== 'string') continue;
    const type =
      row.type === 'number' || row.type === 'boolean' || row.type === 'json' ? row.type : 'string';
    fields.push({
      name: row.name,
      label: row.label,
      type,
      required: Boolean(row.required),
      ...(typeof row.placeholder === 'string' && row.placeholder.trim()
        ? { placeholder: row.placeholder.trim() }
        : {}),
      ...(row.defaultValue !== undefined ? { defaultValue: row.defaultValue as never } : {}),
    });
  }
  return fields;
}

export class InMemoryMinuteRateLimiter {
  private readonly counters = new Map<string, { bucket: number; count: number }>();

  consume(
    key: string,
    limit: number,
    nowMs = Date.now(),
  ): { allowed: boolean; retryAfterSeconds: number } {
    const bucket = Math.floor(nowMs / 60_000);
    // Periodically sweep expired buckets to keep memory bounded.
    if (this.counters.size > 5_000) {
      for (const [entryKey, entry] of this.counters.entries()) {
        if (entry.bucket < bucket) this.counters.delete(entryKey);
      }
    }
    const existing = this.counters.get(key);
    const nextCount = existing && existing.bucket === bucket ? existing.count + 1 : 1;
    this.counters.set(key, { bucket, count: nextCount });
    const retryAfterSeconds = Math.max(1, 60 - Math.floor((nowMs % 60_000) / 1000));
    return { allowed: nextCount <= limit, retryAfterSeconds };
  }
}
