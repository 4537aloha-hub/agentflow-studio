import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MODEL_PROVIDER_TYPES } from '@agentflow/shared-types';
import type { ModelProviderType } from '@agentflow/shared-types';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateModelProfileDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9._:/-]{1,80}$/)
  profileKey!: string;

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @IsIn(MODEL_PROVIDER_TYPES)
  provider!: ModelProviderType;

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Matches(/^[A-Za-z0-9._:/-]{1,160}$/)
  model!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  baseUrl?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  apiKey?: string;

  @IsOptional()
  @IsIn(['send', 'omit'])
  temperatureMode?: 'send' | 'omit';

  @IsOptional()
  @IsIn(['max_completion_tokens', 'max_tokens'])
  tokenParameter?: 'max_completion_tokens' | 'max_tokens';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(45_000)
  timeoutMs?: number;

  @IsOptional()
  @IsBoolean()
  toolCallingSupported?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000)
  inputPricePerMillionUsd?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000)
  outputPricePerMillionUsd?: number | null;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateModelProfileDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsIn(MODEL_PROVIDER_TYPES)
  provider?: ModelProviderType;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Matches(/^[A-Za-z0-9._:/-]{1,160}$/)
  model?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  baseUrl?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  apiKey?: string;

  @IsOptional()
  @IsBoolean()
  clearApiKey?: boolean;

  @IsOptional()
  @IsIn(['send', 'omit'])
  temperatureMode?: 'send' | 'omit';

  @IsOptional()
  @IsIn(['max_completion_tokens', 'max_tokens'])
  tokenParameter?: 'max_completion_tokens' | 'max_tokens';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(45_000)
  timeoutMs?: number;

  @IsOptional()
  @IsBoolean()
  toolCallingSupported?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000)
  inputPricePerMillionUsd?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000)
  outputPricePerMillionUsd?: number | null;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class TestModelConnectionDto {
  @IsOptional()
  @IsUUID()
  profileId?: string;

  @IsIn(MODEL_PROVIDER_TYPES)
  provider!: ModelProviderType;

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Matches(/^[A-Za-z0-9._:/-]{1,160}$/)
  model!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  baseUrl?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  apiKey?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(45_000)
  timeoutMs?: number;
}
