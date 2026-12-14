import { formatRunTraceId, redactRunData } from '@agentflow/shared-types';
import type {
  AnalyticsCostStatus,
  AnalyticsModelUsageItem,
  JsonValue,
} from '@agentflow/shared-types';

export { formatRunTraceId };

export interface ModelUnitPricing {
  /** USD per 1,000,000 prompt/input tokens */
  inputPerMillionUsd: number;
  /** USD per 1,000,000 completion/output tokens */
  outputPerMillionUsd: number;
}

export type ModelPricingTable = Readonly<Record<string, ModelUnitPricing>>;

/**
 * Only explicitly published commercial model prices are pre-registered here.
 * Any mock model (e.g. `mock-model`) or unknown custom model ID intentionally has
 * NO fallback price so cost reports honestly show "成本不可计算".
 */
const DEFAULT_KNOWN_MODEL_PRICING: Record<string, ModelUnitPricing> = {
  'gpt-4o': { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10 },
  'gpt-4o-mini': { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6 },
  'gpt-4.1': { inputPerMillionUsd: 2.0, outputPerMillionUsd: 8.0 },
  'gpt-4.1-mini': { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6 },
  'gpt-4.1-nano': { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 },
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TRACE_ID_REGEX = /^tr_([0-9a-f]{32})$/iu;

export function resolveTraceSearchRunId(rawQuery: string): string | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;
  if (UUID_REGEX.test(trimmed)) return trimmed.toLowerCase();
  const match = TRACE_ID_REGEX.exec(trimmed);
  if (!match?.[1]) return null;
  const hex = match[1].toLowerCase();
  const candidate = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return UUID_REGEX.test(candidate) ? candidate : null;
}

export function loadModelPricingTable(env: NodeJS.ProcessEnv = process.env): ModelPricingTable {
  const table: Record<string, ModelUnitPricing> = { ...DEFAULT_KNOWN_MODEL_PRICING };
  const raw = env.LLM_MODEL_PRICING_JSON?.trim();
  if (!raw) return table;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return table;
    for (const [modelName, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const row = entry as Record<string, unknown>;
      const input = row.inputPerMillionUsd;
      const output = row.outputPerMillionUsd;
      if (
        typeof input === 'number' &&
        Number.isFinite(input) &&
        input >= 0 &&
        typeof output === 'number' &&
        Number.isFinite(output) &&
        output >= 0
      ) {
        table[modelName.trim().toLowerCase()] = {
          inputPerMillionUsd: input,
          outputPerMillionUsd: output,
        };
      }
    }
  } catch {
    // Malformed override JSON falls back safely to defaults without crashing analytics.
  }
  return table;
}

export interface RawLlmUsageRecord {
  provider: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
}

export interface TokenCostAggregation {
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  llmCallCount: number;
  llmCallsWithUsage: number;
  costStatus: AnalyticsCostStatus;
  estimatedCostUsd: number | null;
  unpricedModels: string[];
  byModel: AnalyticsModelUsageItem[];
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function aggregateTokenUsageAndCost(
  records: readonly RawLlmUsageRecord[],
  pricingTable: ModelPricingTable,
): TokenCostAggregation {
  const byKey = new Map<
    string,
    {
      provider: string;
      model: string;
      callCount: number;
      callsWithUsage: number;
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
    }
  >();

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;
  let llmCallsWithUsage = 0;

  for (const record of records) {
    const provider = record.provider.trim() || 'unknown';
    const model = record.model.trim() || 'unknown';
    const key = `${provider}::${model}`;
    const entry = byKey.get(key) ?? {
      provider,
      model,
      callCount: 0,
      callsWithUsage: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    };
    entry.callCount += 1;
    if (
      typeof record.promptTokens === 'number' &&
      typeof record.completionTokens === 'number' &&
      typeof record.totalTokens === 'number'
    ) {
      entry.callsWithUsage += 1;
      entry.promptTokens += record.promptTokens;
      entry.completionTokens += record.completionTokens;
      entry.totalTokens += record.totalTokens;
      llmCallsWithUsage += 1;
      totalPromptTokens += record.promptTokens;
      totalCompletionTokens += record.completionTokens;
      totalTokens += record.totalTokens;
    }
    byKey.set(key, entry);
  }

  const unpricedModels = new Set<string>();
  let knownCostTotal = 0;
  let hasPricedUsage = false;
  let hasUnpricedUsage = false;

  const byModel: AnalyticsModelUsageItem[] = [...byKey.values()]
    .map((entry) => {
      const normalizedModel = entry.model.toLowerCase();
      const pricing =
        entry.provider.toLowerCase() === 'mock' ? undefined : pricingTable[normalizedModel];
      const unitPriceKnown = pricing !== undefined;
      let estimatedCostUsd: number | null = null;
      if (entry.callsWithUsage > 0) {
        if (pricing) {
          estimatedCostUsd = roundUsd(
            (entry.promptTokens / 1_000_000) * pricing.inputPerMillionUsd +
              (entry.completionTokens / 1_000_000) * pricing.outputPerMillionUsd,
          );
          knownCostTotal += estimatedCostUsd;
          hasPricedUsage = true;
        } else {
          hasUnpricedUsage = true;
          unpricedModels.add(`${entry.provider}/${entry.model}`);
        }
      }
      return {
        provider: entry.provider,
        model: entry.model,
        callCount: entry.callCount,
        callsWithUsage: entry.callsWithUsage,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        totalTokens: entry.totalTokens,
        unitPriceKnown,
        estimatedCostUsd,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.callCount - a.callCount);

  let costStatus: AnalyticsCostStatus;
  let estimatedCostUsd: number | null;
  if (llmCallsWithUsage === 0) {
    costStatus = 'no_usage';
    estimatedCostUsd = null;
  } else if (hasPricedUsage && !hasUnpricedUsage) {
    costStatus = 'calculated';
    estimatedCostUsd = roundUsd(knownCostTotal);
  } else if (hasPricedUsage && hasUnpricedUsage) {
    costStatus = 'partial';
    estimatedCostUsd = roundUsd(knownCostTotal);
  } else {
    costStatus = 'uncalculable';
    estimatedCostUsd = null;
  }

  return {
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    llmCallCount: records.length,
    llmCallsWithUsage,
    costStatus,
    estimatedCostUsd,
    unpricedModels: [...unpricedModels].sort(),
    byModel,
  };
}

export function extractLlmCallUsage(response: JsonValue | null): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} | null {
  if (!response || typeof response !== 'object' || Array.isArray(response)) return null;
  const usage = (response as Record<string, JsonValue>).usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const row = usage as Record<string, JsonValue>;
  if (
    typeof row.promptTokens === 'number' &&
    Number.isFinite(row.promptTokens) &&
    typeof row.completionTokens === 'number' &&
    Number.isFinite(row.completionTokens) &&
    typeof row.totalTokens === 'number' &&
    Number.isFinite(row.totalTokens)
  ) {
    return {
      promptTokens: Math.max(0, Math.trunc(row.promptTokens)),
      completionTokens: Math.max(0, Math.trunc(row.completionTokens)),
      totalTokens: Math.max(0, Math.trunc(row.totalTokens)),
    };
  }
  return null;
}

export function computePercentile(
  sortedAscending: readonly number[],
  percentile: number,
): number | null {
  if (sortedAscending.length === 0) return null;
  const clamped = Math.min(100, Math.max(0, percentile));
  const index = Math.ceil((clamped / 100) * sortedAscending.length) - 1;
  return sortedAscending[Math.max(0, Math.min(sortedAscending.length - 1, index))] ?? null;
}

const PROMPT_KEY_VALUE_REGEX =
  /\b(?:system[_-]?prompt|user[_-]?prompt|prompt|messages|authorization|api[_-]?key|password|passwd|secret|token)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;
const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_REGEX = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g;
const INLINE_SECRET_REGEX =
  /\bBearer\s+[^\s]+|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\b(?:postgres(?:ql)?|rediss?):\/\/[^\s]+|\bsk-[A-Za-z0-9_-]{8,}/gi;

export function sanitizeObservabilityMessage(message: string | null | undefined): string {
  if (!message || !message.trim()) return '无详细错误说明（请通过错误码排查）。';
  const redactedBase = redactRunData(message);
  if (redactedBase === '[redacted]') {
    return '错误信息包含敏感凭据，已由服务端脱敏隐藏。';
  }
  const text = String(redactedBase)
    .replace(INLINE_SECRET_REGEX, '[redacted]')
    .replace(PROMPT_KEY_VALUE_REGEX, (match) => {
      const separatorIndex = match.search(/[:=]/);
      const label = separatorIndex >= 0 ? match.slice(0, separatorIndex + 1) : '';
      return `${label} [redacted]`;
    })
    .replace(EMAIL_REGEX, '[redacted-email]')
    .replace(PHONE_REGEX, '[redacted-phone]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '无详细错误说明（请通过错误码排查）。';
  return text.length > 280 ? `${text.slice(0, 277)}...` : text;
}
