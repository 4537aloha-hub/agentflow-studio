import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { PublishedAppsController, PublicWebAppsController } from './published-apps.controller.js';
import { PublishedAppsService } from './published-apps.service.js';

@Module({
  imports: [WorkspacesModule, AuthModule, RunsModule],
  controllers: [PublishedAppsController, PublicWebAppsController],
  providers: [PublishedAppsService],
})
export class PublishedAppsModule {}
