import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@agentflow/database/client';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
  migrateWorkflowDefinition,
  validateWorkflowDraftLayout,
} from '@agentflow/workflow-schema';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  CopyWorkflowDto,
  CreateWorkflowDto,
  SaveWorkflowDraftDto,
  UpdateWorkflowDto,
  WorkflowListQueryDto,
} from './workflows.dto.js';

function isUniqueConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

@Injectable()
export class WorkflowsService {
  constructor(private readonly database: PrismaService) {}

  private async assertApplication(
    workspaceId: string,
    applicationId: string,
    allowArchived = false,
  ) {
    const application = await this.database.client.application.findFirst({
      where: { id: applicationId, workspaceId },
    });
    if (!application)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: '未找到该工作空间中的 AI 应用。',
      });
    if (application.archivedAt && !allowArchived)
      throw new ConflictException({
        code: 'APPLICATION_ARCHIVED',
        message: '已归档应用不能管理工作流。',
      });
    return application;
  }

  async list(workspaceId: string, query: WorkflowListQueryDto) {
    if (query.applicationId) await this.assertApplication(workspaceId, query.applicationId, true);
    const where = {
      workspaceId,
      deletedAt: null,
      ...(query.applicationId ? { applicationId: query.applicationId } : {}),
      ...(query.status === 'active'
        ? { status: { not: 'archived' as const } }
        : query.status !== 'all'
          ? { status: query.status }
          : {}),
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' as const } } : {}),
    };
    const [items, total] = await this.database.client.$transaction([
      this.database.client.workflow.findMany({
        where,
        orderBy: { [query.sortBy]: query.order },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { application: { select: { id: true, name: true } } },
      }),
      this.database.client.workflow.count({ where }),
    ]);
    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  async create(workspaceId: string, applicationId: string, userId: string, dto: CreateWorkflowDto) {
    await this.assertApplication(workspaceId, applicationId);
    const id = randomUUID();
    try {
      return await this.database.client.$transaction(async (transaction) => {
        const lockedApplication = await transaction.application.updateMany({
          where: { id: applicationId, workspaceId, archivedAt: null },
          data: { updatedAt: new Date() },
        });
        if (!lockedApplication.count)
          throw new ConflictException({
            code: 'APPLICATION_ARCHIVED',
            message: '已归档应用不能管理工作流。',
          });
        const existing = await transaction.workflow.findFirst({
          where: { applicationId, name: dto.name.trim(), deletedAt: null },
          select: { id: true },
        });
        if (existing)
          throw new ConflictException({
            code: 'WORKFLOW_NAME_EXISTS',
            message: '工作空间中已存在同名工作流',
          });
        return transaction.workflow.create({
          data: {
            id,
            workspaceId,
            applicationId,
            createdById: userId,
            draftUpdatedById: userId,
            name: dto.name.trim(),
            description: dto.description?.trim() || null,
            draftSchemaVersion: '1.0',
            draftDefinition: createEmptyWorkflowDefinition(id) as unknown as Prisma.InputJsonValue,
            draftLayout: createEmptyWorkflowLayout() as unknown as Prisma.InputJsonValue,
          },
          include: { application: { select: { id: true, name: true } } },
        });
      });
    } catch (error) {
      if (isUniqueConflict(error))
        throw new ConflictException({
          code: 'WORKFLOW_NAME_EXISTS',
          message: '工作空间中已存在同名工作流',
        });
      throw error;
    }
  }

  async get(workspaceId: string, workflowId: string) {
    const workflow = await this.database.client.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      include: { application: { select: { id: true, name: true, archivedAt: true } } },
    });
    if (!workflow)
      throw new NotFoundException({
        code: 'WORKFLOW_NOT_FOUND',
        message: '工作流不存在或已删除。',
      });
    return workflow;
  }

  async update(workspaceId: string, workflowId: string, dto: UpdateWorkflowDto) {
    const workflow = await this.get(workspaceId, workflowId);
    if (workflow.status === 'archived')
      throw new ConflictException({ code: 'WORKFLOW_ARCHIVED', message: '已归档工作流不能修改。' });
    if (dto.name !== undefined) {
      const existing = await this.database.client.workflow.findFirst({
        where: {
          applicationId: workflow.applicationId,
          name: dto.name.trim(),
          deletedAt: null,
          id: { not: workflow.id },
        },
        select: { id: true },
      });
      if (existing)
        throw new ConflictException({
          code: 'WORKFLOW_NAME_EXISTS',
          message: '工作空间中已存在同名工作流',
        });
    }
    try {
      const updated = await this.database.client.workflow.updateMany({
        where: { id: workflow.id, workspaceId, deletedAt: null },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
        },
      });
      if (!updated.count) throw this.workflowNotFound();
      return this.get(workspaceId, workflowId);
    } catch (error) {
      if (isUniqueConflict(error))
        throw new ConflictException({
          code: 'WORKFLOW_NAME_EXISTS',
          message: '工作空间中已存在同名工作流',
        });
      throw error;
    }
  }

  async getDraft(workspaceId: string, workflowId: string) {
    const workflow = await this.get(workspaceId, workflowId);
    return {
      workflowId,
      revision: workflow.draftRevision,
      schemaVersion: workflow.draftSchemaVersion,
      definition: workflow.draftDefinition,
      layout: workflow.draftLayout,
      updatedAt: workflow.updatedAt,
      updatedBy: workflow.draftUpdatedById,
    };
  }

  async saveDraft(
    workspaceId: string,
    workflowId: string,
    userId: string,
    dto: SaveWorkflowDraftDto,
  ) {
    const migrated = migrateWorkflowDefinition(dto.definition, workflowId);
    if (!migrated.ok)
      throw new UnprocessableEntityException({
        code:
          migrated.code === 'SCHEMA_VERSION_UNSUPPORTED'
            ? 'SCHEMA_VERSION_UNSUPPORTED'
            : 'WORKFLOW_DEFINITION_INVALID',
        message: migrated.message,
      });
    const normalizedDefinition = migrated.definition;
    if (!validateWorkflowDraftLayout(dto.layout))
      throw new UnprocessableEntityException({
        code: 'WORKFLOW_LAYOUT_INVALID',
        message: '工作流布局结构无效。',
      });
    const existing = await this.get(workspaceId, workflowId);
    if (existing.status === 'archived')
      throw new ConflictException({
        code: 'WORKFLOW_ARCHIVED',
        message: '已归档工作流不能保存草稿。',
      });
    const result = await this.database.client.workflow.updateMany({
      where: {
        id: workflowId,
        workspaceId,
        deletedAt: null,
        draftRevision: dto.expectedRevision,
        status: { not: 'archived' },
      },
      data: {
        draftRevision: { increment: 1 },
        draftUpdatedById: userId,
        draftSchemaVersion: normalizedDefinition.schemaVersion,
        draftDefinition: normalizedDefinition as unknown as Prisma.InputJsonValue,
        draftLayout: dto.layout as Prisma.InputJsonValue,
      },
    });
    if (result.count !== 1) {
      const current = await this.database.client.workflow.findFirst({
        where: { id: workflowId, workspaceId, deletedAt: null },
        select: { draftRevision: true },
      });
      if (!current) throw this.workflowNotFound();
      throw new ConflictException({
        code: 'DRAFT_REVISION_CONFLICT',
        message: '草稿已被其他请求更新，请重新加载后再保存。',
        currentRevision: current.draftRevision,
      });
    }
    return this.getDraft(workspaceId, workflowId);
  }

  async copy(workspaceId: string, workflowId: string, userId: string, dto: CopyWorkflowDto) {
    const source = await this.get(workspaceId, workflowId);
    if (source.status === 'archived')
      throw new ConflictException({ code: 'WORKFLOW_ARCHIVED', message: '已归档工作流不能复制。' });
    const id = randomUUID();
    const definition = structuredClone(source.draftDefinition) as Record<string, unknown>;
    definition.workflowId = id;
    try {
      return await this.database.client.$transaction(async (transaction) => {
        const sourceLock = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Workflow"
          WHERE "id" = ${workflowId}::uuid
            AND "workspaceId" = ${workspaceId}::uuid
            AND "deletedAt" IS NULL
          FOR UPDATE
        `;
        if (!sourceLock.length) throw this.workflowNotFound();
        const lockedApplication = await transaction.application.updateMany({
          where: { id: source.applicationId, workspaceId, archivedAt: null },
          data: { updatedAt: new Date() },
        });
        if (!lockedApplication.count)
          throw new ConflictException({
            code: 'APPLICATION_ARCHIVED',
            message: '已归档应用不能管理工作流。',
          });
        const existing = await transaction.workflow.findFirst({
          where: { applicationId: source.applicationId, name: dto.name.trim(), deletedAt: null },
          select: { id: true },
        });
        if (existing)
          throw new ConflictException({
            code: 'WORKFLOW_NAME_EXISTS',
            message: '工作空间中已存在同名工作流',
          });
        return transaction.workflow.create({
          data: {
            id,
            workspaceId,
            applicationId: source.applicationId,
            createdById: userId,
            draftUpdatedById: userId,
            name: dto.name.trim(),
            description: source.description,
            draftSchemaVersion: source.draftSchemaVersion,
            draftDefinition: definition as Prisma.InputJsonValue,
            draftLayout: structuredClone(source.draftLayout) as Prisma.InputJsonValue,
          },
          include: { application: { select: { id: true, name: true } } },
        });
      });
    } catch (error) {
      if (isUniqueConflict(error))
        throw new ConflictException({
          code: 'WORKFLOW_NAME_EXISTS',
          message: '工作空间中已存在同名工作流',
        });
      throw error;
    }
  }

  async archive(workspaceId: string, workflowId: string) {
    const workflow = await this.get(workspaceId, workflowId);
    if (workflow.status === 'archived') return this.get(workspaceId, workflowId);
    const updated = await this.database.client.workflow.updateMany({
      where: { id: workflowId, workspaceId, deletedAt: null, status: { not: 'archived' } },
      data: { status: 'archived' },
    });
    if (!updated.count) return this.get(workspaceId, workflowId);
    return this.get(workspaceId, workflowId);
  }

  async restore(workspaceId: string, workflowId: string) {
    const workflow = await this.get(workspaceId, workflowId);
    if (workflow.status !== 'archived') return this.get(workspaceId, workflowId);
    await this.assertApplication(workspaceId, workflow.applicationId);
    const updated = await this.database.client.workflow.updateMany({
      where: { id: workflowId, workspaceId, deletedAt: null, status: 'archived' },
      data: { status: 'draft' },
    });
    if (!updated.count) return this.get(workspaceId, workflowId);
    return this.get(workspaceId, workflowId);
  }

  async delete(workspaceId: string, workflowId: string) {
    const deletedAt = new Date();
    const result = await this.database.client.workflow.updateMany({
      where: { id: workflowId, workspaceId, deletedAt: null },
      data: { deletedAt },
    });
    if (result.count !== 1) throw this.workflowNotFound();
    return { id: workflowId, deletedAt };
  }

  private workflowNotFound() {
    return new NotFoundException({
      code: 'WORKFLOW_NOT_FOUND',
      message: '工作流不存在或已删除。',
    });
  }
}
