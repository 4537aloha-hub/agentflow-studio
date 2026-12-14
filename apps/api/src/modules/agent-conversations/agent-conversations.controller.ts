import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { CurrentUser, WorkspaceRoles } from '../../common/auth.decorators.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import {
  AgentConversationMessagesDto,
  AgentConversationPageDto,
  CreateAgentConversationDto,
  SendAgentMessageDto,
} from './agent-conversations.dto.js';
import { AgentConversationsService } from './agent-conversations.service.js';

@Controller('workspaces/:workspaceId/agent')
@UseGuards(WorkspaceRolesGuard)
export class AgentConversationsController {
  constructor(private readonly conversations: AgentConversationsService) {}

  @Get('workflows')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  workflows(@Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.conversations.workflows(workspaceId);
  }

  @Get('conversations')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  list(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: AgentConversationPageDto,
  ) {
    return this.conversations.list(workspaceId, query);
  }

  @Post('conversations')
  @WorkspaceRoles('owner', 'editor')
  create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateAgentConversationDto,
  ) {
    return this.conversations.create(workspaceId, user.userId, dto);
  }

  @Get('conversations/:conversationId/messages')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  messages(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Query() query: AgentConversationMessagesDto,
  ) {
    return this.conversations.messages(workspaceId, conversationId, query);
  }

  @Post('conversations/:conversationId/messages')
  @WorkspaceRoles('owner', 'editor')
  send(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: SendAgentMessageDto,
  ) {
    return this.conversations.send(workspaceId, conversationId, user.userId, dto);
  }
}
