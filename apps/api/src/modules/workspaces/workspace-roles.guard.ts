import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';
import { PrismaService } from '../../database/prisma.service.js';
import { WORKSPACE_ROLES_KEY } from '../../common/auth.decorators.js';
import type { AuthenticatedRequest } from '../../common/authenticated-request.js';

@Injectable()
export class WorkspaceRolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly database: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.getAllAndOverride<WorkspaceMemberRole[]>(WORKSPACE_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawWorkspaceId = request.params.workspaceId;
    const workspaceId = typeof rawWorkspaceId === 'string' ? rawWorkspaceId : undefined;
    const userId = request.auth?.userId;
    if (!roles?.length || !workspaceId || !userId) {
      throw new ForbiddenException({
        code: 'WORKSPACE_FORBIDDEN',
        message: '无权访问该工作空间。',
      });
    }
    if (!isUUID(workspaceId)) {
      throw new BadRequestException({
        code: 'WORKSPACE_ID_INVALID',
        message: '工作空间标识格式无效。',
      });
    }

    const membership = await this.database.client.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (!membership) {
      throw new ForbiddenException({
        code: 'WORKSPACE_FORBIDDEN',
        message: '无权访问该工作空间。',
      });
    }
    if (!roles.includes(membership.role)) {
      throw new ForbiddenException({
        code: 'WORKSPACE_ROLE_REQUIRED',
        message: '当前工作空间角色无权执行此操作。',
      });
    }

    request.workspaceRole = membership.role;
    return true;
  }
}
