import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class ApplicationListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 12;
  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  search?: string;
  @IsOptional() @IsIn(['active', 'archived', 'all']) status: 'active' | 'archived' | 'all' =
    'active';
  @IsOptional() @IsIn(['name', 'createdAt', 'updatedAt']) sortBy:
    'name' | 'createdAt' | 'updatedAt' = 'updatedAt';
  @IsOptional() @IsIn(['asc', 'desc']) order: 'asc' | 'desc' = 'desc';
}

export class CreateApplicationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class UpdateApplicationDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
}
