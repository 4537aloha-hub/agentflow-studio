import { Transform, Type } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class WorkflowListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 12;
  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  search?: string;
  @IsOptional() @IsIn(['draft', 'published', 'archived', 'active', 'all']) status:
    'draft' | 'published' | 'archived' | 'active' | 'all' = 'all';
  @IsOptional() @IsUUID() applicationId?: string;
  @IsOptional() @IsIn(['name', 'createdAt', 'updatedAt']) sortBy:
    'name' | 'createdAt' | 'updatedAt' = 'updatedAt';
  @IsOptional() @IsIn(['asc', 'desc']) order: 'asc' | 'desc' = 'desc';
}

export class CreateWorkflowDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class UpdateWorkflowDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
}

export class SaveWorkflowDraftDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(2_147_483_647) expectedRevision!: number;
  @IsDefined() @IsObject() definition!: Record<string, unknown>;
  @IsDefined() @IsObject() layout!: Record<string, unknown>;
}

export class CopyWorkflowDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name!: string;
}

export class PublishWorkflowDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(2_147_483_647) expectedRevision!: number;
}

export class WorkflowVersionListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class WorkflowVersionDiffQueryDto {
  @IsUUID() from!: string;
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  to!: string;
}

export class RollbackWorkflowVersionDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(2_147_483_647) expectedRevision!: number;
  @IsOptional() @IsIn(['draft', 'publish']) mode: 'draft' | 'publish' = 'draft';
}
