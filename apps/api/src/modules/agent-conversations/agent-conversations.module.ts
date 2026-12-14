import { Module } from '@nestjs/common';
import { RunsModule } from '../runs/runs.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AgentConversationsController } from './agent-conversations.controller.js';
import { AgentConversationsService } from './agent-conversations.service.js';

@Module({
  imports: [RunsModule, WorkspacesModule],
  controllers: [AgentConversationsController],
  providers: [AgentConversationsService],
})
export class AgentConversationsModule {}
