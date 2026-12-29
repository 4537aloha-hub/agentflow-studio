import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@agentflow/database/client';
import { lockWorkflowRun } from '@agentflow/database';
import { EVENT_PROTOCOL_VERSION, isTerminalRunStatus } from '@agentflow/event-protocol';
import type { RunEventType } from '@agentflow/event-protocol';
import { containsRunCredentials, redactRunData } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';
import { RUN_MAX_TIMEOUT_MS } from '@agentflow/run-queue';
import { AGENT_NODE_TYPE, KNOWLEDGE_RETRIEVAL_NODE_TYPE } from '@agentflow/node-contracts';
import { migrateWorkflowDefinition, validateWorkflowDraftLayout } from '@agentflow/workflow-schema';
import { compileWorkflow, validateExecutionInput } from '@agentflow/workflow-core';
import { PrismaService } from '../../database/prisma.service.js';
import { RunProducer } from './run-producer.js';
import type { CreateRunDto, EventPageDto, RunHistoryDto, RunNodePageDto } from './runs.dto.js';

function canonical(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key]!)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}
function hash(value: JsonValue): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function safeStoredJson(value: Prisma.JsonValue) {
  // PostgreSQL JSONB cannot contain undefined, even though Prisma's JsonObject type allows it.
  return redactRunData(value as JsonValue, process.env.LLM_API_KEY);
}

async function appendRunEvents(
  tx: Prisma.TransactionClient,
  runId: string,
  events: ReadonlyArray<{
    type: RunEventType;
    timestamp: Date;
    nodeRunId?: string;
    payload: Prisma.InputJsonObject;
  }>,
) {
  if (!events.length) return;
  const run = await tx.workflowRun.update({
    where: { id: runId },
    data: { nextEventSeq: { increment: events.length } },
    select: { nextEventSeq: true },
  });
  await tx.runEvent.createMany({
    data: events.map((event, index) => ({
      runId,
      seq: run.nextEventSeq - events.length + index,
      protocolVersion: EVENT_PROTOCOL_VERSION,
      ...event,
    })),
  });
}

const runSelect = {
  id: true,
  workspaceId: true,
  workflowId: true,
  workflowVersionId: true,
  status: true,
  snapshotHash: true,
  snapshotRevision: true,
  snapshotSchemaVersion: true,
  executionAttempt: true,
  cancelRequestedAt: true,
  workflow: { select: { name: true } },
  createdBy: { select: { id: true, displayName: true } },
  startedAt: true,
  finishedAt: true,
  createdAt: true,
  output: true,
  errorCode: true,
  safeErrorMessage: true,
} as const satisfies Prisma.WorkflowRunSelect;
type RunDetails = Prisma.WorkflowRunGetPayload<{ select: typeof runSelect }>;

function response(run: RunDetails) {
  const { id, output, errorCode, safeErrorMessage, snapshotHash, ...details } = run;
  return {
    ...details,
    runId: id,
    snapshotId: id,
    snapshotHash,
    result: safeStoredJson(output),
    error: errorCode ? { code: errorCode, message: safeErrorMessage } : null,
  };
}

@Injectable()
export class RunsService {
  constructor(
    @Inject(PrismaService) private readonly database: PrismaService,
    @Inject(RunProducer) private readonly producer: RunProducer,
  ) {}

  async create(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: CreateRunDto,
    key?: string,
  ) {
    if (key !== undefined && !/^[A-Za-z0-9._-]{1,120}$/.test(key)) {
      throw new BadRequestException({
        code: 'INVALID_IDEMPOTENCY_KEY',
        message: '幂等键格式无效。',
      });
    }
    if (dto.draftRevision != null && dto.workflowVersionId != null) {
      throw new BadRequestException({
        code: 'INVALID_SNAPSHOT_SELECTOR',
        message: '请选择草稿修订或已发布版本。',
      });
    }
    const { input } = dto;
    if (
      !validateExecutionInput(input) ||
      Buffer.byteLength(JSON.stringify(input)) > 64_000 ||
      containsRunCredentials(input)
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_INPUT',
        message: '运行输入必须是 64 KB 以内的 JSON，且不能包含凭据。',
      });
    }
    const requestHash = hash({
      workflowId,
      input,
      draftRevision: dto.draftRevision ?? null,
      workflowVersionId: dto.workflowVersionId ?? null,
    });
    const idempotencyKey = key ? hash([userId, key]) : randomUUID();
    const client = this.database.client;
    const unique = { workspaceId_idempotencyKey: { workspaceId, idempotencyKey } };
    const findExisting = async () => {
      const existing = await client.workflowRun.findUnique({
        where: unique,
        select: { ...runSelect, requestHash: true },
      });
      if (!existing) return null;
      if (existing.requestHash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message: '该幂等键已用于不同的请求。',
        });
      }
      return existing;
    };
    const existing = await findExisting();
    if (existing) {
      const workflow = await client.workflow.findFirst({
        where: { id: workflowId, workspaceId, deletedAt: null },
        select: { id: true },
      });
      if (!workflow)
        throw new NotFoundException({
          code: 'WORKFLOW_NOT_FOUND',
          message: '工作流不存在或已删除。',
        });
      return response(existing);
    }
    let run: RunDetails;
    try {
      run = await client.$transaction(async (tx) => {
        const workflowLock = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Workflow"
          WHERE "id" = ${workflowId}::uuid
            AND "workspaceId" = ${workspaceId}::uuid
            AND "deletedAt" IS NULL
          FOR UPDATE
        `;
        if (!workflowLock.length)
          throw new NotFoundException({
            code: 'WORKFLOW_NOT_FOUND',
            message: '工作流不存在或已删除。',
          });
        const workflow = await tx.workflow.findFirst({
          where: { id: workflowId, workspaceId, deletedAt: null },
          select: {
            status: true,
            draftRevision: true,
            draftDefinition: true,
            draftLayout: true,
            application: { select: { archivedAt: true } },
          },
        });
        if (!workflow)
          throw new NotFoundException({
            code: 'WORKFLOW_NOT_FOUND',
            message: '工作流不存在或已删除。',
          });
        if (workflow.status === 'archived' || workflow.application.archivedAt) {
          throw new ConflictException({
            code: 'WORKFLOW_ARCHIVED',
            message: '已归档的工作流不能运行。',
          });
        }
        const version = dto.workflowVersionId
          ? await tx.workflowVersion.findFirst({
              where: { id: dto.workflowVersionId, workflowId },
              select: { id: true, versionNumber: true, definition: true },
            })
          : null;
        if (dto.workflowVersionId && !version) {
          throw new NotFoundException({
            code: 'VERSION_NOT_FOUND',
            message: '该工作流没有此发布版本。',
          });
        }
        if (dto.draftRevision != null && dto.draftRevision !== workflow.draftRevision) {
          throw new ConflictException({
            code: 'DRAFT_REVISION_CONFLICT',
            message: '草稿修订已变更。',
            currentRevision: workflow.draftRevision,
          });
        }
        const rawSnapshot = version ? version.definition : workflow.draftDefinition;
        const migrated = migrateWorkflowDefinition(rawSnapshot, workflowId);
        if (!migrated.ok) {
          throw new UnprocessableEntityException({
            code:
              migrated.code === 'SCHEMA_VERSION_UNSUPPORTED'
                ? 'SCHEMA_VERSION_UNSUPPORTED'
                : 'INVALID_SNAPSHOT',
            message: migrated.message,
          });
        }
        const snapshot = migrated.definition;
        if (
          !validateExecutionInput(snapshot) ||
          snapshot.nodes.length > 100 ||
          snapshot.edges.length > 200 ||
          snapshot.nodes.some((node) => node.id.length > 160 || node.type.length > 160) ||
          snapshot.settings.timeoutMs > RUN_MAX_TIMEOUT_MS ||
          Buffer.byteLength(JSON.stringify(snapshot)) > 256_000 ||
          containsRunCredentials(snapshot as unknown as JsonValue)
        ) {
          throw new UnprocessableEntityException({
            code: 'INVALID_SNAPSHOT',
            message: '快照结构、大小、工作流时限或凭据检查未通过。',
          });
        }
        const compiled = compileWorkflow(snapshot, {
          enableLlm: true,
          enableHttp: true,
          enableAgent: true,
          enableKnowledge: true,
        });
        if (!compiled.ok) {
          const issue = compiled.issues[0];
          throw new UnprocessableEntityException({
            code: issue?.code ?? 'INVALID_SNAPSHOT',
            message: issue?.message ?? '工作流无法执行。',
          });
        }
        const datasetIds = [
          ...new Set(
            snapshot.nodes
              .filter((node) => node.type === KNOWLEDGE_RETRIEVAL_NODE_TYPE)
              .map((node) =>
                typeof node.config === 'object' &&
                node.config !== null &&
                !Array.isArray(node.config) &&
                typeof node.config.knowledgeBaseId === 'string'
                  ? node.config.knowledgeBaseId.trim()
                  : '',
              )
              .filter(Boolean),
          ),
        ];
        if (datasetIds.length) {
          const datasets = await tx.dataset.findMany({
            where: { id: { in: datasetIds }, deletedAt: null },
            select: { id: true, workspaceId: true },
          });
          if (datasets.some((dataset) => dataset.workspaceId !== workspaceId)) {
            throw new ForbiddenException({
              code: 'KNOWLEDGE_DATASET_FORBIDDEN',
              message: '工作流引用了其他工作空间的知识库，禁止越权检索。',
            });
          }
          if (datasets.length !== datasetIds.length) {
            throw new UnprocessableEntityException({
              code: 'KNOWLEDGE_DATASET_INVALID',
              message: '工作流引用的知识库不存在。',
            });
          }
        }
        const hasModelNodes = snapshot.nodes.some(
          ({ type }) => type === 'core.llm' || type === AGENT_NODE_TYPE,
        );
        const workspaceProfiles = hasModelNodes
          ? await tx.modelProfile.findMany({
              where: { workspaceId, enabled: true },
              select: { id: true, profileKey: true, isDefault: true, toolCallingSupported: true },
            })
          : [];
        const envHasLlmProvider =
          process.env.LLM_PROVIDER === 'openai-compatible' ||
          (process.env.LLM_PROVIDER === 'mock' && process.env.NODE_ENV !== 'production');
        if (hasModelNodes && !envHasLlmProvider && workspaceProfiles.length === 0) {
          throw new UnprocessableEntityException({
            code: 'LLM_PROVIDER_NOT_CONFIGURED',
            message: '运行服务未启用模型供应商。',
          });
        }
        const envSupportsToolCalling =
          (process.env.LLM_PROVIDER === 'mock' && process.env.NODE_ENV !== 'production') ||
          (process.env.LLM_PROVIDER === 'openai-compatible' &&
            process.env.LLM_TOOL_CALLING_SUPPORTED === 'true');
        const toolAgentNodes = snapshot.nodes.filter(
          (node) =>
            node.type === AGENT_NODE_TYPE &&
            typeof node.config === 'object' &&
            node.config !== null &&
            !Array.isArray(node.config) &&
            Array.isArray(node.config.toolIds) &&
            node.config.toolIds.length > 0,
        );
        if (
          toolAgentNodes.length > 0 &&
          toolAgentNodes.some((node) => {
            const rawProfileId =
              typeof node.config === 'object' &&
              node.config !== null &&
              !Array.isArray(node.config) &&
              typeof node.config.modelProfileId === 'string'
                ? node.config.modelProfileId.trim() || 'default'
                : 'default';
            const matched =
              rawProfileId === 'default'
                ? workspaceProfiles.find((p) => p.isDefault)
                : workspaceProfiles.find(
                    (p) => p.profileKey === rawProfileId || p.id === rawProfileId,
                  );
            if (matched) return !matched.toolCallingSupported;
            return !envSupportsToolCalling;
          })
        ) {
          throw new UnprocessableEntityException({
            code: 'LLM_TOOL_CALLING_UNSUPPORTED',
            message: '运行服务未明确启用模型工具调用能力。',
          });
        }
        if (!validateExecutionInput(input, snapshot.inputs)) {
          throw new UnprocessableEntityException({
            code: 'INVALID_INPUT',
            message: '运行输入不符合 Start 输入契约。',
          });
        }
        return tx.workflowRun.create({
          data: {
            workspaceId,
            workflowId,
            workflowVersionId: version?.id ?? null,
            createdById: userId,
            snapshotSchemaVersion: snapshot.schemaVersion,
            snapshotRevision: version?.versionNumber ?? workflow.draftRevision,
            snapshotHash: hash(snapshot as unknown as JsonValue),
            definitionSnapshot: snapshot as unknown as Prisma.InputJsonValue,
            layoutSnapshot:
              !version && validateWorkflowDraftLayout(workflow.draftLayout)
                ? workflow.draftLayout
                : Prisma.DbNull,
            input: input === null ? Prisma.JsonNull : input,
            requestHash,
            idempotencyKey,
            nextDispatchAt: new Date(),
            nextEventSeq: 2,
            events: {
              create: {
                seq: 1,
                type: 'run.queued',
                protocolVersion: EVENT_PROTOCOL_VERSION,
                payload: {},
              },
            },
          },
          select: runSelect,
        });
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
        throw error;
      const concurrent = await findExisting();
      if (!concurrent) throw error;
      return response(concurrent);
    }
    await this.producer.enqueue(run.id);
    return response(run);
  }

  async history(workspaceId: string, workflowId: string, query: RunHistoryDto) {
    const client = this.database.client;
    if (
      !(await client.workflow.findFirst({
        where: { id: workflowId, workspaceId, deletedAt: null },
        select: { id: true },
      }))
    ) {
      throw new NotFoundException({
        code: 'WORKFLOW_NOT_FOUND',
        message: '工作流不存在或已删除。',
      });
    }
    return this.list(workspaceId, query, workflowId);
  }

  async list(workspaceId: string, query: RunHistoryDto, workflowId?: string) {
    const client = this.database.client;
    const where = {
      workspaceId,
      workflow: { deletedAt: null },
      ...(workflowId ? { workflowId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await client.$transaction([
      client.workflowRun.findMany({
        where,
        select: runSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      client.workflowRun.count({ where }),
    ]);
    return { items: rows.map(response), total, page: query.page, pageSize: query.pageSize };
  }

  async detail(workspaceId: string, runId: string) {
    const run = await this.database.client.workflowRun.findFirst({
      where: { id: runId, workspaceId, workflow: { deletedAt: null } },
      select: runSelect,
    });
    if (!run) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: '运行记录不存在。' });
    return response(run);
  }

  private async assertVisibleRun(workspaceId: string, runId: string) {
    if (
      !(await this.database.client.workflowRun.findFirst({
        where: { id: runId, workspaceId, workflow: { deletedAt: null } },
        select: { id: true },
      }))
    )
      throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: '运行记录不存在。' });
  }

  async snapshot(workspaceId: string, runId: string) {
    const run = await this.database.client.workflowRun.findFirst({
      where: { id: runId, workspaceId, workflow: { deletedAt: null } },
      select: { definitionSnapshot: true, layoutSnapshot: true },
    });
    if (!run) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: '运行记录不存在。' });
    return {
      definition: safeStoredJson(run.definitionSnapshot),
      layout: run.layoutSnapshot,
    };
  }

  async cancel(workspaceId: string, runId: string) {
    const client = this.database.client;
    const changed = await client.$transaction(async (tx) => {
      const { row, now } = await lockWorkflowRun(tx, runId, workspaceId);
      if (!row) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: '运行记录不存在。' });
      if (row.cancelRequestedAt) return false;
      if (isTerminalRunStatus(row.status))
        throw new ConflictException({ code: 'RUN_ALREADY_TERMINAL', message: '运行已结束。' });
      if (row.status !== 'queued' && row.status !== 'running' && row.status !== 'waiting_approval')
        throw new ConflictException({
          code: 'RUN_NOT_CANCELABLE',
          message: '当前运行状态无法取消。',
        });
      const immediate = row.status === 'queued' || row.status === 'waiting_approval';
      const waitingApprovals =
        row.status === 'waiting_approval'
          ? await tx.pendingApproval.findMany({ where: { runId, status: 'pending' } })
          : [];
      const events: Array<{
        type: RunEventType;
        timestamp: Date;
        nodeRunId?: string;
        payload: Prisma.InputJsonObject;
      }> = [
        {
          type: 'run.cancel_requested',
          timestamp: now,
          payload: { attempt: row.executionAttempt },
        },
      ];
      for (const approval of waitingApprovals) {
        await tx.pendingApproval.update({
          where: { id: approval.id },
          data: { status: 'canceled', decidedAt: now },
        });
        await tx.agentCheckpoint.update({
          where: { id: approval.checkpointId },
          data: { status: 'canceled' },
        });
        await tx.agentStep.update({
          where: { id: approval.agentStepId },
          data: {
            status: 'canceled',
            finishedAt: now,
            durationMs: Math.max(0, now.getTime() - approval.createdAt.getTime()),
          },
        });
        await tx.nodeRun.update({
          where: { id: approval.nodeRunId },
          data: {
            status: 'canceled',
            finishedAt: now,
            durationMs: Math.max(0, now.getTime() - approval.createdAt.getTime()),
          },
        });
        events.push({
          type: 'approval.canceled',
          timestamp: now,
          nodeRunId: approval.nodeRunId,
          payload: {
            attempt: approval.attempt,
            nodeId: approval.nodeId,
            approvalId: approval.id,
            toolName: approval.toolName,
          },
        });
        events.push({
          type: 'node.canceled',
          timestamp: now,
          nodeRunId: approval.nodeRunId,
          payload: { attempt: approval.attempt, nodeId: approval.nodeId },
        });
      }
      if (immediate)
        events.push({
          type: 'run.canceled',
          timestamp: now,
          payload: { attempt: row.executionAttempt },
        });
      await appendRunEvents(tx, runId, events);
      await tx.workflowRun.update({
        where: { id: runId },
        data: {
          cancelRequestedAt: now,
          ...(immediate
            ? {
                status: 'canceled' as const,
                finishedAt: now,
                nextDispatchAt: null,
                leaseExpiresAt: null,
              }
            : {}),
        },
      });
      return true;
    });
    if (changed) this.producer.notify(runId);
    return this.detail(workspaceId, runId);
  }

  async nodes(workspaceId: string, runId: string, query: RunNodePageDto) {
    await this.assertVisibleRun(workspaceId, runId);
    const where = {
      runId,
      run: { workspaceId },
      ...(query.attempt === undefined ? {} : { attempt: query.attempt }),
      ...(query.nodeId === undefined ? {} : { nodeId: query.nodeId }),
    };
    const client = this.database.client;
    return client.$transaction(
      async (tx) => {
        const paging = {
          where,
          orderBy: [{ attempt: 'asc' }, { startedAt: 'asc' }, { nodeId: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        } satisfies Prisma.NodeRunFindManyArgs;
        const total = await tx.nodeRun.count({ where });
        const page = { total, page: query.page, pageSize: query.pageSize };
        if (query.view === 'summary') {
          const items = await tx.nodeRun.findMany({
            ...paging,
            omit: { input: true, output: true },
          });
          return { items, ...page };
        }
        const items = await tx.nodeRun.findMany(paging);
        const pageNodeRunIds = items.map(({ id }) => id);
        const pageNodeIds = [...new Set(items.map(({ nodeId }) => nodeId))];
        const calls = pageNodeIds.length
          ? await tx.llmCall.findMany({
              where: {
                runId,
                run: { workspaceId },
                callId: 'main',
                nodeId: { in: pageNodeIds },
              },
              select: {
                nodeId: true,
                callId: true,
                attempt: true,
                status: true,
                provider: true,
                model: true,
                errorCode: true,
                startedAt: true,
                finishedAt: true,
              },
            })
          : [];
        const steps = pageNodeRunIds.length
          ? await tx.agentStep.findMany({
              where: {
                runId,
                run: { workspaceId },
                nodeRunId: { in: pageNodeRunIds },
              },
              orderBy: [{ attempt: 'asc' }, { nodeId: 'asc' }, { stepIndex: 'asc' }],
            })
          : [];
        const callByNodeAttempt = new Map(
          calls.map((call) => [`${call.nodeId}:${call.attempt}`, call] as const),
        );
        const stepsByNodeRunId = new Map<string, typeof steps>();
        for (const step of steps) {
          if (!step.nodeRunId) continue;
          const group = stepsByNodeRunId.get(step.nodeRunId);
          if (group) group.push(step);
          else stepsByNodeRunId.set(step.nodeRunId, [step]);
        }
        const presence = items.length
          ? await tx.$queryRaw<Array<{ id: string; hasInput: boolean; hasOutput: boolean }>>`
      SELECT id, input IS NOT NULL AS "hasInput", output IS NOT NULL AS "hasOutput"
      FROM "NodeRun" WHERE "runId" = ${runId}::uuid
        AND id IN (${Prisma.join(items.map(({ id }) => Prisma.sql`${id}::uuid`))})
    `
          : [];
        const byId = new Map(presence.map((row) => [row.id, row]));
        return {
          items: items.map((node) => ({
            ...node,
            input: safeStoredJson(node.input),
            output: safeStoredJson(node.output),
            hasInput: byId.get(node.id)?.hasInput ?? false,
            hasOutput: byId.get(node.id)?.hasOutput ?? false,
            llmCall: callByNodeAttempt.get(`${node.nodeId}:${node.attempt}`) ?? null,
            agentSteps: (stepsByNodeRunId.get(node.id) ?? []).map((step) => ({
              ...step,
              input: safeStoredJson(step.input),
              output: safeStoredJson(step.output),
              usage: safeStoredJson(step.usage),
            })),
          })),
          total,
          page: query.page,
          pageSize: query.pageSize,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async events(workspaceId: string, runId: string, query: EventPageDto) {
    await this.assertVisibleRun(workspaceId, runId);
    const rows = await this.database.client.runEvent.findMany({
      where: { runId, run: { workspaceId }, seq: { gt: query.afterSeq } },
      orderBy: { seq: 'asc' },
      take: query.limit + 1,
    });
    const items = rows.slice(0, query.limit);
    return {
      items: items.map((event) => ({ ...event, payload: safeStoredJson(event.payload) })),
      nextAfterSeq: items.at(-1)?.seq ?? query.afterSeq,
      hasMore: rows.length > query.limit,
    };
  }
}
