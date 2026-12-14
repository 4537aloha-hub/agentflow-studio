import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { CurrentUser, WorkspaceRoles } from '../../common/auth.decorators.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import { CreateRunDto, EventPageDto, RunHistoryDto, RunNodePageDto } from './runs.dto.js';
import { ApprovalListDto, RejectApprovalDto } from './approvals.dto.js';
import { ApprovalsService } from './approvals.service.js';
import { RunsService } from './runs.service.js';
import { RunStreamService } from './run-stream.service.js';
import type { Request, Response } from 'express';

@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceRolesGuard)
@WorkspaceRoles('owner', 'editor', 'viewer')
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly streams: RunStreamService,
    private readonly approvals: ApprovalsService,
  ) {}

  @Get('approvals')
  approvalList(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: ApprovalListDto,
  ) {
    return this.approvals.list(workspaceId, query);
  }

  @Get('approvals/:approvalId')
  approvalDetail(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('approvalId', ParseUUIDPipe) approvalId: string,
  ) {
    return this.approvals.detail(workspaceId, approvalId);
  }

  @Post('approvals/:approvalId/approve')
  @HttpCode(202)
  @WorkspaceRoles('owner', 'editor')
  approve(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('approvalId', ParseUUIDPipe) approvalId: string,
    @CurrentUser() user: AuthPrincipal,
  ) {
    return this.approvals.approve(workspaceId, approvalId, user.userId);
  }

  @Post('approvals/:approvalId/reject')
  @HttpCode(202)
  @WorkspaceRoles('owner', 'editor')
  reject(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('approvalId', ParseUUIDPipe) approvalId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: RejectApprovalDto,
  ) {
    return this.approvals.reject(workspaceId, approvalId, user.userId, dto);
  }

  @Get('runs')
  list(@Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() query: RunHistoryDto) {
    return this.runs.list(workspaceId, query);
  }

  @Get('runs/:runId/snapshot')
  snapshot(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
  ) {
    return this.runs.snapshot(workspaceId, runId);
  }

  @Post('runs/:runId/cancel')
  @HttpCode(202)
  @WorkspaceRoles('owner', 'editor')
  cancel(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
  ) {
    return this.runs.cancel(workspaceId, runId);
  }

  @Get('runs/:runId/stream')
  stream(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @CurrentUser() user: AuthPrincipal,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    return this.streams.stream(workspaceId, runId, user.userId, request, response);
  }

  @Post('workflows/:workflowId/runs')
  @HttpCode(202)
  @WorkspaceRoles('owner', 'editor')
  create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateRunDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.runs.create(workspaceId, workflowId, user.userId, dto, key);
  }

  @Get('workflows/:workflowId/runs')
  history(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Query() query: RunHistoryDto,
  ) {
    return this.runs.history(workspaceId, workflowId, query);
  }

  @Get('runs/:runId')
  detail(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
  ) {
    return this.runs.detail(workspaceId, runId);
  }

  @Get('runs/:runId/nodes')
  nodes(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Query() query: RunNodePageDto,
  ) {
    return this.runs.nodes(workspaceId, runId, query);
  }

  @Get('runs/:runId/events')
  events(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Query() query: EventPageDto,
  ) {
    return this.runs.events(workspaceId, runId, query);
  }
}
