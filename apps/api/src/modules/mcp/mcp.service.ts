import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@agentflow/database/client';
import { containsRunCredentials, redactRunData } from '@agentflow/shared-types';
import type {
  JsonSchema,
  JsonValue,
  McpServerRecord,
  McpToolCallAuditRecord,
  McpToolRecord,
  McpWorkspaceOverview,
} from '@agentflow/shared-types';
import { API_ENVIRONMENT, type ApiEnvironment } from '../../config/environment.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  decryptModelApiKey,
  encryptModelApiKey,
  maskModelApiKey,
} from '../model-profiles/model-profiles.crypto.js';
import { McpClientError, mcpDiscoverTools, mcpInvokeTool } from './mcp.client.js';
import type {
  CreateMcpServerDto,
  InvokeMcpToolDto,
  RejectMcpCallDto,
  UpdateMcpServerDto,
  UpdateMcpToolPolicyDto,
} from './mcp.dto.js';
import {
  BUILTIN_CONTROLLED_TOOLS,
  inferMcpToolRisk,
  normalizeMcpInputSchema,
  parseMcpAllowedOrigins,
  validateMcpEndpointUrl,
  validateMcpToolArguments,
} from './mcp.security.js';

function toServerRecord(
  row: {
    id: string;
    workspaceId: string;
    name: string;
    description: string | null;
    endpointUrl: string;
    authHeaderName: string;
    authSecretEncrypted: string | null;
    authSecretMasked: string | null;
    timeoutMs: number;
    maxOutputBytes: number;
    enabled: boolean;
    lastSyncedAt: Date | null;
    lastSyncStatus: string | null;
    lastSyncError: string | null;
    createdAt: Date;
    updatedAt: Date;
    _count?: { tools: number };
  },
  toolCountFallback = 0,
): McpServerRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    endpointUrl: row.endpointUrl,
    authHeaderName: row.authHeaderName,
    hasAuthSecret: Boolean(row.authSecretEncrypted),
    authSecretMasked: row.authSecretMasked,
    timeoutMs: row.timeoutMs,
    maxOutputBytes: row.maxOutputBytes,
    enabled: row.enabled,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    lastSyncStatus:
      row.lastSyncStatus === 'ok' || row.lastSyncStatus === 'failed' ? row.lastSyncStatus : null,
    lastSyncError: row.lastSyncError,
    toolCount: row._count?.tools ?? toolCountFallback,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toToolRecord(row: {
  id: string;
  serverId: string;
  toolName: string;
  description: string | null;
  inputSchema: Prisma.JsonValue;
  riskLevel: 'low' | 'medium' | 'high';
  requireApproval: boolean;
  enabled: boolean;
  lastSyncedAt: Date;
  server: { name: string };
}): McpToolRecord {
  return {
    id: row.id,
    serverId: row.serverId,
    serverName: row.server.name,
    toolName: row.toolName,
    description: row.description,
    inputSchema: normalizeMcpInputSchema(row.inputSchema),
    riskLevel: row.riskLevel,
    requireApproval: row.requireApproval,
    enabled: row.enabled,
    lastSyncedAt: row.lastSyncedAt.toISOString(),
  };
}

function toAuditRecord(row: {
  id: string;
  workspaceId: string;
  serverId: string;
  toolId: string | null;
  toolName: string;
  status: 'pending_approval' | 'approved' | 'rejected' | 'succeeded' | 'failed' | 'blocked';
  riskLevel: 'low' | 'medium' | 'high';
  arguments: Prisma.JsonValue;
  output: Prisma.JsonValue | null;
  errorCode: string | null;
  safeErrorMessage: string | null;
  durationMs: number | null;
  retryCount: number;
  decidedAt: Date | null;
  decisionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  server: { name: string };
  requestedBy: { id: string; displayName: string | null };
  decidedBy: { id: string; displayName: string | null } | null;
}): McpToolCallAuditRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    serverId: row.serverId,
    serverName: row.server.name,
    toolId: row.toolId,
    toolName: row.toolName,
    status: row.status,
    riskLevel: row.riskLevel,
    arguments: redactRunData(row.arguments as JsonValue),
    output: row.output === null ? null : redactRunData(row.output as JsonValue),
    errorCode: row.errorCode,
    safeErrorMessage: row.safeErrorMessage,
    durationMs: row.durationMs,
    retryCount: row.retryCount,
    requestedBy: row.requestedBy,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    decisionReason: row.decisionReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class McpService {
  constructor(
    @Inject(PrismaService) private readonly database: PrismaService,
    @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment,
  ) {}

  private decryptServerSecret(encrypted: string | null): string | null {
    if (!encrypted) return null;
    return decryptModelApiKey(encrypted, this.environment.jwtSecret);
  }

  private assertEndpointAllowed(rawUrl: string): string {
    const checked = validateMcpEndpointUrl(rawUrl);
    if (!checked.ok) {
      if (checked.code === 'MCP_ORIGIN_NOT_ALLOWED') {
        throw new ForbiddenException({ code: checked.code, message: checked.message });
      }
      throw new UnprocessableEntityException({ code: checked.code, message: checked.message });
    }
    return checked.normalizedUrl;
  }

  async getOverview(workspaceId: string): Promise<McpWorkspaceOverview> {
    const client = this.database.client;
    const [servers, tools, calls] = await Promise.all([
      client.mcpServer.findMany({
        where: { workspaceId },
        include: { _count: { select: { tools: true } } },
        orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
      }),
      client.mcpTool.findMany({
        where: { workspaceId },
        include: { server: { select: { name: true } } },
        orderBy: [{ server: { name: 'asc' } }, { toolName: 'asc' }],
      }),
      client.mcpToolCallAudit.findMany({
        where: { workspaceId },
        include: {
          server: { select: { name: true } },
          requestedBy: { select: { id: true, displayName: true } },
          decidedBy: { select: { id: true, displayName: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 30,
      }),
    ]);

    return {
      builtinTools: [...BUILTIN_CONTROLLED_TOOLS],
      allowedOriginsConfigured: parseMcpAllowedOrigins(),
      servers: servers.map((row) => toServerRecord(row)),
      tools: tools.map(toToolRecord),
      recentCalls: calls.map(toAuditRecord),
    };
  }

  async createServer(
    workspaceId: string,
    userId: string,
    dto: CreateMcpServerDto,
  ): Promise<McpServerRecord> {
    const normalizedUrl = this.assertEndpointAllowed(dto.endpointUrl);
    const client = this.database.client;
    const existing = await client.mcpServer.findUnique({
      where: { workspaceId_name: { workspaceId, name: dto.name } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'MCP_SERVER_NAME_CONFLICT',
        message: `MCP Server 名称 "${dto.name}" 在当前工作空间已存在。`,
      });
    }

    const secret = dto.authSecret?.trim() || '';
    if (secret && /[\r\n]/.test(secret)) {
      throw new BadRequestException({
        code: 'INVALID_AUTH_SECRET',
        message: '认证凭据不得包含换行符。',
      });
    }
    const created = await client.mcpServer.create({
      data: {
        workspaceId,
        name: dto.name,
        description: dto.description ?? null,
        endpointUrl: normalizedUrl,
        authHeaderName: dto.authHeaderName ?? 'Authorization',
        authSecretEncrypted: secret ? encryptModelApiKey(secret, this.environment.jwtSecret) : null,
        authSecretMasked: secret ? maskModelApiKey(secret) : null,
        timeoutMs: dto.timeoutMs ?? 10_000,
        maxOutputBytes: dto.maxOutputBytes ?? 32_768,
        enabled: dto.enabled ?? true,
        createdById: userId,
        updatedById: userId,
      },
      include: { _count: { select: { tools: true } } },
    });
    return toServerRecord(created);
  }

  async updateServer(
    workspaceId: string,
    serverId: string,
    userId: string,
    dto: UpdateMcpServerDto,
  ): Promise<McpServerRecord> {
    const client = this.database.client;
    const existing = await client.mcpServer.findFirst({
      where: { id: serverId, workspaceId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'MCP_SERVER_NOT_FOUND', message: 'MCP Server 不存在。' });
    }
    const nextUrl = dto.endpointUrl
      ? this.assertEndpointAllowed(dto.endpointUrl)
      : existing.endpointUrl;

    let authSecretEncrypted = existing.authSecretEncrypted;
    let authSecretMasked = existing.authSecretMasked;
    if (dto.clearAuthSecret) {
      authSecretEncrypted = null;
      authSecretMasked = null;
    } else if (dto.authSecret?.trim()) {
      const secret = dto.authSecret.trim();
      if (/[\r\n]/.test(secret)) {
        throw new BadRequestException({
          code: 'INVALID_AUTH_SECRET',
          message: '认证凭据不得包含换行符。',
        });
      }
      authSecretEncrypted = encryptModelApiKey(secret, this.environment.jwtSecret);
      authSecretMasked = maskModelApiKey(secret);
    }

    const updated = await client.mcpServer.update({
      where: { id: existing.id },
      data: {
        name: dto.name ?? existing.name,
        description: dto.description !== undefined ? dto.description : existing.description,
        endpointUrl: nextUrl,
        authHeaderName: dto.authHeaderName ?? existing.authHeaderName,
        authSecretEncrypted,
        authSecretMasked,
        timeoutMs: dto.timeoutMs ?? existing.timeoutMs,
        maxOutputBytes: dto.maxOutputBytes ?? existing.maxOutputBytes,
        enabled: dto.enabled ?? existing.enabled,
        updatedById: userId,
      },
      include: { _count: { select: { tools: true } } },
    });
    return toServerRecord(updated);
  }

  async deleteServer(workspaceId: string, serverId: string): Promise<void> {
    const existing = await this.database.client.mcpServer.findFirst({
      where: { id: serverId, workspaceId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'MCP_SERVER_NOT_FOUND', message: 'MCP Server 不存在。' });
    }
    await this.database.client.mcpServer.delete({ where: { id: existing.id } });
  }

  async syncServerTools(
    workspaceId: string,
    serverId: string,
  ): Promise<{ server: McpServerRecord; syncedCount: number; tools: McpToolRecord[] }> {
    const client = this.database.client;
    const server = await client.mcpServer.findFirst({
      where: { id: serverId, workspaceId },
    });
    if (!server) {
      throw new NotFoundException({ code: 'MCP_SERVER_NOT_FOUND', message: 'MCP Server 不存在。' });
    }
    if (!server.enabled) {
      throw new ConflictException({
        code: 'MCP_SERVER_DISABLED',
        message: '该 MCP Server 已停用，请启用后再同步工具。',
      });
    }
    const normalizedUrl = this.assertEndpointAllowed(server.endpointUrl);
    const authSecret = this.decryptServerSecret(server.authSecretEncrypted);
    const now = new Date();

    try {
      const discovered = await mcpDiscoverTools({
        endpointUrl: normalizedUrl,
        authHeaderName: server.authHeaderName,
        authSecret,
        timeoutMs: server.timeoutMs,
        maxOutputBytes: server.maxOutputBytes,
      });

      await client.$transaction(async (tx) => {
        const discoveredNames = discovered.map((item) => item.name);
        await tx.mcpTool.deleteMany({
          where: {
            serverId: server.id,
            workspaceId,
            ...(discoveredNames.length ? { toolName: { notIn: discoveredNames } } : {}),
          },
        });
        for (const item of discovered) {
          const schema = normalizeMcpInputSchema(item.inputSchema);
          const inferred = inferMcpToolRisk(item.name, item.description, item.annotations);
          await tx.mcpTool.upsert({
            where: { serverId_toolName: { serverId: server.id, toolName: item.name } },
            create: {
              workspaceId,
              serverId: server.id,
              toolName: item.name,
              description: item.description,
              inputSchema: JSON.parse(JSON.stringify(schema)) as Prisma.InputJsonValue,
              riskLevel: inferred.riskLevel,
              requireApproval: inferred.requireApproval,
              enabled: true,
              lastSyncedAt: now,
            },
            update: {
              description: item.description,
              inputSchema: JSON.parse(JSON.stringify(schema)) as Prisma.InputJsonValue,
              lastSyncedAt: now,
            },
          });
        }
        await tx.mcpServer.update({
          where: { id: server.id },
          data: {
            lastSyncedAt: now,
            lastSyncStatus: 'ok',
            lastSyncError: null,
          },
        });
      });

      const [updatedServer, updatedTools] = await Promise.all([
        client.mcpServer.findUniqueOrThrow({
          where: { id: server.id },
          include: { _count: { select: { tools: true } } },
        }),
        client.mcpTool.findMany({
          where: { serverId: server.id, workspaceId },
          include: { server: { select: { name: true } } },
          orderBy: { toolName: 'asc' },
        }),
      ]);
      return {
        server: toServerRecord(updatedServer),
        syncedCount: updatedTools.length,
        tools: updatedTools.map(toToolRecord),
      };
    } catch (error) {
      const code = error instanceof McpClientError ? error.code : 'MCP_SYNC_FAILED';
      const msg = error instanceof Error ? error.message : '同步 MCP Server 工具失败。';
      await client.mcpServer.update({
        where: { id: server.id },
        data: {
          lastSyncedAt: now,
          lastSyncStatus: 'failed',
          lastSyncError: msg.slice(0, 300),
        },
      });
      if (code === 'MCP_AUTH_FAILED') {
        throw new ForbiddenException({ code, message: msg });
      }
      throw new UnprocessableEntityException({ code, message: msg });
    }
  }

  async updateToolPolicy(
    workspaceId: string,
    toolId: string,
    dto: UpdateMcpToolPolicyDto,
  ): Promise<McpToolRecord> {
    const existing = await this.database.client.mcpTool.findFirst({
      where: { id: toolId, workspaceId },
      include: { server: { select: { name: true } } },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'MCP_TOOL_NOT_FOUND', message: 'MCP 工具不存在。' });
    }
    const nextRisk = dto.riskLevel ?? existing.riskLevel;
    const nextApproval =
      dto.requireApproval !== undefined
        ? dto.requireApproval
        : nextRisk === 'high'
          ? true
          : existing.requireApproval;
    const updated = await this.database.client.mcpTool.update({
      where: { id: existing.id },
      data: {
        riskLevel: nextRisk,
        requireApproval: nextApproval,
        enabled: dto.enabled ?? existing.enabled,
      },
      include: { server: { select: { name: true } } },
    });
    return toToolRecord(updated);
  }

  private async executeRpcAndPersistAudit(
    auditId: string,
    server: {
      endpointUrl: string;
      authHeaderName: string;
      authSecretEncrypted: string | null;
      timeoutMs: number;
      maxOutputBytes: number;
    },
    toolName: string,
    args: JsonValue,
    extraUpdate: Prisma.McpToolCallAuditUncheckedUpdateInput = {},
  ): Promise<McpToolCallAuditRecord> {
    const normalizedUrl = this.assertEndpointAllowed(server.endpointUrl);
    const authSecret = this.decryptServerSecret(server.authSecretEncrypted);
    const startedAt = Date.now();
    try {
      const result = await mcpInvokeTool(toolName, args, {
        endpointUrl: normalizedUrl,
        authHeaderName: server.authHeaderName,
        authSecret,
        timeoutMs: server.timeoutMs,
        maxOutputBytes: server.maxOutputBytes,
      });
      const durationMs = Math.max(1, Date.now() - startedAt);
      const updated = await this.database.client.mcpToolCallAudit.update({
        where: { id: auditId },
        data: {
          ...extraUpdate,
          status: result.isError ? 'failed' : 'succeeded',
          output: JSON.parse(JSON.stringify(result.output)) as Prisma.InputJsonValue,
          errorCode: result.isError ? 'MCP_TOOL_REPORTED_ERROR' : null,
          safeErrorMessage: result.isError ? '远端 MCP 工具执行返回了业务错误。' : null,
          durationMs,
        },
        include: {
          server: { select: { name: true } },
          requestedBy: { select: { id: true, displayName: true } },
          decidedBy: { select: { id: true, displayName: true } },
        },
      });
      return toAuditRecord(updated);
    } catch (error) {
      const durationMs = Math.max(1, Date.now() - startedAt);
      const code = error instanceof McpClientError ? error.code : 'MCP_CALL_FAILED';
      const message = error instanceof Error ? error.message : 'MCP 工具调用失败。';
      const updated = await this.database.client.mcpToolCallAudit.update({
        where: { id: auditId },
        data: {
          ...extraUpdate,
          status: 'failed',
          errorCode: code,
          safeErrorMessage: message.slice(0, 500),
          durationMs,
        },
        include: {
          server: { select: { name: true } },
          requestedBy: { select: { id: true, displayName: true } },
          decidedBy: { select: { id: true, displayName: true } },
        },
      });
      return toAuditRecord(updated);
    }
  }

  async invokeTool(
    workspaceId: string,
    toolId: string,
    userId: string,
    dto: InvokeMcpToolDto,
  ): Promise<McpToolCallAuditRecord> {
    const client = this.database.client;
    const tool = await client.mcpTool.findFirst({
      where: { id: toolId, workspaceId },
      include: { server: true },
    });
    if (!tool) {
      throw new NotFoundException({ code: 'MCP_TOOL_NOT_FOUND', message: 'MCP 工具不存在。' });
    }
    if (!tool.enabled || !tool.server.enabled) {
      throw new ConflictException({
        code: 'MCP_TOOL_DISABLED',
        message: '该 MCP 工具或所属 Server 已停用，禁止调用。',
      });
    }
    if (containsRunCredentials(dto.arguments)) {
      throw new UnprocessableEntityException({
        code: 'MCP_CREDENTIALS_IN_ARGUMENTS',
        message: '工具调用参数中检测到敏感凭据，已被拦截。',
      });
    }
    const schema: JsonSchema = normalizeMcpInputSchema(tool.inputSchema);
    const argCheck = validateMcpToolArguments(dto.arguments, schema);
    if (!argCheck.ok) {
      throw new UnprocessableEntityException({
        code: 'MCP_INVALID_ARGUMENTS',
        message: argCheck.message,
      });
    }

    // Re-check network allowlist before invoking or queuing approval.
    this.assertEndpointAllowed(tool.server.endpointUrl);

    const safeArgs = redactRunData(dto.arguments);
    const needsApproval = tool.requireApproval || tool.riskLevel === 'high';
    const audit = await client.mcpToolCallAudit.create({
      data: {
        workspaceId,
        serverId: tool.serverId,
        toolId: tool.id,
        toolName: tool.toolName,
        status: needsApproval ? 'pending_approval' : 'approved',
        riskLevel: tool.riskLevel,
        arguments: JSON.parse(JSON.stringify(safeArgs)) as Prisma.InputJsonValue,
        requestedById: userId,
      },
      include: {
        server: { select: { name: true } },
        requestedBy: { select: { id: true, displayName: true } },
        decidedBy: { select: { id: true, displayName: true } },
      },
    });

    if (needsApproval) {
      return toAuditRecord(audit);
    }

    return this.executeRpcAndPersistAudit(audit.id, tool.server, tool.toolName, dto.arguments);
  }

  async approveCall(
    workspaceId: string,
    callId: string,
    deciderUserId: string,
  ): Promise<McpToolCallAuditRecord> {
    const call = await this.database.client.mcpToolCallAudit.findFirst({
      where: { id: callId, workspaceId },
      include: { server: true },
    });
    if (!call) {
      throw new NotFoundException({ code: 'MCP_CALL_NOT_FOUND', message: 'MCP 调用记录不存在。' });
    }
    if (call.status !== 'pending_approval') {
      throw new ConflictException({
        code: 'MCP_CALL_NOT_PENDING',
        message: '仅待审批状态的 MCP 高风险调用可执行批准。',
      });
    }
    if (!call.server.enabled) {
      throw new ConflictException({
        code: 'MCP_SERVER_DISABLED',
        message: '所属 MCP Server 已停用，无法执行已批准的调用。',
      });
    }
    return this.executeRpcAndPersistAudit(
      call.id,
      call.server,
      call.toolName,
      call.arguments as JsonValue,
      {
        decidedById: deciderUserId,
        decidedAt: new Date(),
        decisionReason: '人工审批通过并执行',
      },
    );
  }

  async rejectCall(
    workspaceId: string,
    callId: string,
    deciderUserId: string,
    dto: RejectMcpCallDto,
  ): Promise<McpToolCallAuditRecord> {
    const call = await this.database.client.mcpToolCallAudit.findFirst({
      where: { id: callId, workspaceId },
    });
    if (!call) {
      throw new NotFoundException({ code: 'MCP_CALL_NOT_FOUND', message: 'MCP 调用记录不存在。' });
    }
    if (call.status !== 'pending_approval') {
      throw new ConflictException({
        code: 'MCP_CALL_NOT_PENDING',
        message: '仅待审批状态的 MCP 高风险调用可执行拒绝。',
      });
    }
    const updated = await this.database.client.mcpToolCallAudit.update({
      where: { id: call.id },
      data: {
        status: 'rejected',
        decidedById: deciderUserId,
        decidedAt: new Date(),
        decisionReason: dto.reason?.trim() || '人工审批拒绝该高风险工具调用。',
      },
      include: {
        server: { select: { name: true } },
        requestedBy: { select: { id: true, displayName: true } },
        decidedBy: { select: { id: true, displayName: true } },
      },
    });
    return toAuditRecord(updated);
  }

  async retryCall(workspaceId: string, callId: string): Promise<McpToolCallAuditRecord> {
    const call = await this.database.client.mcpToolCallAudit.findFirst({
      where: { id: callId, workspaceId },
      include: { server: true },
    });
    if (!call) {
      throw new NotFoundException({ code: 'MCP_CALL_NOT_FOUND', message: 'MCP 调用记录不存在。' });
    }
    if (call.status !== 'failed') {
      throw new ConflictException({
        code: 'MCP_CALL_NOT_RETRYABLE',
        message: '仅失败状态的 MCP 调用允许重试。',
      });
    }
    if (!call.server.enabled) {
      throw new ConflictException({
        code: 'MCP_SERVER_DISABLED',
        message: '所属 MCP Server 已停用，无法重试。',
      });
    }
    return this.executeRpcAndPersistAudit(
      call.id,
      call.server,
      call.toolName,
      call.arguments as JsonValue,
      {
        retryCount: call.retryCount + 1,
      },
    );
  }
}
