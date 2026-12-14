import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { CurrentUser, WorkspaceRoles } from '../../common/auth.decorators.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import {
  CreateMcpServerDto,
  InvokeMcpToolDto,
  RejectMcpCallDto,
  UpdateMcpServerDto,
  UpdateMcpToolPolicyDto,
} from './mcp.dto.js';
import { McpService } from './mcp.service.js';

@Controller('workspaces/:workspaceId/mcp')
@UseGuards(WorkspaceRolesGuard)
@WorkspaceRoles('owner', 'editor', 'viewer')
export class McpController {
  constructor(@Inject(McpService) private readonly mcp: McpService) {}

  @Get('overview')
  overview(@Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.mcp.getOverview(workspaceId);
  }

  @Post('servers')
  @WorkspaceRoles('owner', 'editor')
  createServer(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateMcpServerDto,
  ) {
    return this.mcp.createServer(workspaceId, user.userId, dto);
  }

  @Patch('servers/:serverId')
  @WorkspaceRoles('owner', 'editor')
  updateServer(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: UpdateMcpServerDto,
  ) {
    return this.mcp.updateServer(workspaceId, serverId, user.userId, dto);
  }

  @Delete('servers/:serverId')
  @HttpCode(204)
  @WorkspaceRoles('owner', 'editor')
  deleteServer(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('serverId', ParseUUIDPipe) serverId: string,
  ) {
    return this.mcp.deleteServer(workspaceId, serverId);
  }

  @Post('servers/:serverId/sync')
  @HttpCode(200)
  @WorkspaceRoles('owner', 'editor')
  syncTools(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('serverId', ParseUUIDPipe) serverId: string,
  ) {
    return this.mcp.syncServerTools(workspaceId, serverId);
  }

  @Patch('tools/:toolId')
  @WorkspaceRoles('owner', 'editor')
  updateToolPolicy(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('toolId', ParseUUIDPipe) toolId: string,
    @Body() dto: UpdateMcpToolPolicyDto,
  ) {
    return this.mcp.updateToolPolicy(workspaceId, toolId, dto);
  }

  @Post('tools/:toolId/invoke')
  @HttpCode(200)
  @WorkspaceRoles('owner', 'editor')
  invokeTool(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('toolId', ParseUUIDPipe) toolId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: InvokeMcpToolDto,
  ) {
    return this.mcp.invokeTool(workspaceId, toolId, user.userId, dto);
  }

  @Post('calls/:callId/approve')
  @HttpCode(200)
  @WorkspaceRoles('owner', 'editor')
  approveCall(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('callId', ParseUUIDPipe) callId: string,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.mcp.approveCall(workspaceId, callId, user.userId);
  }

  @Post('calls/:callId/reject')
  @HttpCode(200)
  @WorkspaceRoles('owner', 'editor')
  rejectCall(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('callId', ParseUUIDPipe) callId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: RejectMcpCallDto,
  ) {
    return this.mcp.rejectCall(workspaceId, callId, user.userId, dto);
  }

  @Post('calls/:callId/retry')
  @HttpCode(200)
  @WorkspaceRoles('owner', 'editor')
  retryCall(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('callId', ParseUUIDPipe) callId: string,
  ) {
    return this.mcp.retryCall(workspaceId, callId);
  }
}
