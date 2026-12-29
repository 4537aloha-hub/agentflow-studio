import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '@agentflow/database/client';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  AddWorkspaceMemberDto,
  CreateWorkspaceDto,
  CreateWorkspaceInviteDto,
  TransferOwnershipDto,
  UpdateWorkspaceDto,
  UpdateWorkspaceMemberDto,
} from './workspaces.dto.js';

const WORKSPACE_SELECT = {
  id: true,
  name: true,
  description: true,
  slug: true,
  createdAt: true,
} as const;

const MEMBER_USER_SELECT = {
  email: true,
  displayName: true,
  bio: true,
  avatarUrl: true,
  avatarColor: true,
} as const;

function hashInviteToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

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
      where: { userId, workspace: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
      select: {
        role: true,
        workspace: { select: WORKSPACE_SELECT },
      },
    });
    return memberships.map(({ role, workspace }) => ({ ...workspace, role }));
  }

  async create(userId: string, dto: CreateWorkspaceDto) {
    return this.database.client.$transaction(async (transaction) => {
      const workspace = await transaction.workspace.create({
        data: { name: dto.name, slug: buildSlug(dto.name) },
        select: WORKSPACE_SELECT,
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
        workspace: { select: { ...WORKSPACE_SELECT, deletedAt: true } },
      },
    });
    if (!membership || membership.workspace.deletedAt)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: '找不到工作空间。' });
    const { deletedAt: _deletedAt, ...workspace } = membership.workspace;
    void _deletedAt;
    return { ...workspace, role: membership.role };
  }

  async update(userId: string, workspaceId: string, dto: UpdateWorkspaceDto) {
    return this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, userId, workspaceId);
      const data: Prisma.WorkspaceUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.description !== undefined) data.description = dto.description || null;
      return transaction.workspace.update({
        where: { id: workspaceId },
        data,
        select: WORKSPACE_SELECT,
      });
    });
  }

  async softDelete(userId: string, workspaceId: string): Promise<void> {
    await this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, userId, workspaceId);
      await transaction.workspace.update({
        where: { id: workspaceId },
        data: { deletedAt: new Date() },
      });
    });
  }

  async leave(userId: string, workspaceId: string): Promise<void> {
    await this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      const membership = await transaction.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: { id: true, role: true },
      });
      if (!membership) {
        throw new NotFoundException({
          code: 'MEMBER_NOT_FOUND',
          message: '你不是该工作空间成员。',
        });
      }
      if (membership.role === 'owner') {
        await this.ensureAnotherOwner(transaction, workspaceId, membership.id);
      }
      await transaction.workspaceMember.delete({ where: { id: membership.id } });
    });
  }

  async transferOwnership(actorId: string, workspaceId: string, dto: TransferOwnershipDto) {
    return this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, actorId, workspaceId);
      const currentOwner = await transaction.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: actorId } },
        select: { id: true },
      });
      const target = await transaction.workspaceMember.findFirst({
        where: { id: dto.targetMemberId, workspaceId },
        select: { id: true, role: true },
      });
      if (!target) {
        throw new NotFoundException({
          code: 'MEMBER_NOT_FOUND',
          message: '找不到目标工作空间成员。',
        });
      }
      if (currentOwner && target.id === currentOwner.id) {
        throw new BadRequestException({
          code: 'TRANSFER_TO_SELF',
          message: '不能将所有权转让给自己。',
        });
      }
      await transaction.workspaceMember.update({
        where: { id: target.id },
        data: { role: 'owner' },
      });
      if (currentOwner) {
        await transaction.workspaceMember.update({
          where: { id: currentOwner.id },
          data: { role: 'editor' },
        });
      }
      return this.listMembersWithClient(transaction, workspaceId);
    });
  }

  async listMembers(userId: string, workspaceId: string) {
    await this.requireMembership(userId, workspaceId);
    return this.listMembersWithClient(this.database.client, workspaceId);
  }

  private async listMembersWithClient(
    client: Prisma.TransactionClient | typeof this.database.client,
    workspaceId: string,
  ) {
    const members = await client.workspaceMember.findMany({
      where: { workspaceId },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        userId: true,
        role: true,
        createdAt: true,
        user: { select: MEMBER_USER_SELECT },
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
        select: { id: true, ...MEMBER_USER_SELECT },
      });
      if (!user)
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: '找不到该邮箱对应的已注册用户。',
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
        data: { workspaceId, userId: user.id, role: dto.role ?? 'viewer' },
        select: { id: true, userId: true, role: true, createdAt: true },
      });
      return {
        ...member,
        email: user.email,
        displayName: user.displayName,
        bio: user.bio,
        avatarUrl: user.avatarUrl,
        avatarColor: user.avatarColor,
      };
    });
  }

  async listInvites(actorId: string, workspaceId: string) {
    await this.requireMembership(actorId, workspaceId);
    const now = new Date();
    const invites = await this.database.client.workspaceInvite.findMany({
      where: {
        workspaceId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        workspaceId: true,
        tokenPreview: true,
        role: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    return invites;
  }

  async createInvite(actorId: string, workspaceId: string, dto: CreateWorkspaceInviteDto) {
    return this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, actorId, workspaceId);
      const token = randomBytes(24).toString('base64url');
      const tokenHash = hashInviteToken(token);
      const tokenPreview = token.slice(-6);
      const expiresInDays = dto.expiresInDays ?? 7;
      const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1_000);
      const created = await transaction.workspaceInvite.create({
        data: {
          workspaceId,
          tokenHash,
          tokenPreview,
          role: dto.role,
          createdById: actorId,
          expiresAt,
        },
        select: {
          id: true,
          workspaceId: true,
          tokenPreview: true,
          role: true,
          expiresAt: true,
          createdAt: true,
        },
      });
      return { ...created, token };
    });
  }

  async revokeInvite(actorId: string, workspaceId: string, inviteId: string): Promise<void> {
    await this.database.client.$transaction(async (transaction) => {
      await this.lockWorkspace(transaction, workspaceId);
      await this.requireOwner(transaction, actorId, workspaceId);
      const invite = await transaction.workspaceInvite.findFirst({
        where: { id: inviteId, workspaceId, revokedAt: null, acceptedAt: null },
        select: { id: true },
      });
      if (!invite) {
        throw new NotFoundException({
          code: 'INVITE_NOT_FOUND',
          message: '找不到待接受的邀请记录。',
        });
      }
      await transaction.workspaceInvite.update({
        where: { id: inviteId },
        data: { revokedAt: new Date() },
      });
    });
  }

  async previewInvite(token: string) {
    if (!token || token.length < 16 || token.length > 128) {
      throw new NotFoundException({ code: 'INVITE_INVALID', message: '邀请链接无效。' });
    }
    const invite = await this.database.client.workspaceInvite.findUnique({
      where: { tokenHash: hashInviteToken(token) },
      select: {
        role: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
        workspace: { select: { name: true, deletedAt: true } },
      },
    });
    if (!invite || invite.workspace.deletedAt) {
      throw new NotFoundException({
        code: 'INVITE_NOT_FOUND',
        message: '邀请链接不存在或已失效。',
      });
    }
    const now = new Date();
    const status = invite.revokedAt
      ? 'revoked'
      : invite.acceptedAt
        ? 'accepted'
        : invite.expiresAt <= now
          ? 'expired'
          : 'active';
    return {
      workspaceName: invite.workspace.name,
      role: invite.role,
      expiresAt: invite.expiresAt,
      status,
    };
  }

  async acceptInvite(userId: string, token: string) {
    if (!token || token.length < 16 || token.length > 128) {
      throw new BadRequestException({ code: 'INVITE_INVALID', message: '邀请链接无效。' });
    }
    return this.database.client.$transaction(async (transaction) => {
      const invite = await transaction.workspaceInvite.findUnique({
        where: { tokenHash: hashInviteToken(token) },
        select: {
          id: true,
          workspaceId: true,
          role: true,
          expiresAt: true,
          acceptedAt: true,
          revokedAt: true,
          workspace: { select: { ...WORKSPACE_SELECT, deletedAt: true } },
        },
      });
      if (!invite || invite.workspace.deletedAt) {
        throw new NotFoundException({
          code: 'INVITE_NOT_FOUND',
          message: '邀请链接不存在或已失效。',
        });
      }
      if (invite.revokedAt) {
        throw new ConflictException({ code: 'INVITE_REVOKED', message: '该邀请链接已被撤销。' });
      }
      if (invite.acceptedAt) {
        throw new ConflictException({
          code: 'INVITE_ALREADY_USED',
          message: '该邀请链接已被使用。',
        });
      }
      if (invite.expiresAt <= new Date()) {
        throw new ConflictException({ code: 'INVITE_EXPIRED', message: '该邀请链接已过期。' });
      }
      const existing = await transaction.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId } },
        select: { role: true },
      });
      const role = existing
        ? existing.role
        : (
            await transaction.workspaceMember.create({
              data: { workspaceId: invite.workspaceId, userId, role: invite.role },
              select: { role: true },
            })
          ).role;
      await transaction.workspaceInvite.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      });
      const { deletedAt: _deletedAt, ...workspace } = invite.workspace;
      void _deletedAt;
      return { ...workspace, role };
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
          user: { select: MEMBER_USER_SELECT },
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
    const rows = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Workspace"
      WHERE "id" = ${workspaceId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (rows.length === 0) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: '找不到工作空间。' });
    }
  }
}
