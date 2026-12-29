import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class DatasetListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  search?: string;

  @IsOptional()
  @IsString()
  @IsIn(['all', 'ready', 'empty'])
  status?: 'all' | 'ready' | 'empty';
}

export class DocumentListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class CreateDatasetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description?: string;
}

export class StartDocumentIndexDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(64) @Max(4_000) chunkSize?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3_999) chunkOverlap?: number;
}

export class DocumentChunkQueryDto extends DocumentListQueryDto {
  @IsOptional() @IsUUID() indexVersionId?: string;
}

export class DatasetSearchDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2_000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  query!: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) topK = 5;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  documentIds?: string[];
}
