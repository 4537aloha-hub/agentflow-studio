import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PUBLISHED_APP_ACCESS_MODES, PUBLISHED_APP_UI_MODES } from '@agentflow/shared-types';
import type {
  JsonValue,
  PublishedAppAccessMode,
  PublishedAppUiMode,
} from '@agentflow/shared-types';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PublishedAppInputFieldDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  @Matches(/^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/)
  name!: string;

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  label!: string;

  @IsIn(['string', 'number', 'boolean', 'json'])
  type!: 'string' | 'number' | 'boolean' | 'json';

  @IsBoolean()
  required!: boolean;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  placeholder?: string;

  @IsOptional()
  defaultValue?: JsonValue;
}

export class UpsertPublishedAppDto {
  @IsUUID()
  workflowVersionId!: string;

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  icon?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])?$/)
  slug?: string;

  @IsOptional()
  @IsIn(PUBLISHED_APP_UI_MODES)
  uiMode?: PublishedAppUiMode;

  @IsOptional()
  @IsIn(PUBLISHED_APP_ACCESS_MODES)
  accessMode?: PublishedAppAccessMode;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => PublishedAppInputFieldDto)
  inputConfig?: PublishedAppInputFieldDto[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(600)
  rateLimitPerMinute?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(512)
  @Max(64_000)
  maxInputBytes?: number;
}

export class CreatePublishedAppTokenDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

export class InvokePublishedAppRunDto {
  @IsDefined()
  input!: JsonValue;
}

export class PublishedAppAuditQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
