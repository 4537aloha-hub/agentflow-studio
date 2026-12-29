import {
  Body,
  Controller,
  Delete,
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
  PublishWorkflowDto,
  RollbackWorkflowVersionDto,
  SaveWorkflowDraftDto,
  UpdateWorkflowDto,
  WorkflowListQueryDto,
  WorkflowVersionDiffQueryDto,
  WorkflowVersionListQueryDto,
} from './workflows.dto.js';
import { WorkflowsService } from './workflows.service.js';
import { WorkflowVersionsService } from './workflow-versions.service.js';

@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceRolesGuard)
export class WorkflowsController {
  constructor(
    private readonly workflows: WorkflowsService,
    private readonly versions: WorkflowVersionsService,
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

  @Post('workflows/:workflowId/restore')
  @WorkspaceRoles('owner', 'editor')
  restore(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
  ) {
    return this.workflows.restore(workspaceId, id);
  }

  @Delete('workflows/:workflowId')
  @WorkspaceRoles('owner', 'editor')
  delete(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) id: string,
  ) {
    return this.workflows.delete(workspaceId, id);
  }

  @Post('workflows/:workflowId/publish')
  @WorkspaceRoles('owner', 'editor')
  publish(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: PublishWorkflowDto,
  ) {
    return this.versions.publish(workspaceId, workflowId, user.userId, dto);
  }

  @Get('workflows/:workflowId/versions')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  listVersions(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Query() query: WorkflowVersionListQueryDto,
  ) {
    return this.versions.list(workspaceId, workflowId, query);
  }

  @Get('workflows/:workflowId/versions/diff')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  diffVersions(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Query() query: WorkflowVersionDiffQueryDto,
  ) {
    return this.versions.diff(workspaceId, workflowId, query);
  }

  @Get('workflows/:workflowId/versions/:versionId')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  getVersion(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    return this.versions.get(workspaceId, workflowId, versionId);
  }

  @Post('workflows/:workflowId/versions/:versionId/rollback')
  @WorkspaceRoles('owner', 'editor')
  rollbackVersion(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: RollbackWorkflowVersionDto,
  ) {
    return this.versions.rollback(workspaceId, workflowId, versionId, user.userId, dto);
  }
}
