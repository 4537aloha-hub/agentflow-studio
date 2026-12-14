import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { WorkflowsController } from './workflows.controller.js';
import { WorkflowsService } from './workflows.service.js';
import { WorkflowVersionsService } from './workflow-versions.service.js';

@Module({
  imports: [ApplicationsModule, WorkspacesModule],
  controllers: [WorkflowsController],
  providers: [WorkflowsService, WorkflowVersionsService],
})
export class WorkflowsModule {}
