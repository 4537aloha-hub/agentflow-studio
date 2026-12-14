import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import {
  AllowApiTokenOrigin,
  CurrentUser,
  Public,
  WorkspaceRoles,
} from '../../common/auth.decorators.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import {
  CreatePublishedAppTokenDto,
  InvokePublishedAppRunDto,
  PublishedAppAuditQueryDto,
  UpsertPublishedAppDto,
} from './published-apps.dto.js';
import { PublishedAppsService } from './published-apps.service.js';

@Controller('workspaces/:workspaceId/workflows/:workflowId/published-app')
@UseGuards(WorkspaceRolesGuard)
@WorkspaceRoles('owner', 'editor', 'viewer')
export class PublishedAppsController {
  constructor(@Inject(PublishedAppsService) private readonly publishedApps: PublishedAppsService) {}

  @Get()
  async getConfig(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
  ) {
    return {
      config: await this.publishedApps.getConfig(workspaceId, workflowId),
    };
  }

  @Put()
  @WorkspaceRoles('owner', 'editor')
  upsertConfig(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: UpsertPublishedAppDto,
  ) {
    return this.publishedApps.upsertConfig(workspaceId, workflowId, user.userId, dto);
  }

  @Post('tokens')
  @WorkspaceRoles('owner', 'editor')
  createToken(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreatePublishedAppTokenDto,
  ) {
    return this.publishedApps.createToken(workspaceId, workflowId, user.userId, dto);
  }

  @Delete('tokens/:tokenId')
  @HttpCode(204)
  @WorkspaceRoles('owner', 'editor')
  revokeToken(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Param('tokenId', ParseUUIDPipe) tokenId: string,
  ) {
    return this.publishedApps.revokeToken(workspaceId, workflowId, tokenId);
  }

  @Get('audit-logs')
  auditLogs(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Query() query: PublishedAppAuditQueryDto,
  ) {
    return this.publishedApps.listAuditLogs(workspaceId, workflowId, query);
  }
}

@Controller('published-apps/:slug')
@Public()
export class PublicWebAppsController {
  constructor(@Inject(PublishedAppsService) private readonly publishedApps: PublishedAppsService) {}

  @Get()
  describe(@Param('slug') slug: string, @Req() request: Request) {
    return this.publishedApps.getPublicDescriptor(slug, request);
  }

  @Post('runs')
  @HttpCode(202)
  @AllowApiTokenOrigin()
  invoke(
    @Param('slug') slug: string,
    @Body() dto: InvokePublishedAppRunDto,
    @Req() request: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.publishedApps.invokePublishedRun(slug, dto, request, idempotencyKey);
  }

  @Get('runs/:runId')
  runStatus(
    @Param('slug') slug: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Req() request: Request,
  ) {
    return this.publishedApps.getPublishedRunStatus(slug, runId, request);
  }
}
