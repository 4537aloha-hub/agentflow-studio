import { Type } from 'class-transformer';
import {
  Allow,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { WORKFLOW_RUN_STATUSES } from '@agentflow/shared-types';
import type { WorkflowRunStatus } from '@agentflow/shared-types';

export class CreateRunDto {
  @Allow() input!: unknown;
  @IsOptional() @IsInt() @Min(1) @Max(2_147_483_647) draftRevision?: number;
  @IsOptional() @IsUUID() workflowVersionId?: string;
}

export class RunPageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize = 12;
}

export class RunHistoryDto extends RunPageDto {
  @IsOptional() @IsIn(WORKFLOW_RUN_STATUSES) status?: WorkflowRunStatus;
}
export class RunNodePageDto extends RunPageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2_147_483_647) attempt?: number;
  @IsOptional() @IsString() @MaxLength(160) nodeId?: string;
  @IsOptional() @IsIn(['summary', 'full']) view?: 'summary' | 'full';
}
export class EventPageDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(2_147_483_647) afterSeq = 0;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
}
