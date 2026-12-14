import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunProducer } from './run-producer.js';
import { RunsController } from './runs.controller.js';
import { RunsService } from './runs.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { RunNotifications } from './run-notifications.js';
import { RunStreamService } from './run-stream.service.js';
import { ApprovalsService } from './approvals.service.js';

@Module({
  imports: [WorkspacesModule, AuthModule],
  controllers: [RunsController],
  providers: [RunsService, RunProducer, RunStreamService, RunNotifications, ApprovalsService],
  exports: [RunsService],
})
export class RunsModule {}
