import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@agentflow/database/client';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  AddWorkspaceMemberDto,
  CreateWorkspaceDto,
  UpdateWorkspaceDto,
  UpdateWorkspaceMemberDto,
} from './workspaces.dto.js';

function buildSlug(name: string): string {
  const base =
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'workspace';
  return `${base}-${randomUUID().slice(0, 8)}`;
}

@Injectable()
export class WorkspacesService {
  constructor(private readonly database: PrismaService) {}

  async listForUser(userId: string) {
    const memberships = await this.database.client.workspaceMember.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: {
        role: true,
        workspace: { select: { id: true, name: true, slug: true, createdAt: true } },
      },
    });
    return memberships.map(({ role, workspace }) => ({ ...workspace, role }));
  }

  async create(userId: string, dto: CreateWorkspaceDto) {
    return this.database.client.$transaction(async (transaction) => {
      const workspace = await transaction.workspace.create({
        data: { name: dto.name, slug: buildSlug(dto.name) },
        select: { id: true, name: true, slug: true, createdAt: true },
      });
      const membership = await transaction.workspaceMember.create({
        data: { workspaceId: workspace.id, userId, role: 'owner' },
        select: { role: true },
      });
      return { ...workspace, role: membership.role };
    });
  }

  async getById(userId: string, workspaceId: string) {
    const membership = await this.database.client.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: {
        role: true,
        workspace: { select: { id: true, name: true, slug: true, createdAt: true } },
      },
    });
    if (!membership)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: '找不到工作空间。' });
    return { ...membership.workspace, role: membership.role };
  }

  async update(userId: string, workspaceId: string, dto: UpdateWorkspaceDto) {
    return this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, userId, workspaceId);
      return transaction.workspace.update({
        where: { id: workspaceId },
        data: { name: dto.name },
        select: { id: true, name: true, slug: true, createdAt: true },
      });
    });
  }

  async listMembers(userId: string, workspaceId: string) {
    await this.requireMembership(userId, workspaceId);
    const members = await this.database.client.workspaceMember.findMany({
      where: { workspaceId },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        userId: true,
        role: true,
        createdAt: true,
        user: { select: { email: true, displayName: true } },
      },
    });
    return members.map(({ user, ...membership }) => ({ ...membership, ...user }));
  }

  async addMember(userId: string, workspaceId: string, dto: AddWorkspaceMemberDto) {
    return this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, userId, workspaceId);
      const user = await transaction.user.findFirst({
        where: { email: { equals: dto.email.trim().toLowerCase(), mode: 'insensitive' } },
        select: { id: true, email: true, displayName: true },
      });
      if (!user)
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: '找不到该邮箱对应的用户。',
        });

      const existing = await transaction.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: user.id } },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          code: 'MEMBER_ALREADY_EXISTS',
          message: '该用户已是工作空间成员。',
        });
      }

      const member = await transaction.workspaceMember.create({
        data: { workspaceId, userId: user.id, role: 'viewer' },
        select: { id: true, userId: true, role: true, createdAt: true },
      });
      return { ...member, email: user.email, displayName: user.displayName };
    });
  }

  async updateMemberRole(
    actorId: string,
    workspaceId: string,
    memberId: string,
    dto: UpdateWorkspaceMemberDto,
  ) {
    return this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, actorId, workspaceId);
      const member = await transaction.workspaceMember.findFirst({
        where: { id: memberId, workspaceId },
        select: { id: true, role: true },
      });
      if (!member)
        throw new NotFoundException({
          code: 'MEMBER_NOT_FOUND',
          message: '找不到该工作空间成员。',
        });
      if (member.role === 'owner' && dto.role !== 'owner') {
        await this.ensureAnotherOwner(transaction, workspaceId, memberId);
      }

      const updated = await transaction.workspaceMember.update({
        where: { id: memberId },
        data: { role: dto.role },
        select: {
          id: true,
          userId: true,
          role: true,
          createdAt: true,
          user: { select: { email: true, displayName: true } },
        },
      });
      const { user, ...membership } = updated;
      return { ...membership, ...user };
    });
  }

  async removeMember(actorId: string, workspaceId: string, memberId: string): Promise<void> {
    await this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, actorId, workspaceId);
      const member = await transaction.workspaceMember.findFirst({
        where: { id: memberId, workspaceId },
        select: { id: true, role: true },
      });
      if (!member)
        throw new NotFoundException({
          code: 'MEMBER_NOT_FOUND',
          message: '找不到该工作空间成员。',
        });
      if (member.role === 'owner')
        await this.ensureAnotherOwner(transaction, workspaceId, memberId);
      await transaction.workspaceMember.delete({ where: { id: memberId } });
    });
  }

  private async requireMembership(userId: string, workspaceId: string): Promise<void> {
    const membership = await this.database.client.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { id: true },
    });
    if (!membership)
      throw new ForbiddenException({
        code: 'WORKSPACE_FORBIDDEN',
        message: '无权访问该工作空间。',
      });
  }

  private async requireOwner(
    transaction: Prisma.TransactionClient,
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    const membership = await transaction.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (membership?.role !== 'owner') {
      throw new ForbiddenException({
        code: 'WORKSPACE_OWNER_REQUIRED',
        message: '仅工作空间所有者可以管理设置和成员。',
      });
    }
  }

  private async ensureAnotherOwner(
    transaction: Prisma.TransactionClient,
    workspaceId: string,
    excludingMemberId: string,
  ): Promise<void> {
    const ownerCount = await transaction.workspaceMember.count({
      where: { workspaceId, role: 'owner', id: { not: excludingMemberId } },
    });
    if (ownerCount < 1) {
      throw new ConflictException({
        code: 'LAST_OWNER_REQUIRED',
        message: '工作空间必须至少保留一名所有者。',
      });
    }
  }

  private async lockWorkspace(
    transaction: Prisma.TransactionClient,
    workspaceId: string,
  ): Promise<void> {
    await transaction.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId}::uuid FOR UPDATE`;
  }
}
