import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AccessTokenGuard } from './common/access-token.guard.js';
import { ApiExceptionFilter } from './common/api-exception.filter.js';
import { OriginGuard } from './common/origin.guard.js';
import { ApiConfigModule } from './config/api-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health/health.controller.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';
import { ApplicationsModule } from './modules/applications/applications.module.js';
import { WorkflowsModule } from './modules/workflows/workflows.module.js';
import { RedisModule } from './redis/redis.module.js';
import { RunsModule } from './modules/runs/runs.module.js';
import { AgentConversationsModule } from './modules/agent-conversations/agent-conversations.module.js';
import { DatasetsModule } from './modules/datasets/datasets.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { PublishedAppsModule } from './modules/published-apps/published-apps.module.js';
import { ModelProfilesModule } from './modules/model-profiles/model-profiles.module.js';
import { McpModule } from './modules/mcp/mcp.module.js';

@Module({
  imports: [
    ApiConfigModule,
    DatabaseModule,
    RedisModule,
    AuthModule,
    WorkspacesModule,
    ApplicationsModule,
    WorkflowsModule,
    RunsModule,
    AgentConversationsModule,
    DatasetsModule,
    AnalyticsModule,
    PublishedAppsModule,
    ModelProfilesModule,
    McpModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_GUARD, useClass: AccessTokenGuard },
    { provide: APP_GUARD, useClass: OriginGuard },
  ],
})
export class AppModule {}
