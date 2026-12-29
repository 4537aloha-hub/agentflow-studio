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
import { CurrentUser, Public, WorkspaceRoles } from '../../common/auth.decorators.js';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { WorkspaceRolesGuard } from './workspace-roles.guard.js';
import {
  AddWorkspaceMemberDto,
  CreateWorkspaceDto,
  CreateWorkspaceInviteDto,
  TransferOwnershipDto,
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

  @Public()
  @Get('invites/:token')
  previewInvite(@Param('token') token: string) {
    return this.workspacesService.previewInvite(token);
  }

  @Post('invites/:token/accept')
  acceptInvite(@CurrentUser() user: AuthPrincipal, @Param('token') token: string) {
    return this.workspacesService.acceptInvite(user.userId, token);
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

  @Delete(':workspaceId')
  @HttpCode(204)
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  softDelete(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ): Promise<void> {
    return this.workspacesService.softDelete(user.userId, workspaceId);
  }

  @Post(':workspaceId/leave')
  @HttpCode(204)
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles(...ALL_WORKSPACE_ROLES)
  leave(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ): Promise<void> {
    return this.workspacesService.leave(user.userId, workspaceId);
  }

  @Post(':workspaceId/transfer-ownership')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  transferOwnership(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.workspacesService.transferOwnership(user.userId, workspaceId, dto);
  }

  @Get(':workspaceId/invites')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  listInvites(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.workspacesService.listInvites(user.userId, workspaceId);
  }

  @Post(':workspaceId/invites')
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  createInvite(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CreateWorkspaceInviteDto,
  ) {
    return this.workspacesService.createInvite(user.userId, workspaceId, dto);
  }

  @Delete(':workspaceId/invites/:inviteId')
  @HttpCode(204)
  @UseGuards(WorkspaceRolesGuard)
  @WorkspaceRoles('owner')
  revokeInvite(
    @CurrentUser() user: AuthPrincipal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
  ): Promise<void> {
    return this.workspacesService.revokeInvite(user.userId, workspaceId, inviteId);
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
