import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  ApplicationListQueryDto,
  CreateApplicationDto,
  UpdateApplicationDto,
} from './applications.dto.js';

function isUniqueConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

const applicationSummarySelect = {
  id: true,
  workspaceId: true,
  name: true,
  slug: true,
  description: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class ApplicationsService {
  constructor(private readonly database: PrismaService) {}

  async list(workspaceId: string, query: ApplicationListQueryDto) {
    const where = {
      workspaceId,
      ...(query.status === 'active' ? { archivedAt: null } : {}),
      ...(query.status === 'archived' ? { archivedAt: { not: null } } : {}),
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' as const } } : {}),
    };
    const [items, total] = await this.database.client.$transaction([
      this.database.client.application.findMany({
        where,
        orderBy: { [query.sortBy]: query.order },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          ...applicationSummarySelect,
          _count: {
            select: {
              workflows: { where: { deletedAt: null, status: { not: 'archived' } } },
            },
          },
        },
      }),
      this.database.client.application.count({ where }),
    ]);
    return {
      items: items.map(({ _count, ...item }) => ({ ...item, workflowCount: _count.workflows })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(workspaceId: string, applicationId: string) {
    const application = await this.database.client.application.findFirst({
      where: { id: applicationId, workspaceId },
      select: applicationSummarySelect,
    });
    if (!application)
      throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: '未找到该 AI 应用。' });
    return application;
  }

  async create(workspaceId: string, userId: string, dto: CreateApplicationDto) {
    const name = dto.name.trim();
    const id = randomUUID();
    const slugBase =
      name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 68) || 'application';
    try {
      return await this.database.client.application.create({
        data: {
          id,
          workspaceId,
          createdById: userId,
          name,
          nameKey: name.toLowerCase(),
          slug: `${slugBase}-${id.slice(0, 8)}`,
          description: dto.description?.trim() || null,
        },
        select: applicationSummarySelect,
      });
    } catch (error) {
      if (isUniqueConflict(error))
        throw new ConflictException({
          code: 'APPLICATION_NAME_EXISTS',
          message: '该工作空间中已存在同名应用。',
        });
      throw error;
    }
  }

  async update(workspaceId: string, applicationId: string, dto: UpdateApplicationDto) {
    const current = await this.get(workspaceId, applicationId);
    if (current.archivedAt)
      throw new ConflictException({
        code: 'APPLICATION_ARCHIVED',
        message: '已归档应用不能修改。',
      });
    try {
      return await this.database.client.application.update({
        where: { id: current.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name, nameKey: dto.name.toLowerCase() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
        },
        select: applicationSummarySelect,
      });
    } catch (error) {
      if (isUniqueConflict(error))
        throw new ConflictException({
          code: 'APPLICATION_NAME_EXISTS',
          message: '该工作空间中已存在同名应用。',
        });
      throw error;
    }
  }

  async archive(workspaceId: string, applicationId: string) {
    const current = await this.get(workspaceId, applicationId);
    if (current.archivedAt) return current;
    return this.database.client.$transaction(async (transaction) => {
      const archivedAt = new Date();
      const result = await transaction.application.updateMany({
        where: { id: current.id, workspaceId, archivedAt: null },
        data: { archivedAt },
      });
      if (!result.count)
        return transaction.application.findUniqueOrThrow({
          where: { id: current.id },
          select: applicationSummarySelect,
        });
      const activeWorkflows = await transaction.workflow.count({
        where: { applicationId, workspaceId, deletedAt: null, status: { not: 'archived' } },
      });
      if (activeWorkflows)
        throw new ConflictException({
          code: 'APPLICATION_HAS_ACTIVE_WORKFLOWS',
          message: '请先归档该应用下的工作流，再归档应用。',
        });
      return transaction.application.findUniqueOrThrow({
        where: { id: current.id },
        select: applicationSummarySelect,
      });
    });
  }

  async summary(workspaceId: string) {
    const [applicationCount, workflowCount, recentWorkflows] =
      await this.database.client.$transaction([
        this.database.client.application.count({ where: { workspaceId, archivedAt: null } }),
        this.database.client.workflow.count({
          where: {
            workspaceId,
            deletedAt: null,
            status: { not: 'archived' },
            application: { archivedAt: null },
          },
        }),
        this.database.client.workflow.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            status: { not: 'archived' },
            application: { archivedAt: null },
          },
          orderBy: { updatedAt: 'desc' },
          take: 3,
          select: {
            id: true,
            name: true,
            status: true,
            updatedAt: true,
            application: { select: { id: true, name: true } },
          },
        }),
      ]);
    return { applicationCount, workflowCount, recentWorkflows };
  }
}
