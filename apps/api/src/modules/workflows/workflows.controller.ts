import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { CurrentUser, WorkspaceRoles } from '../../common/auth.decorators.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import { ApplicationsService } from '../applications/applications.service.js';
import {
  CopyWorkflowDto,
  CreateWorkflowDto,
  SaveWorkflowDraftDto,
  UpdateWorkflowDto,
  WorkflowListQueryDto,
} from './workflows.dto.js';
import { WorkflowsService } from './workflows.service.js';

@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceRolesGuard)
export class WorkflowsController {
  constructor(
    private readonly workflows: WorkflowsService,
    private readonly applications: ApplicationsService,
  ) {}

  @Get('workflows')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  list(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: WorkflowListQueryDto,
  ) {
    return this.workflows.list(workspaceId, query);
  }

  @Get('applications/:applicationId/workflows')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  listByApplication(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: WorkflowListQueryDto,
  ) {
    return this.workflows.list(workspaceId, { ...query, applicationId });
  }

  @Post('applications/:applicationId/workflows')
  @WorkspaceRoles('owner', 'editor')
  create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateWorkflowDto,
  ) {
    return this.workflows.create(workspaceId, applicationId, user.userId, dto);
  }

  @Get('workflows/:workflowId')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  get(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
  ) {
    return this.workflows.get(workspaceId, id);
  }

  @Patch('workflows/:workflowId')
  @WorkspaceRoles('owner', 'editor')
  update(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkflowDto,
  ) {
    return this.workflows.update(workspaceId, id, dto);
  }

  @Get('workflows/:workflowId/draft')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  getDraft(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
  ) {
    return this.workflows.getDraft(workspaceId, id);
  }

  @Put('workflows/:workflowId/draft')
  @WorkspaceRoles('owner', 'editor')
  saveDraft(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: SaveWorkflowDraftDto,
  ) {
    return this.workflows.saveDraft(workspaceId, id, user.userId, dto);
  }

  @Post('workflows/:workflowId/copy')
  @WorkspaceRoles('owner', 'editor')
  copy(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CopyWorkflowDto,
  ) {
    return this.workflows.copy(workspaceId, id, user.userId, dto);
  }

  @Post('workflows/:workflowId/archive')
  @WorkspaceRoles('owner', 'editor')
  archive(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
  ) {
    return this.workflows.archive(workspaceId, id);
  }
}
