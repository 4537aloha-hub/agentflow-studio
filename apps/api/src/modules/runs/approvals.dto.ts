import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class ApprovalListDto {
  @IsOptional() @IsIn(['pending', 'approved', 'rejected', 'expired', 'canceled']) status?: string;
  @IsOptional() @IsUUID() runId?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize = 20;
}

export class RejectApprovalDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
