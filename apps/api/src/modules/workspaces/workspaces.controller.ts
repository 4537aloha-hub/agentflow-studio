import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';
import { CurrentUser, WorkspaceRoles } from '../../common/auth.decorators.js';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { WorkspaceRolesGuard } from './workspace-roles.guard.js';
import {
  AddWorkspaceMemberDto,
  CreateWorkspaceDto,
  UpdateWorkspaceDto,
  UpdateWorkspaceMemberDto,
} from './workspaces.dto.js';
import { WorkspacesService } from './workspaces.service.js';

const ALL_WORKSPACE_ROLES: WorkspaceMemberRole[] = ['owner', 'editor', 'viewer'];

@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Get()
  list(@CurrentUser() user: AuthPrincipal) {
    return this.workspacesService.listForUser(user.userId);
  }

  @Post()
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateWorkspaceDto) {
    return this.workspacesService.create(user.userId, dto);
  }

  @Get(':workspaceId')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles(...ALL_WORKSPACE_ROLES)
  getById(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.workspacesService.getById(user.userId, workspaceId);
  }

  @Patch(':workspaceId')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  update(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.workspacesService.update(user.userId, workspaceId, dto);
  }

  @Get(':workspaceId/members')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles(...ALL_WORKSPACE_ROLES)
  listMembers(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.workspacesService.listMembers(user.userId, workspaceId);
  }

  @Post(':workspaceId/members')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  addMember(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AddWorkspaceMemberDto,
  ) {
    return this.workspacesService.addMember(user.userId, workspaceId, dto);
  }

  @Patch(':workspaceId/members/:memberId')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  updateMemberRole(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() dto: UpdateWorkspaceMemberDto,
  ) {
    return this.workspacesService.updateMemberRole(user.userId, workspaceId, memberId, dto);
  }

  @Delete(':workspaceId/members/:memberId')
  @HttpCode(204)
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  removeMember(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
  ): Promise<void> {
    return this.workspacesService.removeMember(user.userId, workspaceId, memberId);
  }
}
