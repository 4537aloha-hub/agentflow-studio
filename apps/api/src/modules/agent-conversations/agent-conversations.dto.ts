import { Type } from 'class-transformer';
import { IsInt, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class CreateAgentConversationDto {
  @IsUUID() workflowId!: string;
}

export class AgentConversationPageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize = 30;
}

export class AgentConversationMessagesDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 50;
}

export class SendAgentMessageDto {
  @IsUUID() clientMessageId!: string;
  @IsString() @MaxLength(16_000) content!: string;
}
