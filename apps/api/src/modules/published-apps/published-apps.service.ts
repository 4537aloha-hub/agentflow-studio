import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@agentflow/database/client';
import { KNOWLEDGE_RETRIEVAL_NODE_TYPE } from '@agentflow/node-contracts';
import { containsRunCredentials, formatRunTraceId, redactRunData } from '@agentflow/shared-types';
import type {
  JsonSchema,
  JsonValue,
  PaginatedResult,
  PublicWebAppDescriptor,
  PublicWebAppRunResponse,
  PublishedAppAuditLogItem,
  PublishedAppConfigRecord,
  PublishedAppTokenCreated,
  PublishedAppTokenSummary,
} from '@agentflow/shared-types';
import { compileWorkflow, validateExecutionInput } from '@agentflow/workflow-core';
import { migrateWorkflowDefinition } from '@agentflow/workflow-schema';
import type { Request } from 'express';
import { PrismaService } from '../../database/prisma.service.js';
import { RedisService } from '../../redis/redis.service.js';
import { AuthService } from '../auth/auth.service.js';
import { RunsService } from '../runs/runs.service.js';
import type {
  CreatePublishedAppTokenDto,
  InvokePublishedAppRunDto,
  PublishedAppAuditQueryDto,
  UpsertPublishedAppDto,
} from './published-apps.dto.js';
import {
  deriveDefaultSlug,
  deriveInputFieldsFromSchema,
  extractBearerJwt,
  extractPublishedAppApiToken,
  generatePublishedAppToken,
  hashPublishedAppToken,
  InMemoryMinuteRateLimiter,
  normalizeStoredInputFields,
} from './published-apps.security.js';

interface AuthContext {
  authorized: boolean;
  accessType: 'public' | 'member' | 'api_token' | 'anonymous';
  actorUserId: string | null;
  tokenId: string | null;
  callerKey: string;
  rejection?: { statusCode: number; code: string; message: string };
}

function clientIpFromRequest(request: Request): string {
  const forwarded = request.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const candidate = raw?.split(',')[0]?.trim() || request.ip || 'unknown';
  return candidate.slice(0, 64);
}

function toTokenSummary(token: {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  createdBy: { id: string; displayName: string | null };
}): PublishedAppTokenSummary {
  return {
    id: token.id,
    name: token.name,
    tokenPrefix: token.tokenPrefix,
    createdBy: token.createdBy,
    lastUsedAt: token.lastUsedAt ? token.lastUsedAt.toISOString() : null,
    expiresAt: token.expiresAt ? token.expiresAt.toISOString() : null,
    revokedAt: token.revokedAt ? token.revokedAt.toISOString() : null,
    createdAt: token.createdAt.toISOString(),
  };
}
function toAuditItem(log: {
  id: string;
  workflowVersionId: string | null;
  runId: string | null;
  tokenId: string | null;
  actorUserId: string | null;
  accessType: string;
  outcome: string;
  statusCode: number;
  errorCode: string | null;
  inputBytes: number | null;
  createdAt: Date;
}): PublishedAppAuditLogItem {
  return {
    id: log.id,
    workflowVersionId: log.workflowVersionId,
    runId: log.runId,
    traceId: log.runId ? formatRunTraceId(log.runId) : null,
    tokenId: log.tokenId,
    actorUserId: log.actorUserId,
    accessType: log.accessType,
    outcome: log.outcome,
    statusCode: log.statusCode,
    errorCode: log.errorCode,
    inputBytes: log.inputBytes,
    createdAt: log.createdAt.toISOString(),
  };
}

function safeJsonValue(value: Prisma.JsonValue | null): JsonValue {
  if (value === null || value === undefined) return null;
  return redactRunData(value as JsonValue);
}

@Injectable()
export class PublishedAppsService {
  private readonly fallbackLimiter = new InMemoryMinuteRateLimiter();

  constructor(
    @Inject(PrismaService) private readonly database: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(RunsService) private readonly runsService: RunsService,
  ) {}

  private evaluateAvailability(app: {
    enabled: boolean;
    workflow: {
      status: string;
      deletedAt: Date | null;
      application: { archivedAt: Date | null };
    };
    workflowVersion: { id: string; definition: Prisma.JsonValue } | null;
    workflowId: string;
  }): { available: boolean; unavailableReason: string | null; inputsSchema: JsonSchema | null } {
    if (!app.enabled) {
      return {
        available: false,
        unavailableReason: '该已发布 WebApp 当前已被管理员停用。',
        inputsSchema: null,
      };
    }
    if (app.workflow.deletedAt) {
      return {
        available: false,
        unavailableReason: '所属工作流已删除，当前发布版本不可用。',
        inputsSchema: null,
      };
    }
    if (app.workflow.application.archivedAt) {
      return {
        available: false,
        unavailableReason: '所属 AI 应用已归档，当前发布版本不可用。',
        inputsSchema: null,
      };
    }
    if (app.workflow.status === 'archived') {
      return {
        available: false,
        unavailableReason: '所属工作流已归档，当前发布版本不可用。',
        inputsSchema: null,
      };
    }
    if (!app.workflowVersion) {
      return {
        available: false,
        unavailableReason: '绑定的工作流发布版本不存在或已失效。',
        inputsSchema: null,
      };
    }
    const migrated = migrateWorkflowDefinition(app.workflowVersion.definition, app.workflowId);
    if (!migrated.ok) {
      return {
        available: false,
        unavailableReason: `绑定版本的 Schema 不兼容：${migrated.message}`,
        inputsSchema: null,
      };
    }
    return {
      available: true,
      unavailableReason: null,
      inputsSchema: migrated.definition.inputs,
    };
  }

  private async ensureVersionIsolatedInWorkspace(
    workspaceId: string,
    workflowId: string,
    versionDefinition: unknown,
  ): Promise<JsonSchema> {
    const migrated = migrateWorkflowDefinition(versionDefinition, workflowId);
    if (!migrated.ok) {
      throw new UnprocessableEntityException({
        code: migrated.code,
        message: migrated.message,
      });
    }
    const compiled = compileWorkflow(migrated.definition, {
      enableLlm: true,
      enableHttp: true,
      enableAgent: true,
      enableKnowledge: true,
    });
    if (!compiled.ok) {
      const issue = compiled.issues[0];
      throw new UnprocessableEntityException({
        code: issue?.code ?? 'INVALID_SNAPSHOT',
        message: issue?.message ?? '所选版本未通过执行校验，无法发布为 WebApp。',
      });
    }
    const datasetIds = [
      ...new Set(
        migrated.definition.nodes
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
    if (datasetIds.length > 0) {
      const datasets = await this.database.client.dataset.findMany({
        where: { id: { in: datasetIds }, deletedAt: null },
        select: { id: true, workspaceId: true },
      });
      if (datasets.some((dataset) => dataset.workspaceId !== workspaceId)) {
        throw new ForbiddenException({
          code: 'KNOWLEDGE_DATASET_FORBIDDEN',
          message: '所选版本引用了其他工作空间的知识库，禁止对外发布。',
        });
      }
      if (datasets.length !== datasetIds.length) {
        throw new UnprocessableEntityException({
          code: 'KNOWLEDGE_DATASET_INVALID',
          message: '所选版本引用的知识库不存在。',
        });
      }
    }
    return migrated.definition.inputs;
  }

  async getConfig(
    workspaceId: string,
    workflowId: string,
  ): Promise<PublishedAppConfigRecord | null> {
    const workflow = await this.database.client.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!workflow) {
      throw new NotFoundException({
        code: 'WORKFLOW_NOT_FOUND',
        message: '工作流不存在或已删除。',
      });
    }
    const app = await this.database.client.publishedApp.findFirst({
      where: { workflowId, workspaceId, workflow: { deletedAt: null } },
      include: {
        workflow: {
          select: {
            status: true,
            deletedAt: true,
            application: { select: { archivedAt: true } },
          },
        },
        workflowVersion: {
          select: {
            id: true,
            versionNumber: true,
            schemaVersion: true,
            definitionHash: true,
            definition: true,
            publishedAt: true,
          },
        },
        tokens: {
          orderBy: { createdAt: 'desc' },
          include: { createdBy: { select: { id: true, displayName: true } } },
        },
        auditLogs: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });
    if (!app) return null;

    const availability = this.evaluateAvailability(app);
    return {
      id: app.id,
      workspaceId: app.workspaceId,
      workflowId: app.workflowId,
      workflowVersionId: app.workflowVersionId,
      versionNumber: app.workflowVersion.versionNumber,
      schemaVersion: app.workflowVersion.schemaVersion,
      definitionHashPrefix: app.workflowVersion.definitionHash.slice(0, 12),
      publishedAt: app.workflowVersion.publishedAt.toISOString(),
      slug: app.slug,
      name: app.name,
      description: app.description,
      icon: app.icon,
      uiMode: app.uiMode,
      accessMode: app.accessMode,
      enabled: app.enabled,
      available: availability.available,
      unavailableReason: availability.unavailableReason,
      inputConfig: normalizeStoredInputFields(app.inputConfig),
      rateLimitPerMinute: app.rateLimitPerMinute,
      maxInputBytes: app.maxInputBytes,
      updatedAt: app.updatedAt.toISOString(),
      tokens: app.tokens.map(toTokenSummary),
      recentAudits: app.auditLogs.map(toAuditItem),
    };
  }

  async upsertConfig(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: UpsertPublishedAppDto,
  ): Promise<PublishedAppConfigRecord> {
    const client = this.database.client;
    const workflow = await client.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        application: { select: { archivedAt: true } },
      },
    });
    if (!workflow) {
      throw new NotFoundException({
        code: 'WORKFLOW_NOT_FOUND',
        message: '工作流不存在或已删除。',
      });
    }
    if (workflow.status === 'archived' || workflow.application.archivedAt) {
      throw new ConflictException({
        code: 'WORKFLOW_ARCHIVED',
        message: '已归档的工作流或应用无法配置对外发布。',
      });
    }

    const version = await client.workflowVersion.findFirst({
      where: { id: dto.workflowVersionId, workflowId },
      select: {
        id: true,
        versionNumber: true,
        schemaVersion: true,
        definition: true,
        definitionHash: true,
        publishedAt: true,
      },
    });
    if (!version) {
      throw new NotFoundException({
        code: 'VERSION_NOT_FOUND',
        message: '请选择该工作流已发布的不可变版本。',
      });
    }

    const inputsSchema = await this.ensureVersionIsolatedInWorkspace(
      workspaceId,
      workflowId,
      version.definition,
    );

    const existing = await client.publishedApp.findFirst({
      where: { workflowId, workspaceId, workflow: { deletedAt: null } },
      select: { id: true, slug: true, accessMode: true, icon: true, enabled: true },
    });

    const slug = dto.slug ?? existing?.slug ?? deriveDefaultSlug(dto.name, workflowId);
    const conflictSlug = await client.publishedApp.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (conflictSlug && conflictSlug.id !== existing?.id) {
      throw new ConflictException({
        code: 'PUBLISHED_APP_SLUG_CONFLICT',
        message: `访问路径 slug "${slug}" 已被其他发布应用占用，请更换后重试。`,
      });
    }

    const inputConfig =
      dto.inputConfig && dto.inputConfig.length > 0
        ? dto.inputConfig
        : deriveInputFieldsFromSchema(inputsSchema);

    if (existing) {
      await client.publishedApp.update({
        where: { id: existing.id },
        data: {
          workflowVersionId: version.id,
          slug,
          name: dto.name,
          description: dto.description ?? null,
          icon: dto.icon ?? existing.icon,
          uiMode: dto.uiMode ?? 'form',
          accessMode: dto.accessMode ?? existing.accessMode,
          enabled: dto.enabled ?? existing.enabled,
          inputConfig: JSON.parse(JSON.stringify(inputConfig)) as Prisma.InputJsonValue,
          ...(dto.rateLimitPerMinute !== undefined
            ? { rateLimitPerMinute: dto.rateLimitPerMinute }
            : {}),
          ...(dto.maxInputBytes !== undefined ? { maxInputBytes: dto.maxInputBytes } : {}),
          updatedById: userId,
        },
      });
    } else {
      await client.publishedApp.create({
        data: {
          workspaceId,
          workflowId,
          workflowVersionId: version.id,
          slug,
          name: dto.name,
          description: dto.description ?? null,
          icon: dto.icon ?? '🚀',
          uiMode: dto.uiMode ?? 'form',
          // Default private as strictly required by stage 6B security specification.
          accessMode: dto.accessMode ?? 'private',
          enabled: dto.enabled ?? true,
          inputConfig: JSON.parse(JSON.stringify(inputConfig)) as Prisma.InputJsonValue,
          rateLimitPerMinute: dto.rateLimitPerMinute ?? 30,
          maxInputBytes: dto.maxInputBytes ?? 32_768,
          createdById: userId,
          updatedById: userId,
        },
      });
    }

    const updated = await this.getConfig(workspaceId, workflowId);
    if (!updated) {
      throw new NotFoundException({ code: 'PUBLISHED_APP_NOT_FOUND', message: '发布配置不存在。' });
    }
    return updated;
  }

  async createToken(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: CreatePublishedAppTokenDto,
  ): Promise<PublishedAppTokenCreated> {
    const app = await this.database.client.publishedApp.findFirst({
      where: { workflowId, workspaceId, workflow: { deletedAt: null } },
      select: { id: true },
    });
    if (!app) {
      throw new NotFoundException({
        code: 'PUBLISHED_APP_NOT_FOUND',
        message: '请先保存 WebApp 发布配置后再创建 API Token。',
      });
    }
    let expiresAt: Date | null = null;
    if (dto.expiresAt) {
      expiresAt = new Date(dto.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
        throw new BadRequestException({
          code: 'INVALID_EXPIRES_AT',
          message: '过期时间必须晚于当前时间。',
        });
      }
    }

    const generated = generatePublishedAppToken();
    const created = await this.database.client.publishedAppToken.create({
      data: {
        publishedAppId: app.id,
        workspaceId,
        name: dto.name,
        tokenPrefix: generated.tokenPrefix,
        tokenHash: generated.tokenHash,
        createdById: userId,
        expiresAt,
      },
      include: { createdBy: { select: { id: true, displayName: true } } },
    });

    return {
      token: toTokenSummary(created),
      plainToken: generated.plainToken,
    };
  }

  async revokeToken(workspaceId: string, workflowId: string, tokenId: string): Promise<void> {
    const app = await this.database.client.publishedApp.findFirst({
      where: { workflowId, workspaceId, workflow: { deletedAt: null } },
      select: { id: true },
    });
    if (!app) {
      throw new NotFoundException({
        code: 'PUBLISHED_APP_NOT_FOUND',
        message: '发布配置不存在。',
      });
    }
    const token = await this.database.client.publishedAppToken.findFirst({
      where: { id: tokenId, publishedAppId: app.id, workspaceId },
      select: { id: true, revokedAt: true },
    });
    if (!token) {
      throw new NotFoundException({ code: 'TOKEN_NOT_FOUND', message: 'API Token 不存在。' });
    }
    if (!token.revokedAt) {
      await this.database.client.publishedAppToken.update({
        where: { id: token.id },
        data: { revokedAt: new Date() },
      });
    }
  }

  async listAuditLogs(
    workspaceId: string,
    workflowId: string,
    query: PublishedAppAuditQueryDto,
  ): Promise<PaginatedResult<PublishedAppAuditLogItem>> {
    const app = await this.database.client.publishedApp.findFirst({
      where: { workflowId, workspaceId, workflow: { deletedAt: null } },
      select: { id: true },
    });
    if (!app) {
      throw new NotFoundException({
        code: 'PUBLISHED_APP_NOT_FOUND',
        message: '发布配置不存在。',
      });
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = { publishedAppId: app.id, workspaceId };
    const [total, items] = await Promise.all([
      this.database.client.publishedAppAuditLog.count({ where }),
      this.database.client.publishedAppAuditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: items.map(toAuditItem), page, pageSize, total };
  }

  private async recordAudit(params: {
    publishedAppId: string;
    workspaceId: string;
    workflowVersionId?: string | null;
    runId?: string | null;
    tokenId?: string | null;
    actorUserId?: string | null;
    accessType: string;
    outcome: string;
    statusCode: number;
    errorCode?: string | null;
    clientIp?: string | null;
    inputBytes?: number | null;
  }): Promise<void> {
    await this.database.client.publishedAppAuditLog.create({
      data: {
        publishedAppId: params.publishedAppId,
        workspaceId: params.workspaceId,
        workflowVersionId: params.workflowVersionId ?? null,
        runId: params.runId ?? null,
        tokenId: params.tokenId ?? null,
        actorUserId: params.actorUserId ?? null,
        accessType: params.accessType,
        outcome: params.outcome,
        statusCode: params.statusCode,
        errorCode: params.errorCode ?? null,
        clientIp: params.clientIp ?? null,
        inputBytes: params.inputBytes ?? null,
      },
    });
  }

  private async authorizeRequest(
    app: { id: string; workspaceId: string; accessMode: 'private' | 'public' | 'token_only' },
    request: Request,
  ): Promise<AuthContext> {
    const ip = clientIpFromRequest(request);
    const rawApiToken = extractPublishedAppApiToken({
      ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
      ...(request.headers['x-api-key'] !== undefined
        ? { 'x-api-key': request.headers['x-api-key'] }
        : {}),
    });

    if (rawApiToken) {
      const tokenHash = hashPublishedAppToken(rawApiToken);
      const stored = await this.database.client.publishedAppToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          publishedAppId: true,
          workspaceId: true,
          revokedAt: true,
          expiresAt: true,
        },
      });
      const now = Date.now();
      if (
        !stored ||
        stored.publishedAppId !== app.id ||
        stored.workspaceId !== app.workspaceId ||
        stored.revokedAt !== null ||
        (stored.expiresAt !== null && stored.expiresAt.getTime() <= now)
      ) {
        return {
          authorized: false,
          accessType: 'api_token',
          actorUserId: null,
          tokenId: null,
          callerKey: `ip:${ip}`,
          rejection: {
            statusCode: 401,
            code: 'INVALID_API_TOKEN',
            message: 'API Token 无效、已吊销或已过期。',
          },
        };
      }
      void this.database.client.publishedAppToken
        .update({ where: { id: stored.id }, data: { lastUsedAt: new Date() } })
        .catch(() => undefined);
      return {
        authorized: true,
        accessType: 'api_token',
        actorUserId: null,
        tokenId: stored.id,
        callerKey: `tok:${stored.id}`,
      };
    }

    const jwt = extractBearerJwt(request.headers.authorization);
    let memberUserId: string | null = null;
    if (jwt) {
      const principal = await this.authService.verifyAccessToken(jwt);
      if (principal) {
        const membership = await this.database.client.workspaceMember.findUnique({
          where: {
            workspaceId_userId: { workspaceId: app.workspaceId, userId: principal.userId },
          },
          select: { userId: true },
        });
        if (membership) {
          memberUserId = membership.userId;
        }
      }
    }

    if (app.accessMode === 'public') {
      return {
        authorized: true,
        accessType: memberUserId ? 'member' : 'public',
        actorUserId: memberUserId,
        tokenId: null,
        callerKey: memberUserId ? `usr:${memberUserId}` : `ip:${ip}`,
      };
    }

    if (app.accessMode === 'private') {
      if (memberUserId) {
        return {
          authorized: true,
          accessType: 'member',
          actorUserId: memberUserId,
          tokenId: null,
          callerKey: `usr:${memberUserId}`,
        };
      }
      return {
        authorized: false,
        accessType: 'anonymous',
        actorUserId: null,
        tokenId: null,
        callerKey: `ip:${ip}`,
        rejection: {
          statusCode: jwt ? 403 : 401,
          code: jwt ? 'PUBLISHED_APP_FORBIDDEN' : 'PUBLISHED_APP_UNAUTHORIZED',
          message: jwt
            ? '当前账号无权访问此私有已发布应用。'
            : '此应用为私有应用，请登录本工作空间账号或提供有效 API Token。',
        },
      };
    }

    // accessMode === 'token_only'
    return {
      authorized: false,
      accessType: memberUserId ? 'member' : 'anonymous',
      actorUserId: memberUserId,
      tokenId: null,
      callerKey: memberUserId ? `usr:${memberUserId}` : `ip:${ip}`,
      rejection: {
        statusCode: 401,
        code: 'API_TOKEN_REQUIRED',
        message: '此发布应用仅允许使用有效 API Token 调用。',
      },
    };
  }

  private async checkRateLimit(
    publishedAppId: string,
    callerKey: string,
    limitPerMinute: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const nowMs = Date.now();
    const minuteBucket = Math.floor(nowMs / 60_000);
    const retryAfterSeconds = Math.max(1, 60 - Math.floor((nowMs % 60_000) / 1000));
    const redisKey = `af:ratelimit:pubapp:${publishedAppId}:${callerKey}:${minuteBucket}`;

    try {
      const conn = this.redis.connection;
      if (conn.status === 'ready') {
        const count = await conn.incr(redisKey);
        if (count === 1) {
          await conn.expire(redisKey, 65);
        }
        return { allowed: count <= limitPerMinute, retryAfterSeconds };
      }
    } catch {
      // Fall back to bounded in-memory limiter when Redis is transiently unavailable.
    }
    return this.fallbackLimiter.consume(redisKey, limitPerMinute, nowMs);
  }

  private async loadPublishedAppBySlug(slug: string) {
    const normalized = slug.trim().toLowerCase();
    const app = await this.database.client.publishedApp.findUnique({
      where: { slug: normalized },
      include: {
        workflow: {
          select: {
            status: true,
            deletedAt: true,
            application: { select: { archivedAt: true } },
          },
        },
        workflowVersion: {
          select: {
            id: true,
            versionNumber: true,
            schemaVersion: true,
            definition: true,
            definitionHash: true,
            publishedAt: true,
          },
        },
      },
    });
    if (!app) {
      throw new NotFoundException({
        code: 'PUBLISHED_APP_NOT_FOUND',
        message: '未找到对应的已发布 WebApp。',
      });
    }
    return app;
  }

  async getPublicDescriptor(slug: string, request: Request): Promise<PublicWebAppDescriptor> {
    const app = await this.loadPublishedAppBySlug(slug);
    const auth = await this.authorizeRequest(app, request);
    const availability = this.evaluateAvailability(app);
    const canSeeInputs = app.accessMode === 'public' || auth.authorized;

    return {
      slug: app.slug,
      name: app.name,
      description: app.description,
      icon: app.icon,
      uiMode: app.uiMode,
      accessMode: app.accessMode,
      enabled: app.enabled,
      available: availability.available,
      unavailableReason: availability.unavailableReason,
      requiresAuth: app.accessMode !== 'public',
      authorized: auth.authorized,
      version: app.workflowVersion
        ? {
            versionNumber: app.workflowVersion.versionNumber,
            schemaVersion: app.workflowVersion.schemaVersion,
            definitionHashPrefix: app.workflowVersion.definitionHash.slice(0, 12),
            publishedAt: app.workflowVersion.publishedAt.toISOString(),
          }
        : null,
      inputConfig: canSeeInputs ? normalizeStoredInputFields(app.inputConfig) : [],
      inputsSchema: canSeeInputs ? availability.inputsSchema : null,
      rateLimitPerMinute: app.rateLimitPerMinute,
      maxInputBytes: app.maxInputBytes,
    };
  }

  async invokePublishedRun(
    slug: string,
    dto: InvokePublishedAppRunDto,
    request: Request,
    idempotencyKey?: string,
  ): Promise<PublicWebAppRunResponse> {
    const app = await this.loadPublishedAppBySlug(slug);
    const ip = clientIpFromRequest(request);
    const auth = await this.authorizeRequest(app, request);

    if (!auth.authorized) {
      const rejection = auth.rejection ?? {
        statusCode: 401,
        code: 'PUBLISHED_APP_UNAUTHORIZED',
        message: '未获授权调用该已发布应用。',
      };
      await this.recordAudit({
        publishedAppId: app.id,
        workspaceId: app.workspaceId,
        workflowVersionId: app.workflowVersionId,
        tokenId: auth.tokenId,
        actorUserId: auth.actorUserId,
        accessType: auth.accessType,
        outcome: rejection.statusCode === 403 ? 'forbidden' : 'unauthorized',
        statusCode: rejection.statusCode,
        errorCode: rejection.code,
        clientIp: ip,
      });
      if (rejection.statusCode === 403) {
        throw new ForbiddenException({ code: rejection.code, message: rejection.message });
      }
      throw new UnauthorizedException({ code: rejection.code, message: rejection.message });
    }

    const availability = this.evaluateAvailability(app);
    if (!availability.available) {
      await this.recordAudit({
        publishedAppId: app.id,
        workspaceId: app.workspaceId,
        workflowVersionId: app.workflowVersionId,
        tokenId: auth.tokenId,
        actorUserId: auth.actorUserId,
        accessType: auth.accessType,
        outcome: 'version_unavailable',
        statusCode: 503,
        errorCode: 'PUBLISHED_VERSION_UNAVAILABLE',
        clientIp: ip,
      });
      throw new ServiceUnavailableException({
        code: 'PUBLISHED_VERSION_UNAVAILABLE',
        message: availability.unavailableReason ?? '当前已发布版本不可用。',
      });
    }

    const rate = await this.checkRateLimit(app.id, auth.callerKey, app.rateLimitPerMinute);
    if (!rate.allowed) {
      await this.recordAudit({
        publishedAppId: app.id,
        workspaceId: app.workspaceId,
        workflowVersionId: app.workflowVersionId,
        tokenId: auth.tokenId,
        actorUserId: auth.actorUserId,
        accessType: auth.accessType,
        outcome: 'rate_limited',
        statusCode: 429,
        errorCode: 'RATE_LIMIT_EXCEEDED',
        clientIp: ip,
      });
      throw new HttpException(
        {
          code: 'RATE_LIMIT_EXCEEDED',
          message: `调用过于频繁，已超过每分钟 ${app.rateLimitPerMinute} 次限流阈值，请 ${rate.retryAfterSeconds} 秒后重试。`,
          retryAfterSeconds: rate.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const serializedInput = JSON.stringify(dto.input ?? null);
    const inputBytes = Buffer.byteLength(serializedInput, 'utf8');
    if (
      !validateExecutionInput(dto.input) ||
      inputBytes > app.maxInputBytes ||
      containsRunCredentials(dto.input)
    ) {
      const code = inputBytes > app.maxInputBytes ? 'INPUT_LIMIT_EXCEEDED' : 'INVALID_INPUT';
      const message =
        inputBytes > app.maxInputBytes
          ? `输入体积（${inputBytes} B）超过该发布应用限制（${app.maxInputBytes} B）。`
          : '运行输入格式无效或包含敏感凭据，已被服务端拦截。';
      await this.recordAudit({
        publishedAppId: app.id,
        workspaceId: app.workspaceId,
        workflowVersionId: app.workflowVersionId,
        tokenId: auth.tokenId,
        actorUserId: auth.actorUserId,
        accessType: auth.accessType,
        outcome: 'input_rejected',
        statusCode: 422,
        errorCode: code,
        clientIp: ip,
        inputBytes,
      });
      throw new UnprocessableEntityException({ code, message });
    }

    // Bind strictly to the immutable published workflowVersionId within app.workspaceId.
    const actorForRun = auth.actorUserId ?? app.updatedById;
    try {
      const created = await this.runsService.create(
        app.workspaceId,
        app.workflowId,
        actorForRun,
        {
          input: dto.input,
          workflowVersionId: app.workflowVersionId,
        },
        idempotencyKey,
      );

      await this.recordAudit({
        publishedAppId: app.id,
        workspaceId: app.workspaceId,
        workflowVersionId: app.workflowVersionId,
        runId: created.runId,
        tokenId: auth.tokenId,
        actorUserId: auth.actorUserId,
        accessType: auth.accessType,
        outcome: 'accepted',
        statusCode: 202,
        clientIp: ip,
        inputBytes,
      });

      return {
        runId: created.runId,
        traceId: formatRunTraceId(created.runId),
        status: created.status,
        workflowVersionId: created.workflowVersionId,
        versionNumber: app.workflowVersion.versionNumber,
        definitionHashPrefix: app.workflowVersion.definitionHash.slice(0, 12),
        createdAt: created.createdAt.toISOString(),
        startedAt: created.startedAt ? created.startedAt.toISOString() : null,
        finishedAt: created.finishedAt ? created.finishedAt.toISOString() : null,
        result: created.result,
        error: created.error,
      };
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 500;
      const body = error instanceof HttpException ? error.getResponse() : null;
      const code =
        body && typeof body === 'object' && 'code' in body && typeof body.code === 'string'
          ? body.code
          : 'INVOCATION_FAILED';
      await this.recordAudit({
        publishedAppId: app.id,
        workspaceId: app.workspaceId,
        workflowVersionId: app.workflowVersionId,
        tokenId: auth.tokenId,
        actorUserId: auth.actorUserId,
        accessType: auth.accessType,
        outcome: status === 403 ? 'forbidden' : 'input_rejected',
        statusCode: status,
        errorCode: code,
        clientIp: ip,
        inputBytes,
      });
      throw error;
    }
  }

  async getPublishedRunStatus(
    slug: string,
    runId: string,
    request: Request,
  ): Promise<PublicWebAppRunResponse> {
    const app = await this.loadPublishedAppBySlug(slug);
    const auth = await this.authorizeRequest(app, request);
    if (!auth.authorized) {
      const rejection = auth.rejection ?? {
        statusCode: 401,
        code: 'PUBLISHED_APP_UNAUTHORIZED',
        message: '未获授权查看该已发布应用运行状态。',
      };
      if (rejection.statusCode === 403) {
        throw new ForbiddenException({ code: rejection.code, message: rejection.message });
      }
      throw new UnauthorizedException({ code: rejection.code, message: rejection.message });
    }

    // Verify runId was genuinely created via this PublishedApp to prevent cross-run IDOR.
    const auditMatch = await this.database.client.publishedAppAuditLog.findFirst({
      where: {
        publishedAppId: app.id,
        workspaceId: app.workspaceId,
        runId,
        outcome: 'accepted',
      },
      select: { id: true },
    });
    if (!auditMatch) {
      throw new NotFoundException({
        code: 'RUN_NOT_FOUND',
        message: '未找到该发布应用对应的运行记录。',
      });
    }

    const run = await this.database.client.workflowRun.findFirst({
      where: { id: runId, workspaceId: app.workspaceId, workflowId: app.workflowId },
      select: {
        id: true,
        status: true,
        workflowVersionId: true,
        snapshotRevision: true,
        snapshotHash: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
        output: true,
        errorCode: true,
        safeErrorMessage: true,
      },
    });
    if (!run) {
      throw new NotFoundException({
        code: 'RUN_NOT_FOUND',
        message: '运行记录不存在。',
      });
    }

    return {
      runId: run.id,
      traceId: formatRunTraceId(run.id),
      status: run.status,
      workflowVersionId: run.workflowVersionId,
      versionNumber: run.snapshotRevision,
      definitionHashPrefix: run.snapshotHash.slice(0, 12),
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt ? run.startedAt.toISOString() : null,
      finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
      result: safeJsonValue(run.output),
      error: run.errorCode ? { code: run.errorCode, message: run.safeErrorMessage } : null,
    };
  }
}
