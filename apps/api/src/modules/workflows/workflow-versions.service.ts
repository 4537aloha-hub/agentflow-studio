import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@agentflow/database/client';
import { KNOWLEDGE_RETRIEVAL_NODE_TYPE } from '@agentflow/node-contracts';
import { RUN_MAX_TIMEOUT_MS } from '@agentflow/run-queue';
import { containsRunCredentials } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';
import {
  compileWorkflow,
  diffWorkflowDefinitions,
  validateExecutionInput,
} from '@agentflow/workflow-core';
import {
  createEmptyWorkflowLayout,
  migrateWorkflowDefinition,
  validateWorkflowDraftLayout,
} from '@agentflow/workflow-schema';
import type { WorkflowDefinition, WorkflowDraftLayout } from '@agentflow/workflow-schema';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  PublishWorkflowDto,
  RollbackWorkflowVersionDto,
  WorkflowVersionDiffQueryDto,
  WorkflowVersionListQueryDto,
} from './workflows.dto.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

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

function hashDefinition(definition: WorkflowDefinition): string {
  return createHash('sha256')
    .update(canonical(definition as unknown as JsonValue))
    .digest('hex');
}

function countGraphEntities(definition: unknown): { nodeCount: number; edgeCount: number } {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    return { nodeCount: 0, edgeCount: 0 };
  }
  const record = definition as Record<string, unknown>;
  return {
    nodeCount: Array.isArray(record.nodes) ? record.nodes.length : 0,
    edgeCount: Array.isArray(record.edges) ? record.edges.length : 0,
  };
}

function reconcileLayout(
  existingLayout: unknown,
  definition: WorkflowDefinition,
): WorkflowDraftLayout {
  const base = validateWorkflowDraftLayout(existingLayout)
    ? structuredClone(existingLayout)
    : createEmptyWorkflowLayout();
  const nextPositions: Record<string, { x: number; y: number }> = {};
  definition.nodes.forEach((node, index) => {
    const prev = base.positions[node.id];
    nextPositions[node.id] = prev ? { x: prev.x, y: prev.y } : { x: 80 + index * 280, y: 180 };
  });
  return {
    layoutVersion: 1,
    positions: nextPositions,
    viewport: base.viewport,
  };
}

@Injectable()
export class WorkflowVersionsService {
  constructor(private readonly database: PrismaService) {}

  private async validatePublishableDefinition(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    workflowId: string,
    rawDefinition: unknown,
  ): Promise<{ definition: WorkflowDefinition; migrationNotices: string[] }> {
    const migrated = migrateWorkflowDefinition(rawDefinition, workflowId);
    if (!migrated.ok) {
      throw new UnprocessableEntityException({
        code: migrated.code,
        message: migrated.message,
      });
    }
    const definition = migrated.definition;
    if (
      !validateExecutionInput(definition) ||
      definition.nodes.length > 100 ||
      definition.edges.length > 200 ||
      definition.nodes.some((node) => node.id.length > 160 || node.type.length > 160) ||
      definition.settings.timeoutMs > RUN_MAX_TIMEOUT_MS ||
      Buffer.byteLength(JSON.stringify(definition)) > 256_000 ||
      containsRunCredentials(definition as unknown as JsonValue)
    ) {
      throw new UnprocessableEntityException({
        code: 'PUBLISH_VALIDATION_FAILED',
        message: '工作流发布校验未通过：超出节点/边数量、体积、超时上限或包含敏感凭据。',
      });
    }
    const compiled = compileWorkflow(definition, {
      enableLlm: true,
      enableHttp: true,
      enableAgent: true,
      enableKnowledge: true,
    });
    if (!compiled.ok) {
      const issue = compiled.issues[0];
      throw new UnprocessableEntityException({
        code: issue?.code ?? 'PUBLISH_VALIDATION_FAILED',
        message: issue?.message ?? '工作流未通过发布前的静态图与节点校验。',
      });
    }
    const datasetIds = [
      ...new Set(
        definition.nodes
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
          message: '工作流引用了其他工作空间的知识库，禁止发布。',
        });
      }
      if (datasets.length !== datasetIds.length) {
        throw new UnprocessableEntityException({
          code: 'KNOWLEDGE_DATASET_INVALID',
          message: '工作流引用的知识库不存在，无法发布。',
        });
      }
    }
    return { definition, migrationNotices: migrated.notices };
  }

  private async assertWorkflow(workspaceId: string, workflowId: string) {
    const workflow = await this.database.client.workflow.findFirst({
      where: { id: workflowId, workspaceId, deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        draftRevision: true,
        draftSchemaVersion: true,
        draftDefinition: true,
        draftLayout: true,
        updatedAt: true,
      },
    });
    if (!workflow) {
      throw new NotFoundException({
        code: 'WORKFLOW_NOT_FOUND',
        message: '工作流不存在或已删除。',
      });
    }
    return workflow;
  }

  private versionSummary(
    row: {
      id: string;
      workflowId: string;
      versionNumber: number;
      schemaVersion: string;
      definition: Prisma.JsonValue;
      definitionHash: string;
      publishedAt: Date;
      createdBy: { id: string; displayName: string | null; email: string };
      _count?: { runs: number };
    },
    includeDefinition = false,
  ) {
    const counts = countGraphEntities(row.definition);
    return {
      id: row.id,
      workflowId: row.workflowId,
      versionNumber: row.versionNumber,
      schemaVersion: row.schemaVersion,
      definitionHash: row.definitionHash,
      publishedAt: row.publishedAt,
      createdBy: {
        id: row.createdBy.id,
        displayName: row.createdBy.displayName,
        email: row.createdBy.email,
      },
      nodeCount: counts.nodeCount,
      edgeCount: counts.edgeCount,
      runCount: row._count?.runs ?? 0,
      ...(includeDefinition ? { definition: row.definition } : {}),
    };
  }

  async publish(workspaceId: string, workflowId: string, userId: string, dto: PublishWorkflowDto) {
    return this.database.client.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Workflow"
        WHERE "id" = ${workflowId}::uuid AND "workspaceId" = ${workspaceId}::uuid AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      if (!locked.length) {
        throw new NotFoundException({
          code: 'WORKFLOW_NOT_FOUND',
          message: '工作流不存在或已删除。',
        });
      }
      const workflow = await tx.workflow.findFirst({
        where: { id: workflowId, workspaceId, deletedAt: null },
        include: { application: { select: { archivedAt: true } } },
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
          message: '已归档的工作流不能发布新版本。',
        });
      }
      if (workflow.draftRevision !== dto.expectedRevision) {
        throw new ConflictException({
          code: 'DRAFT_REVISION_CONFLICT',
          message: '草稿修订已变更，请先同步最新草稿后再发布。',
          currentRevision: workflow.draftRevision,
        });
      }
      const { definition, migrationNotices } = await this.validatePublishableDefinition(
        tx,
        workspaceId,
        workflowId,
        workflow.draftDefinition,
      );
      const latest = await tx.workflowVersion.findFirst({
        where: { workflowId },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });
      const versionNumber = (latest?.versionNumber ?? 0) + 1;
      const definitionHash = hashDefinition(definition);
      const created = await tx.workflowVersion.create({
        data: {
          workflowId,
          versionNumber,
          schemaVersion: definition.schemaVersion,
          definition: definition as unknown as Prisma.InputJsonValue,
          definitionHash,
          createdById: userId,
        },
        include: {
          createdBy: { select: { id: true, displayName: true, email: true } },
          _count: { select: { runs: true } },
        },
      });
      await tx.workflow.updateMany({
        where: { id: workflowId, workspaceId, deletedAt: null },
        data: { status: 'published' },
      });
      return {
        ...this.versionSummary(created, true),
        migrationNotices,
      };
    });
  }

  async list(workspaceId: string, workflowId: string, query: WorkflowVersionListQueryDto) {
    await this.assertWorkflow(workspaceId, workflowId);
    const where = { workflowId, workflow: { workspaceId, deletedAt: null } };
    const [items, total] = await this.database.client.$transaction([
      this.database.client.workflowVersion.findMany({
        where,
        orderBy: { versionNumber: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          createdBy: { select: { id: true, displayName: true, email: true } },
          _count: { select: { runs: true } },
        },
      }),
      this.database.client.workflowVersion.count({ where }),
    ]);
    return {
      items: items.map((item) => this.versionSummary(item, false)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(workspaceId: string, workflowId: string, versionId: string) {
    await this.assertWorkflow(workspaceId, workflowId);
    const version = await this.database.client.workflowVersion.findFirst({
      where: { id: versionId, workflowId, workflow: { workspaceId, deletedAt: null } },
      include: {
        createdBy: { select: { id: true, displayName: true, email: true } },
        _count: { select: { runs: true } },
      },
    });
    if (!version) {
      throw new NotFoundException({ code: 'VERSION_NOT_FOUND', message: '未找到该发布版本。' });
    }
    const compatibility = migrateWorkflowDefinition(version.definition, workflowId);
    return {
      ...this.versionSummary(version, true),
      schemaCompatibility: compatibility.ok
        ? {
            compatible: true,
            migratedFrom: compatibility.migratedFrom,
            notices: compatibility.notices,
          }
        : {
            compatible: false,
            code: compatibility.code,
            message: compatibility.message,
          },
    };
  }

  async diff(workspaceId: string, workflowId: string, query: WorkflowVersionDiffQueryDto) {
    const workflow = await this.assertWorkflow(workspaceId, workflowId);
    const fromVersion = await this.database.client.workflowVersion.findFirst({
      where: { id: query.from, workflowId, workflow: { workspaceId, deletedAt: null } },
      select: {
        id: true,
        versionNumber: true,
        schemaVersion: true,
        definition: true,
        definitionHash: true,
        publishedAt: true,
      },
    });
    if (!fromVersion) {
      throw new NotFoundException({ code: 'VERSION_NOT_FOUND', message: '未找到基准发布版本。' });
    }

    let toMeta: {
      kind: 'version' | 'draft';
      id: string;
      label: string;
      schemaVersion: string;
      revisionOrVersion: number;
    };
    let rawToDefinition: unknown;
    if (query.to === 'draft') {
      toMeta = {
        kind: 'draft',
        id: 'draft',
        label: `当前草稿（修订 ${workflow.draftRevision}）`,
        schemaVersion: workflow.draftSchemaVersion,
        revisionOrVersion: workflow.draftRevision,
      };
      rawToDefinition = workflow.draftDefinition;
    } else {
      if (!uuidPattern.test(query.to)) {
        throw new BadRequestException({
          code: 'INVALID_DIFF_TARGET',
          message: 'to 参数必须为目标版本 UUID 或 "draft"。',
        });
      }
      const toVersion = await this.database.client.workflowVersion.findFirst({
        where: { id: query.to, workflowId, workflow: { workspaceId, deletedAt: null } },
        select: {
          id: true,
          versionNumber: true,
          schemaVersion: true,
          definition: true,
        },
      });
      if (!toVersion) {
        throw new NotFoundException({ code: 'VERSION_NOT_FOUND', message: '未找到目标发布版本。' });
      }
      toMeta = {
        kind: 'version',
        id: toVersion.id,
        label: `v${toVersion.versionNumber}`,
        schemaVersion: toVersion.schemaVersion,
        revisionOrVersion: toVersion.versionNumber,
      };
      rawToDefinition = toVersion.definition;
    }

    const fromChecked = migrateWorkflowDefinition(fromVersion.definition, workflowId);
    if (!fromChecked.ok) {
      throw new UnprocessableEntityException({
        code: fromChecked.code,
        message: `基准版本 v${fromVersion.versionNumber}：${fromChecked.message}`,
      });
    }
    const toChecked = migrateWorkflowDefinition(rawToDefinition, workflowId);
    if (!toChecked.ok) {
      throw new UnprocessableEntityException({
        code: toChecked.code,
        message: `目标 ${toMeta.label}：${toChecked.message}`,
      });
    }

    return {
      from: {
        kind: 'version' as const,
        id: fromVersion.id,
        label: `v${fromVersion.versionNumber}`,
        schemaVersion: fromVersion.schemaVersion,
        revisionOrVersion: fromVersion.versionNumber,
      },
      to: toMeta,
      diff: diffWorkflowDefinitions(fromChecked.definition, toChecked.definition),
      migrationNotices: [...fromChecked.notices, ...toChecked.notices],
    };
  }

  async rollback(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    userId: string,
    dto: RollbackWorkflowVersionDto,
  ) {
    return this.database.client.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Workflow"
        WHERE "id" = ${workflowId}::uuid AND "workspaceId" = ${workspaceId}::uuid AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      if (!locked.length) {
        throw new NotFoundException({
          code: 'WORKFLOW_NOT_FOUND',
          message: '工作流不存在或已删除。',
        });
      }
      const workflow = await tx.workflow.findFirst({
        where: { id: workflowId, workspaceId, deletedAt: null },
        include: { application: { select: { archivedAt: true } } },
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
          message: '已归档的工作流不能执行回滚。',
        });
      }
      if (workflow.draftRevision !== dto.expectedRevision) {
        throw new ConflictException({
          code: 'DRAFT_REVISION_CONFLICT',
          message: '草稿修订已变更，请先刷新最新草稿后再执行回滚。',
          currentRevision: workflow.draftRevision,
        });
      }
      const target = await tx.workflowVersion.findFirst({
        where: { id: versionId, workflowId, workflow: { workspaceId, deletedAt: null } },
      });
      if (!target) {
        throw new NotFoundException({ code: 'VERSION_NOT_FOUND', message: '未找到目标发布版本。' });
      }

      const migrated = migrateWorkflowDefinition(target.definition, workflowId);
      if (!migrated.ok) {
        throw new UnprocessableEntityException({
          code: migrated.code,
          message: `目标版本 v${target.versionNumber} 无法回滚：${migrated.message}`,
        });
      }
      const restoredDefinition = migrated.definition;
      const restoredLayout = reconcileLayout(workflow.draftLayout, restoredDefinition);

      let publishedVersion: ReturnType<WorkflowVersionsService['versionSummary']> | null = null;
      if (dto.mode === 'publish') {
        const validated = await this.validatePublishableDefinition(
          tx,
          workspaceId,
          workflowId,
          restoredDefinition,
        );
        const latest = await tx.workflowVersion.findFirst({
          where: { workflowId },
          orderBy: { versionNumber: 'desc' },
          select: { versionNumber: true },
        });
        const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;
        const created = await tx.workflowVersion.create({
          data: {
            workflowId,
            versionNumber: nextVersionNumber,
            schemaVersion: validated.definition.schemaVersion,
            definition: validated.definition as unknown as Prisma.InputJsonValue,
            definitionHash: hashDefinition(validated.definition),
            createdById: userId,
          },
          include: {
            createdBy: { select: { id: true, displayName: true, email: true } },
            _count: { select: { runs: true } },
          },
        });
        publishedVersion = this.versionSummary(created, true);
      }

      const updatedWorkflow = await tx.workflow.update({
        where: { id: workflowId, deletedAt: null },
        data: {
          draftRevision: { increment: 1 },
          draftUpdatedById: userId,
          draftSchemaVersion: restoredDefinition.schemaVersion,
          draftDefinition: restoredDefinition as unknown as Prisma.InputJsonValue,
          draftLayout: restoredLayout as unknown as Prisma.InputJsonValue,
          ...(dto.mode === 'publish' ? { status: 'published' } : {}),
        },
        select: {
          id: true,
          draftRevision: true,
          draftSchemaVersion: true,
          draftDefinition: true,
          draftLayout: true,
          updatedAt: true,
          draftUpdatedById: true,
        },
      });

      return {
        mode: dto.mode,
        targetVersionId: target.id,
        targetVersionNumber: target.versionNumber,
        draft: {
          workflowId: updatedWorkflow.id,
          revision: updatedWorkflow.draftRevision,
          schemaVersion: updatedWorkflow.draftSchemaVersion,
          definition: updatedWorkflow.draftDefinition,
          layout: updatedWorkflow.draftLayout,
          updatedAt: updatedWorkflow.updatedAt,
          updatedBy: updatedWorkflow.draftUpdatedById,
        },
        publishedVersion,
        migrationNotices: migrated.notices,
      };
    });
  }
}
