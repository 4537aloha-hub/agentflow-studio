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
  CreateModelProfileDto,
  TestModelConnectionDto,
  UpdateModelProfileDto,
} from './model-profiles.dto.js';
import { ModelProfilesService } from './model-profiles.service.js';

@Controller('workspaces/:workspaceId/model-profiles')
@UseGuards(WorkspaceRolesGuard)
@WorkspaceRoles('owner', 'editor', 'viewer')
export class ModelProfilesController {
  constructor(@Inject(ModelProfilesService) private readonly modelProfiles: ModelProfilesService) {}

  @Get()
  list(@Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.modelProfiles.list(workspaceId);
  }

  @Post()
  @WorkspaceRoles('owner')
  create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateModelProfileDto,
  ) {
    return this.modelProfiles.create(workspaceId, user.userId, dto);
  }

  @Patch(':profileId')
  @WorkspaceRoles('owner')
  update(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('profileId', ParseUUIDPipe) profileId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: UpdateModelProfileDto,
  ) {
    return this.modelProfiles.update(workspaceId, profileId, user.userId, dto);
  }

  @Delete(':profileId')
  @HttpCode(204)
  @WorkspaceRoles('owner')
  remove(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('profileId', ParseUUIDPipe) profileId: string,
  ) {
    return this.modelProfiles.remove(workspaceId, profileId);
  }

  @Post('test-connection')
  @HttpCode(200)
  @WorkspaceRoles('owner', 'editor')
  testDraftConnection(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: TestModelConnectionDto,
  ) {
    return this.modelProfiles.testDraftConnection(workspaceId, dto);
  }

  @Post(':profileId/test')
  @HttpCode(200)
  @WorkspaceRoles('owner', 'editor')
  testConnection(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('profileId', ParseUUIDPipe) profileId: string,
  ) {
    return this.modelProfiles.testConnection(workspaceId, profileId);
  }
}
