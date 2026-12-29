import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@agentflow/database/client';
import type {
  AnalyticsDurationBucket,
  AnalyticsErrorBreakdownItem,
  AnalyticsErrorLogItem,
  AnalyticsErrorLogPage,
  AnalyticsNodeHotspotItem,
  AnalyticsOverview,
  AnalyticsRange,
  AnalyticsTrendPoint,
  JsonValue,
} from '@agentflow/shared-types';
import { PrismaService } from '../../database/prisma.service.js';
import type { AnalyticsErrorLogsQueryDto, AnalyticsOverviewQueryDto } from './analytics.dto.js';
import {
  aggregateTokenUsageAndCost,
  computePercentile,
  extractLlmCallUsage,
  formatRunTraceId,
  loadModelPricingTable,
  resolveTraceSearchRunId,
  sanitizeObservabilityMessage,
} from './analytics.pricing.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_CUSTOM_RANGE_MS = 366 * DAY_MS;

interface ResolvedWindow {
  range: AnalyticsRange;
  from: Date | null;
  to: Date;
  granularity: 'hour' | 'day';
}

function resolveWindow(query: AnalyticsOverviewQueryDto, now: Date): ResolvedWindow {
  const range: AnalyticsRange = query.range ?? (query.from || query.to ? 'custom' : '7d');
  if (range === '24h') {
    return { range, from: new Date(now.getTime() - DAY_MS), to: now, granularity: 'hour' };
  }
  if (range === '7d') {
    return { range, from: new Date(now.getTime() - 7 * DAY_MS), to: now, granularity: 'day' };
  }
  if (range === '30d') {
    return { range, from: new Date(now.getTime() - 30 * DAY_MS), to: now, granularity: 'day' };
  }
  if (range === 'all') {
    return { range, from: null, to: now, granularity: 'day' };
  }

  const parsedFrom = query.from ? new Date(query.from) : null;
  const parsedTo = query.to ? new Date(query.to) : now;
  if (
    !parsedFrom ||
    Number.isNaN(parsedFrom.getTime()) ||
    Number.isNaN(parsedTo.getTime()) ||
    parsedFrom.getTime() > parsedTo.getTime()
  ) {
    throw new BadRequestException({
      code: 'INVALID_TIME_RANGE',
      message: '自定义时间范围必须提供有效的起始时间，且起始时间不得晚于结束时间。',
    });
  }
  if (parsedTo.getTime() - parsedFrom.getTime() > MAX_CUSTOM_RANGE_MS) {
    throw new BadRequestException({
      code: 'INVALID_TIME_RANGE',
      message: '自定义时间范围最长支持 366 天。',
    });
  }
  const spanMs = parsedTo.getTime() - parsedFrom.getTime();
  return {
    range: 'custom',
    from: parsedFrom,
    to: parsedTo,
    granularity: spanMs <= 48 * HOUR_MS ? 'hour' : 'day',
  };
}

function runDurationMs(run: {
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}): number | null {
  if (!run.finishedAt) return null;
  const start = run.startedAt ?? run.createdAt;
  return Math.max(0, run.finishedAt.getTime() - start.getTime());
}

function bucketKey(date: Date, granularity: 'hour' | 'day'): string {
  const iso = date.toISOString();
  return granularity === 'hour' ? `${iso.slice(0, 13)}:00:00.000Z` : iso.slice(0, 10);
}

function bucketLabel(key: string, granularity: 'hour' | 'day'): string {
  if (granularity === 'hour') {
    return `${key.slice(5, 10)} ${key.slice(11, 16)}`;
  }
  return key.slice(5, 10);
}

function createDurationBuckets(): AnalyticsDurationBucket[] {
  return [
    { key: 'lt_500ms', label: '< 500ms', minMs: 0, maxMs: 500, count: 0 },
    { key: '500ms_2s', label: '0.5s - 2s', minMs: 500, maxMs: 2_000, count: 0 },
    { key: '2s_5s', label: '2s - 5s', minMs: 2_000, maxMs: 5_000, count: 0 },
    { key: '5s_15s', label: '5s - 15s', minMs: 5_000, maxMs: 15_000, count: 0 },
    { key: 'gte_15s', label: '>= 15s', minMs: 15_000, maxMs: null, count: 0 },
  ];
}

function recordDurationBucket(buckets: AnalyticsDurationBucket[], durationMs: number): void {
  if (durationMs < 500) buckets[0]!.count += 1;
  else if (durationMs < 2_000) buckets[1]!.count += 1;
  else if (durationMs < 5_000) buckets[2]!.count += 1;
  else if (durationMs < 15_000) buckets[3]!.count += 1;
  else buckets[4]!.count += 1;
}

function roundRatio(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 10_000) / 10_000;
}

function buildWhereClause(
  workspaceId: string,
  window: ResolvedWindow,
  workflowId?: string,
): Prisma.WorkflowRunWhereInput {
  const createdAt: Prisma.DateTimeFilter = { lte: window.to };
  if (window.from) createdAt.gte = window.from;
  return {
    workspaceId,
    ...(workflowId ? { workflowId } : {}),
    workflow: { is: { deletedAt: null } },
    createdAt,
  };
}

@Injectable()
export class AnalyticsService {
  constructor(@Inject(PrismaService) private readonly database: PrismaService) {}

  async getOverview(
    workspaceId: string,
    query: AnalyticsOverviewQueryDto,
  ): Promise<AnalyticsOverview> {
    const now = new Date();
    const window = resolveWindow(query, now);
    const client = this.database.client;

    const where = buildWhereClause(workspaceId, window, query.workflowId);
    const [workflows, runs] = await Promise.all([
      client.workflow.findMany({
        where: { workspaceId, deletedAt: null },
        select: { id: true, name: true, status: true },
        orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
      }),
      client.workflowRun.findMany({
        where,
        select: {
          id: true,
          workflowId: true,
          status: true,
          errorCode: true,
          startedAt: true,
          finishedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const runIds = runs.map((run) => run.id);
    const [nodeRuns, llmCalls] =
      runIds.length > 0
        ? await Promise.all([
            client.nodeRun.findMany({
              where: { runId: { in: runIds }, run: { workspaceId } },
              select: {
                runId: true,
                nodeId: true,
                nodeType: true,
                status: true,
                durationMs: true,
              },
            }),
            client.llmCall.findMany({
              where: { runId: { in: runIds }, run: { workspaceId } },
              select: {
                runId: true,
                provider: true,
                model: true,
                response: true,
              },
            }),
          ])
        : [[], []];

    let succeededRuns = 0;
    let failedRuns = 0;
    let canceledRuns = 0;
    let inFlightRuns = 0;

    const durations: number[] = [];
    const durationBuckets = createDurationBuckets();
    const errorMap = new Map<string, { count: number; latestAt: Date }>();
    const tokensByRunId = new Map<string, number>();

    const usageRecords = llmCalls.map((call) => {
      const usage = extractLlmCallUsage(call.response as JsonValue | null);
      if (usage) {
        tokensByRunId.set(call.runId, (tokensByRunId.get(call.runId) ?? 0) + usage.totalTokens);
      }
      return {
        provider: call.provider,
        model: call.model,
        promptTokens: usage?.promptTokens ?? null,
        completionTokens: usage?.completionTokens ?? null,
        totalTokens: usage?.totalTokens ?? null,
      };
    });

    const trendMap = new Map<
      string,
      {
        totalRuns: number;
        succeededRuns: number;
        failedRuns: number;
        canceledRuns: number;
        inFlightRuns: number;
        durationSum: number;
        durationCount: number;
        totalTokens: number;
      }
    >();

    // Seed continuous timeline buckets when a bounded window has runs so charts never hide empty slots.
    if (runs.length > 0 && window.from) {
      const stepMs = window.granularity === 'hour' ? HOUR_MS : DAY_MS;
      const startTime =
        window.granularity === 'hour'
          ? Math.floor(window.from.getTime() / HOUR_MS) * HOUR_MS
          : Date.UTC(
              window.from.getUTCFullYear(),
              window.from.getUTCMonth(),
              window.from.getUTCDate(),
            );
      const endTime = window.to.getTime();
      for (let cursor = startTime; cursor <= endTime; cursor += stepMs) {
        const key = bucketKey(new Date(cursor), window.granularity);
        if (!trendMap.has(key)) {
          trendMap.set(key, {
            totalRuns: 0,
            succeededRuns: 0,
            failedRuns: 0,
            canceledRuns: 0,
            inFlightRuns: 0,
            durationSum: 0,
            durationCount: 0,
            totalTokens: 0,
          });
        }
      }
    }

    for (const run of runs) {
      const key = bucketKey(run.createdAt, window.granularity);
      const bucket = trendMap.get(key) ?? {
        totalRuns: 0,
        succeededRuns: 0,
        failedRuns: 0,
        canceledRuns: 0,
        inFlightRuns: 0,
        durationSum: 0,
        durationCount: 0,
        totalTokens: 0,
      };
      bucket.totalRuns += 1;
      bucket.totalTokens += tokensByRunId.get(run.id) ?? 0;

      if (run.status === 'succeeded') {
        succeededRuns += 1;
        bucket.succeededRuns += 1;
      } else if (run.status === 'failed') {
        failedRuns += 1;
        bucket.failedRuns += 1;
        const code = run.errorCode?.trim() || 'UNKNOWN_ERROR';
        const existing = errorMap.get(code);
        const ts = run.finishedAt ?? run.createdAt;
        if (!existing) {
          errorMap.set(code, { count: 1, latestAt: ts });
        } else {
          existing.count += 1;
          if (ts.getTime() > existing.latestAt.getTime()) existing.latestAt = ts;
        }
      } else if (run.status === 'canceled') {
        canceledRuns += 1;
        bucket.canceledRuns += 1;
      } else {
        inFlightRuns += 1;
        bucket.inFlightRuns += 1;
      }

      const dur = runDurationMs(run);
      if (dur !== null) {
        durations.push(dur);
        recordDurationBucket(durationBuckets, dur);
        bucket.durationSum += dur;
        bucket.durationCount += 1;
      }
      trendMap.set(key, bucket);
    }

    durations.sort((a, b) => a - b);
    const terminalRuns = succeededRuns + failedRuns + canceledRuns;
    const avgDurationMs =
      durations.length > 0
        ? Math.round(durations.reduce((acc, item) => acc + item, 0) / durations.length)
        : null;

    const trend: AnalyticsTrendPoint[] = [...trendMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, bucket]) => {
        const bucketTerminal = bucket.succeededRuns + bucket.failedRuns + bucket.canceledRuns;
        return {
          bucket: key,
          label: bucketLabel(key, window.granularity),
          totalRuns: bucket.totalRuns,
          succeededRuns: bucket.succeededRuns,
          failedRuns: bucket.failedRuns,
          canceledRuns: bucket.canceledRuns,
          inFlightRuns: bucket.inFlightRuns,
          successRate: bucketTerminal > 0 ? roundRatio(bucket.succeededRuns, bucketTerminal) : null,
          avgDurationMs:
            bucket.durationCount > 0 ? Math.round(bucket.durationSum / bucket.durationCount) : null,
          totalTokens: bucket.totalTokens,
        };
      });

    const errorBreakdown: AnalyticsErrorBreakdownItem[] = [...errorMap.entries()]
      .map(([errorCode, item]) => ({
        errorCode,
        count: item.count,
        percentage: roundRatio(item.count, failedRuns),
        latestAt: item.latestAt.toISOString(),
      }))
      .sort((a, b) => b.count - a.count || a.errorCode.localeCompare(b.errorCode));

    const hotspotMap = new Map<
      string,
      { executions: number; succeededCount: number; failedCount: number; durations: number[] }
    >();
    for (const node of nodeRuns) {
      if (node.status === 'pending' || node.status === 'skipped') continue;
      const type = node.nodeType?.trim() || 'unknown';
      const entry = hotspotMap.get(type) ?? {
        executions: 0,
        succeededCount: 0,
        failedCount: 0,
        durations: [],
      };
      entry.executions += 1;
      if (node.status === 'succeeded') entry.succeededCount += 1;
      if (node.status === 'failed') entry.failedCount += 1;
      if (
        typeof node.durationMs === 'number' &&
        Number.isFinite(node.durationMs) &&
        node.durationMs >= 0
      ) {
        entry.durations.push(node.durationMs);
      }
      hotspotMap.set(type, entry);
    }

    const nodeHotspots: AnalyticsNodeHotspotItem[] = [...hotspotMap.entries()]
      .map(([nodeType, entry]) => {
        entry.durations.sort((a, b) => a - b);
        const avg =
          entry.durations.length > 0
            ? Math.round(
                entry.durations.reduce((sum, item) => sum + item, 0) / entry.durations.length,
              )
            : null;
        return {
          nodeType,
          executions: entry.executions,
          succeededCount: entry.succeededCount,
          failedCount: entry.failedCount,
          failureRate: roundRatio(entry.failedCount, entry.executions),
          avgDurationMs: avg,
          p95DurationMs: computePercentile(entry.durations, 95),
          maxDurationMs:
            entry.durations.length > 0 ? entry.durations[entry.durations.length - 1]! : null,
        };
      })
      .sort(
        (a, b) =>
          (b.p95DurationMs ?? -1) - (a.p95DurationMs ?? -1) ||
          b.failedCount - a.failedCount ||
          b.executions - a.executions,
      );

    const basePricing = loadModelPricingTable();
    const workspacePricedProfiles = await client.modelProfile.findMany({
      where: {
        workspaceId,
        provider: 'openai_compatible',
        inputPricePerMillionUsd: { not: null },
        outputPricePerMillionUsd: { not: null },
      },
      select: {
        model: true,
        inputPricePerMillionUsd: true,
        outputPricePerMillionUsd: true,
      },
    });
    const pricingTable = { ...basePricing };
    for (const profile of workspacePricedProfiles) {
      if (
        typeof profile.inputPricePerMillionUsd === 'number' &&
        typeof profile.outputPricePerMillionUsd === 'number'
      ) {
        pricingTable[profile.model.trim().toLowerCase()] = {
          inputPerMillionUsd: profile.inputPricePerMillionUsd,
          outputPerMillionUsd: profile.outputPricePerMillionUsd,
        };
      }
    }
    const usage = aggregateTokenUsageAndCost(usageRecords, pricingTable);

    return {
      workspaceId,
      range: window.range,
      from: window.from ? window.from.toISOString() : null,
      to: window.to.toISOString(),
      workflowId: query.workflowId ?? null,
      state: runs.length === 0 ? 'no_data' : 'ready',
      dataFreshness: inFlightRuns > 0 ? 'delayed' : 'fresh',
      inFlightRuns,
      generatedAt: now.toISOString(),
      summary: {
        totalRuns: runs.length,
        terminalRuns,
        succeededRuns,
        failedRuns,
        canceledRuns,
        inFlightRuns,
        successRate: terminalRuns > 0 ? roundRatio(succeededRuns, terminalRuns) : null,
        avgDurationMs,
        p50DurationMs: computePercentile(durations, 50),
        p95DurationMs: computePercentile(durations, 95),
        maxDurationMs: durations.length > 0 ? durations[durations.length - 1]! : null,
      },
      usage,
      trendGranularity: window.granularity,
      trend,
      durationBuckets,
      errorBreakdown,
      nodeHotspots,
      workflows,
    };
  }

  async getErrorLogs(
    workspaceId: string,
    query: AnalyticsErrorLogsQueryDto,
  ): Promise<AnalyticsErrorLogPage> {
    const now = new Date();
    const window = resolveWindow(query, now);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const client = this.database.client;

    const baseWhere = buildWhereClause(workspaceId, window, query.workflowId);
    const rawTraceQuery = query.traceQuery?.trim() ?? '';
    const exactRunId = rawTraceQuery ? resolveTraceSearchRunId(rawTraceQuery) : null;
    const errorCodeFilter = query.errorCode?.trim() || undefined;

    const [inFlightCount, failedRuns] = await Promise.all([
      client.workflowRun.count({
        where: {
          ...baseWhere,
          status: { in: ['queued', 'running', 'waiting_approval'] },
        },
      }),
      client.workflowRun.findMany({
        where: {
          ...baseWhere,
          ...(exactRunId ? { id: exactRunId } : {}),
          OR: [{ status: 'failed' }, { errorCode: { not: null } }],
        },
        select: {
          id: true,
          workflowId: true,
          workflowVersionId: true,
          snapshotRevision: true,
          status: true,
          executionAttempt: true,
          errorCode: true,
          safeErrorMessage: true,
          startedAt: true,
          finishedAt: true,
          createdAt: true,
          workflow: { select: { name: true } },
          nodeRuns: {
            where: { OR: [{ status: 'failed' }, { errorCode: { not: null } }] },
            select: {
              id: true,
              nodeId: true,
              nodeType: true,
              attempt: true,
              errorCode: true,
              safeErrorMessage: true,
              durationMs: true,
              finishedAt: true,
              createdAt: true,
            },
            orderBy: [{ attempt: 'desc' }, { createdAt: 'desc' }],
            take: 1,
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);

    const normalizedTraceNeedle = rawTraceQuery.toLowerCase();
    const allItems: AnalyticsErrorLogItem[] = [];
    for (const run of failedRuns) {
      const traceId = formatRunTraceId(run.id);
      if (
        normalizedTraceNeedle &&
        !exactRunId &&
        !traceId.includes(normalizedTraceNeedle) &&
        !run.id.toLowerCase().includes(normalizedTraceNeedle)
      ) {
        continue;
      }
      const failedNode = run.nodeRuns[0] ?? null;
      const resolvedCode =
        failedNode?.errorCode?.trim() || run.errorCode?.trim() || 'UNKNOWN_ERROR';
      if (errorCodeFilter && resolvedCode !== errorCodeFilter) {
        continue;
      }
      const rawMessage = failedNode?.safeErrorMessage ?? run.safeErrorMessage;
      const occurredAt = failedNode?.finishedAt ?? run.finishedAt ?? run.createdAt;
      allItems.push({
        id: failedNode ? `${run.id}:${failedNode.id}` : run.id,
        traceId,
        runId: run.id,
        workflowId: run.workflowId,
        workflowName: run.workflow.name,
        workflowVersionId: run.workflowVersionId,
        snapshotRevision: run.snapshotRevision,
        runStatus: run.status,
        nodeRunId: failedNode?.id ?? null,
        nodeId: failedNode?.nodeId ?? null,
        nodeType: failedNode?.nodeType ?? null,
        attempt: failedNode?.attempt ?? run.executionAttempt,
        errorCode: resolvedCode,
        safeMessage: sanitizeObservabilityMessage(rawMessage),
        durationMs: failedNode?.durationMs ?? runDurationMs(run),
        occurredAt: occurredAt.toISOString(),
      });
    }

    const total = allItems.length;
    const offset = (page - 1) * pageSize;
    const items = allItems.slice(offset, offset + pageSize);

    return {
      workspaceId,
      items,
      page,
      pageSize,
      total,
      generatedAt: now.toISOString(),
      dataFreshness: inFlightCount > 0 ? 'delayed' : 'fresh',
    };
  }
}
