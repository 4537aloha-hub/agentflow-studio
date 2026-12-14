import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { once } from 'node:events';
import type { Request, Response } from 'express';
import {
  EVENT_PROTOCOL_VERSION,
  isTerminalRunStatus,
  RUN_EVENT_TYPES,
} from '@agentflow/event-protocol';
import { containsRunCredentials } from '@agentflow/shared-types';
import { PrismaService } from '../../database/prisma.service.js';
import { AuthService } from '../auth/auth.service.js';
import { RunNotifications } from './run-notifications.js';

function cursorValue(value: unknown) {
  if (value === undefined || value === '') return undefined;
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9][0-9]{0,9})$/.test(value) ||
    Number(value) > 2_147_483_647
  ) {
    throw new BadRequestException({
      code: 'RUN_CURSOR_INVALID',
      message: '事件游标必须是有效的非负序号。',
    });
  }
  return Number(value);
}

function heartbeatInterval() {
  const value = Number(process.env.RUN_STREAM_HEARTBEAT_MS ?? '15000');
  return Number.isInteger(value) && value >= 1_000 && value <= 30_000 ? value : 15_000;
}

const eventTypes = new Set<string>(RUN_EVENT_TYPES);

function frame(row: {
  runId: string;
  type: string;
  seq: number;
  timestamp: Date;
  protocolVersion: number;
  payload: unknown;
}) {
  const source =
    row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {};
  const payload: Record<string, string | number> = {};
  if (
    row.type.startsWith('node.') &&
    typeof source.nodeId === 'string' &&
    source.nodeId.length > 0 &&
    source.nodeId.length <= 320 &&
    !containsRunCredentials(source.nodeId)
  )
    payload.nodeId = source.nodeId;
  if (
    typeof source.attempt === 'number' &&
    Number.isSafeInteger(source.attempt) &&
    source.attempt > 0
  )
    payload.attempt = source.attempt;
  // Unknown persisted types still move the cursor using a neutral wire event name.
  const type =
    eventTypes.has(row.type) && row.protocolVersion === EVENT_PROTOCOL_VERSION
      ? row.type
      : 'run.unknown';
  const event = {
    protocolVersion: row.protocolVersion,
    runId: row.runId,
    seq: row.seq,
    timestamp: row.timestamp.toISOString(),
    type,
    payload,
  };
  return `id: ${row.seq}\nevent: ${type}\ndata: ${JSON.stringify(event)}\n\n`;
}

@Injectable()
export class RunStreamService implements OnModuleDestroy {
  private readonly connections = new Set<AbortController>();
  private readonly users = new Map<string, number>();

  constructor(
    private readonly database: PrismaService,
    private readonly auth: AuthService,
    private readonly notifications: RunNotifications,
  ) {}

  onModuleDestroy() {
    for (const stream of this.connections) stream.abort();
  }

  async stream(
    workspaceId: string,
    runId: string,
    userId: string,
    request: Request,
    response: Response,
  ) {
    const header = cursorValue(request.headers['last-event-id']);
    const query = cursorValue(request.query.afterSeq);
    if (
      (header !== undefined && query !== undefined && header !== query) ||
      (request.query.cursorRunId !== undefined && request.query.cursorRunId !== runId)
    ) {
      throw new BadRequestException({
        code: 'RUN_CURSOR_INVALID',
        message: '事件游标与当前运行不匹配。',
      });
    }
    let seq = header ?? query ?? 0;
    const client = this.database.client;
    const where = { id: runId, workspaceId };
    const run = await client.workflowRun.findFirst({
      where,
      select: { status: true, nextEventSeq: true },
    });
    if (!run) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: '运行记录不存在。' });
    if (seq >= run.nextEventSeq) {
      throw new ConflictException({
        code: 'RUN_CURSOR_AHEAD',
        message: '事件游标超前，请从头恢复。',
      });
    }
    if (isTerminalRunStatus(run.status) && seq === run.nextEventSeq - 1) {
      response.status(204).end();
      return;
    }
    const count = this.users.get(userId) ?? 0;
    if (this.connections.size >= 64 || count >= 4) {
      throw new ServiceUnavailableException({
        code: 'RUN_STREAM_LIMIT',
        message: '运行订阅已达上限。',
      });
    }
    const controller = new AbortController();
    const { signal } = controller;
    this.connections.add(controller);
    this.users.set(userId, count + 1);
    const abort = () => controller.abort();
    response.once('close', abort);
    response.once('error', abort);
    let notified = false;
    let wake: (() => void) | undefined;
    const unsubscribe = this.notifications.watch(runId, () => {
      notified = true;
      wake?.();
    });
    const heartbeatMs = heartbeatInterval();
    const expires = Date.now() + 60_000;
    let lastHeartbeat = Date.now();
    let authorizeAt = 0;
    const token = request.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];

    async function write(value: string) {
      signal.throwIfAborted();
      if (!response.write(value)) await once(response, 'drain', { signal });
    }

    function wait() {
      if (notified || signal.aborted) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          wake = undefined;
          resolve();
        };
        const timer = setTimeout(finish, 2_000);
        wake = finish;
        signal.addEventListener('abort', finish, { once: true });
      });
    }

    const hardLimit = setTimeout(abort, 60_000);
    try {
      if (response.destroyed) return;
      response.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        'X-Accel-Buffering': 'no',
      });
      response.flushHeaders();
      await write(': connected\n\n');
      while (!signal.aborted && Date.now() < expires) {
        notified = false;
        if (Date.now() >= authorizeAt) {
          const principal = token ? await this.auth.verifyAccessToken(token) : null;
          if (
            principal?.userId !== userId ||
            !(await client.workspaceMember.findUnique({
              where: { workspaceId_userId: { workspaceId, userId } },
              select: { role: true },
            }))
          )
            break;
          authorizeAt = Date.now() + 5_000;
        }
        const state = await client.workflowRun.findFirst({
          where,
          select: { status: true, nextEventSeq: true },
        });
        if (!state) break;
        const rows = await client.runEvent.findMany({
          where: { runId, run: { workspaceId }, seq: { gt: seq, lt: state.nextEventSeq } },
          orderBy: { seq: 'asc' },
          take: 64,
        });
        for (const row of rows) {
          if (row.seq !== seq + 1) return;
          await write(frame(row));
          seq = row.seq;
        }
        if (isTerminalRunStatus(state.status) && seq >= state.nextEventSeq - 1) break;
        if (rows.length === 64) continue;
        if (Date.now() - lastHeartbeat >= heartbeatMs) {
          await write(': heartbeat\n\n');
          lastHeartbeat = Date.now();
        }
        await wait();
      }
    } catch {
      // The browser resumes from its last applied event on any transport or read failure.
    } finally {
      clearTimeout(hardLimit);
      unsubscribe();
      response.off('close', abort);
      response.off('error', abort);
      this.connections.delete(controller);
      const remaining = (this.users.get(userId) ?? 1) - 1;
      if (remaining) this.users.set(userId, remaining);
      else this.users.delete(userId);
      if (!response.destroyed) response.end();
    }
  }
}
