import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MCP_TOOL_RISK_LEVELS } from '@agentflow/shared-types';
import type { JsonValue, McpToolRiskLevel } from '@agentflow/shared-types';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateMcpServerDto {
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

  @Transform(trimString)
  @IsString()
  @MinLength(8)
  @MaxLength(500)
  endpointUrl!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9-]+$/)
  authHeaderName?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  authSecret?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(30_000)
  timeoutMs?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1024)
  @Max(131_072)
  maxOutputBytes?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateMcpServerDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(8)
  @MaxLength(500)
  endpointUrl?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9-]+$/)
  authHeaderName?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  authSecret?: string;

  @IsOptional()
  @IsBoolean()
  clearAuthSecret?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(30_000)
  timeoutMs?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1024)
  @Max(131_072)
  maxOutputBytes?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateMcpToolPolicyDto {
  @IsOptional()
  @IsIn(MCP_TOOL_RISK_LEVELS)
  riskLevel?: McpToolRiskLevel;

  @IsOptional()
  @IsBoolean()
  requireApproval?: boolean;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class InvokeMcpToolDto {
  @IsDefined()
  arguments!: JsonValue;
}

export class RejectMcpCallDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  reason?: string;
}
