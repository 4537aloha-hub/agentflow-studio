import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { CurrentUser, WorkspaceRoles } from '../../common/auth.decorators.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import {
  ApplicationListQueryDto,
  CreateApplicationDto,
  UpdateApplicationDto,
} from './applications.dto.js';
import { ApplicationsService } from './applications.service.js';

@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceRolesGuard)
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  @Get('summary')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  summary(@Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.applications.summary(workspaceId);
  }

  @Get('applications')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  list(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: ApplicationListQueryDto,
  ) {
    return this.applications.list(workspaceId, query);
  }

  @Post('applications')
  @WorkspaceRoles('owner', 'editor')
  create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateApplicationDto,
  ) {
    return this.applications.create(workspaceId, user.userId, dto);
  }

  @Get('applications/:applicationId')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  get(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('applicationId', ParseUUIDPipe) id: string,
  ) {
    return this.applications.get(workspaceId, id);
  }

  @Patch('applications/:applicationId')
  @WorkspaceRoles('owner', 'editor')
  update(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('applicationId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApplicationDto,
  ) {
    return this.applications.update(workspaceId, id, dto);
  }

  @Post('applications/:applicationId/archive')
  @WorkspaceRoles('owner')
  archive(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('applicationId', ParseUUIDPipe) id: string,
  ) {
    return this.applications.archive(workspaceId, id);
  }
}
