import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@agentflow/database/client';
import { AGENT_NODE_TYPE } from '@agentflow/node-contracts';
import { containsRunCredentials } from '@agentflow/shared-types';
import { compileWorkflow } from '@agentflow/workflow-core';
import { validateWorkflowDefinition } from '@agentflow/workflow-schema';
import { PrismaService } from '../../database/prisma.service.js';
import { RunsService } from '../runs/runs.service.js';
import type {
  AgentConversationMessagesDto,
  AgentConversationPageDto,
  CreateAgentConversationDto,
  SendAgentMessageDto,
} from './agent-conversations.dto.js';

const activeStatuses = ['queued', 'running', 'waiting_approval'] as const;

function chatInputName(definition: unknown, workflowId: string): string | null {
  if (!validateWorkflowDefinition(definition, workflowId)) return null;
  if (!definition.nodes.some((node) => node.type === AGENT_NODE_TYPE)) return null;
  const compiled = compileWorkflow(definition, {
    enableAgent: true,
    enableHttp: true,
    enableLlm: true,
  });
  if (!compiled.ok) return null;
  const inputs = definition.inputs;
  const required = inputs.required ?? [];
  if (required.length !== 1) return null;
  const name = required[0];
  if (typeof name !== 'string') return null;
  const field = inputs.properties?.[name];
  return field?.type === 'string' ? name : null;
}

function idempotencyKeyHash(userId: string, key: string): string {
  return createHash('sha256')
    .update(JSON.stringify([userId, key]))
    .digest('hex');
}

function messageTitle(content: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  return normalized.length > 72 ? `${normalized.slice(0, 71)}…` : normalized;
}

function publicMessage(row: {
  id: string;
  conversationId: string;
  workflowRunId: string | null;
  sequence: number;
  role: 'user' | 'assistant';
  content: string | null;
  status: string;
  errorCode: string | null;
  createdAt: Date;
  workflowRun?: {
    status: string;
    errorCode: string | null;
    workflowId: string;
    finishedAt: Date | null;
  } | null;
}) {
  return {
    id: row.id,
    conversationId: row.conversationId,
    runId: row.workflowRunId,
    sequence: row.sequence,
    role: row.role,
    content: row.content,
    status: row.role === 'assistant' && row.workflowRun ? row.workflowRun.status : row.status,
    errorCode: row.workflowRun?.errorCode ?? row.errorCode,
    createdAt: row.createdAt,
    ...(row.workflowRun
      ? { workflowId: row.workflowRun.workflowId, finishedAt: row.workflowRun.finishedAt }
      : {}),
  };
}

@Injectable()
export class AgentConversationsService {
  constructor(
    @Inject(PrismaService) private readonly database: PrismaService,
    @Inject(RunsService) private readonly runs: RunsService,
  ) {}

  async workflows(workspaceId: string) {
    const rows = await this.database.client.workflow.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        status: { not: 'archived' },
        application: { archivedAt: null },
      },
      select: {
        id: true,
        applicationId: true,
        name: true,
        draftDefinition: true,
        application: { select: { name: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    return {
      items: rows.flatMap((row) => {
        const inputName = chatInputName(row.draftDefinition, row.id);
        return inputName
          ? [
              {
                workflowId: row.id,
                workflowName: row.name,
                applicationId: row.applicationId,
                applicationName: row.application.name,
                inputName,
              },
            ]
          : [];
      }),
    };
  }

  async create(workspaceId: string, userId: string, dto: CreateAgentConversationDto) {
    const workflow = await this.database.client.workflow.findFirst({
      where: {
        id: dto.workflowId,
        workspaceId,
        deletedAt: null,
        status: { not: 'archived' },
      },
      select: {
        id: true,
        applicationId: true,
        name: true,
        draftDefinition: true,
        application: { select: { archivedAt: true } },
      },
    });
    if (!workflow || workflow.application.archivedAt)
      throw new NotFoundException({
        code: 'WORKFLOW_NOT_FOUND',
        message: '工作流不存在或已删除。',
      });
    const inputName = chatInputName(workflow.draftDefinition, workflow.id);
    if (!inputName)
      throw new UnprocessableEntityException({
        code: 'AGENT_CHAT_WORKFLOW_UNSUPPORTED',
        message: '工作流必须包含可执行的 Agent，且 Start 输入需要且只需要一个字符串字段。',
      });
    return this.database.client.agentConversation.create({
      data: {
        workspaceId,
        applicationId: workflow.applicationId,
        workflowId: workflow.id,
        createdById: userId,
        title: workflow.name,
        inputName,
      },
      select: {
        id: true,
        workspaceId: true,
        applicationId: true,
        workflowId: true,
        title: true,
        inputName: true,
        createdAt: true,
        lastMessageAt: true,
        workflow: { select: { name: true } },
      },
    });
  }

  async list(workspaceId: string, query: AgentConversationPageDto) {
    const where = { workspaceId };
    const [rows, total] = await this.database.client.$transaction([
      this.database.client.agentConversation.findMany({
        where,
        select: {
          id: true,
          title: true,
          workflowId: true,
          workflow: { select: { name: true } },
          lastMessageAt: true,
          createdAt: true,
          messages: {
            orderBy: { sequence: 'desc' },
            take: 1,
            select: { content: true, role: true, status: true },
          },
        },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.client.agentConversation.count({ where }),
    ]);
    return {
      items: rows.map(({ messages, ...row }) => ({
        ...row,
        latestMessage: messages[0] ?? null,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async messages(workspaceId: string, conversationId: string, query: AgentConversationMessagesDto) {
    await this.assertConversation(workspaceId, conversationId);
    const where = { conversationId, conversation: { workspaceId } };
    const [rows, total] = await this.database.client.$transaction([
      this.database.client.agentMessage.findMany({
        where,
        include: {
          workflowRun: {
            select: { status: true, errorCode: true, workflowId: true, finishedAt: true },
          },
        },
        orderBy: { sequence: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.client.agentMessage.count({ where }),
    ]);
    return {
      items: rows.reverse().map(publicMessage),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async send(
    workspaceId: string,
    conversationId: string,
    userId: string,
    dto: SendAgentMessageDto,
  ) {
    const content = dto.content;
    if (!content.trim())
      throw new BadRequestException({ code: 'MESSAGE_EMPTY', message: '消息不能为空。' });
    if (Buffer.byteLength(content, 'utf8') > 16_000)
      throw new UnprocessableEntityException({
        code: 'MESSAGE_TOO_LARGE',
        message: '消息长度不能超过 16 KB。',
      });

    const prepared = await this.database.client.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "AgentConversation"
        WHERE "id" = ${conversationId}::uuid AND "workspaceId" = ${workspaceId}::uuid
        FOR UPDATE
      `;
      if (!locked.length)
        throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: '会话不存在。' });
      const conversation = await tx.agentConversation.findFirst({
        where: { id: conversationId, workspaceId },
        select: {
          id: true,
          workflowId: true,
          inputName: true,
          title: true,
          nextSequence: true,
        },
      });
      if (!conversation)
        throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: '会话不存在。' });

      const existing = await tx.agentMessage.findUnique({
        where: {
          conversationId_clientMessageId: { conversationId, clientMessageId: dto.clientMessageId },
        },
        select: { id: true, sequence: true, content: true, workflowRunId: true },
      });
      if (existing) {
        if (existing.content !== content)
          throw new ConflictException({
            code: 'MESSAGE_IDEMPOTENCY_CONFLICT',
            message: '该消息标识已用于不同内容。',
          });
        return {
          sequence: existing.sequence,
          workflowId: conversation.workflowId,
          inputName: conversation.inputName,
          existingRunId: existing.workflowRunId,
        };
      }

      const latestAssistant = await tx.agentMessage.findFirst({
        where: { conversationId, role: 'assistant' },
        orderBy: { sequence: 'desc' },
        select: {
          id: true,
          status: true,
          createdAt: true,
          workflowRun: { select: { id: true, status: true } },
        },
      });
      const orphanThresholdMs = 30_000;
      const isStaleOrphan =
        latestAssistant &&
        !latestAssistant.workflowRun &&
        latestAssistant.status === 'queued' &&
        Date.now() - latestAssistant.createdAt.getTime() > orphanThresholdMs;
      if (isStaleOrphan) {
        await tx.agentMessage.update({
          where: { id: latestAssistant.id },
          data: { status: 'failed', errorCode: 'RUN_SUBMISSION_EXPIRED' },
        });
      } else if (
        latestAssistant &&
        (activeStatuses.includes(
          latestAssistant.workflowRun?.status as (typeof activeStatuses)[number],
        ) ||
          (!latestAssistant.workflowRun && latestAssistant.status === 'queued'))
      ) {
        throw new ConflictException({
          code: 'CONVERSATION_RUN_ACTIVE',
          message: '请等待当前 Agent 运行结束后再发送下一条消息。',
        });
      }

      const input = { [conversation.inputName]: content };
      if (containsRunCredentials(input))
        throw new UnprocessableEntityException({
          code: 'INVALID_INPUT',
          message: '消息不能包含凭据或认证令牌。',
        });

      await tx.agentConversation.update({
        where: { id: conversationId },
        data: {
          nextSequence: { increment: 2 },
          lastMessageAt: new Date(),
          ...(conversation.nextSequence === 1
            ? { title: messageTitle(content) || conversation.title }
            : {}),
        },
      });
      await tx.agentMessage.create({
        data: {
          conversationId,
          sequence: conversation.nextSequence,
          role: 'user',
          clientMessageId: dto.clientMessageId,
          content,
          status: 'sent',
        },
      });
      await tx.agentMessage.create({
        data: {
          conversationId,
          sequence: conversation.nextSequence + 1,
          role: 'assistant',
          status: 'queued',
        },
      });
      return {
        sequence: conversation.nextSequence,
        workflowId: conversation.workflowId,
        inputName: conversation.inputName,
        existingRunId: null,
      };
    });

    if (prepared.existingRunId) {
      return {
        run: await this.runs.detail(workspaceId, prepared.existingRunId),
        messages: await this.messages(workspaceId, conversationId, { page: 1, pageSize: 50 }),
      };
    }

    const key = `agent-${conversationId}-${dto.clientMessageId}`;
    let run: Awaited<ReturnType<RunsService['create']>>;
    try {
      run = await this.runs.create(
        workspaceId,
        prepared.workflowId,
        userId,
        { input: { [prepared.inputName]: content } },
        key,
      );
    } catch (error) {
      const idempotencyKey = idempotencyKeyHash(userId, key);
      const persisted = await this.database.client.workflowRun.findUnique({
        where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey } },
        select: { id: true },
      });
      if (persisted) {
        await this.linkRun(conversationId, prepared.sequence, persisted.id);
        run = await this.runs.detail(workspaceId, persisted.id);
      } else {
        const code =
          error instanceof Prisma.PrismaClientKnownRequestError
            ? error.code
            : error instanceof Error && 'getStatus' in error
              ? 'RUN_SUBMISSION_FAILED'
              : 'RUN_SUBMISSION_FAILED';
        await this.database.client.agentMessage.updateMany({
          where: { conversationId, sequence: prepared.sequence + 1, role: 'assistant' },
          data: { status: 'failed', errorCode: code },
        });
        throw error;
      }
    }
    await this.linkRun(conversationId, prepared.sequence, run.runId);
    return {
      run,
      messages: await this.messages(workspaceId, conversationId, { page: 1, pageSize: 50 }),
    };
  }

  private async linkRun(conversationId: string, sequence: number, runId: string) {
    await this.database.client.$transaction([
      this.database.client.agentMessage.updateMany({
        where: { conversationId, sequence: { in: [sequence, sequence + 1] } },
        data: { workflowRunId: runId },
      }),
    ]);
    const run = await this.database.client.workflowRun.findUnique({
      where: { id: runId },
      select: { status: true, errorCode: true },
    });
    if (!run || !['succeeded', 'failed', 'canceled'].includes(run.status)) return;
    const agentNode = await this.database.client.nodeRun.findFirst({
      where: { runId, nodeType: 'core.agent', status: 'succeeded' },
      orderBy: [{ attempt: 'desc' }, { finishedAt: 'desc' }],
      select: { output: true },
    });
    const output = agentNode?.output;
    const result =
      output && typeof output === 'object' && !Array.isArray(output) ? output.result : undefined;
    const content =
      result &&
      typeof result === 'object' &&
      !Array.isArray(result) &&
      typeof result.result === 'string'
        ? result.result
        : null;
    await this.database.client.agentMessage.updateMany({
      where: { conversationId, sequence: sequence + 1, role: 'assistant' },
      data: {
        status: run.status,
        content: run.status === 'succeeded' ? content : null,
        errorCode:
          run.errorCode ??
          (run.status === 'succeeded' && !content ? 'AGENT_RESPONSE_MISSING' : null),
      },
    });
  }

  private async assertConversation(workspaceId: string, conversationId: string) {
    const row = await this.database.client.agentConversation.findFirst({
      where: { id: conversationId, workspaceId },
      select: { id: true },
    });
    if (!row)
      throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: '会话不存在。' });
  }
}
