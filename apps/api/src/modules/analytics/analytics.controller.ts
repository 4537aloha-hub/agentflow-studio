import { Controller, Get, Inject, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { WorkspaceRoles } from '../../common/auth.decorators.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import { AnalyticsErrorLogsQueryDto, AnalyticsOverviewQueryDto } from './analytics.dto.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('workspaces/:workspaceId/analytics')
@UseGuards(WorkspaceRolesGuard)
@WorkspaceRoles('owner', 'editor', 'viewer')
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Get('overview')
  overview(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: AnalyticsOverviewQueryDto,
  ) {
    return this.analytics.getOverview(workspaceId, query);
  }

  @Get('error-logs')
  errorLogs(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: AnalyticsErrorLogsQueryDto,
  ) {
    return this.analytics.getErrorLogs(workspaceId, query);
  }
}
