import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { WORKSPACE_MEMBER_ROLES } from '@agentflow/shared-types';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';

const INVITE_ROLES: readonly WorkspaceMemberRole[] = ['editor', 'viewer'];

export class CreateWorkspaceDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 160)
  name!: string;
}

export class UpdateWorkspaceDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 160)
  name?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === null) return null;
    return typeof value === 'string' ? value.trim() : value;
  })
  @IsString()
  @MaxLength(500)
  description?: string | null;
}

export class AddWorkspaceMemberDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsOptional()
  @IsIn(INVITE_ROLES)
  role?: 'editor' | 'viewer';
}

export class UpdateWorkspaceMemberDto {
  @IsIn(WORKSPACE_MEMBER_ROLES)
  role!: WorkspaceMemberRole;
}

export class TransferOwnershipDto {
  @IsUUID()
  targetMemberId!: string;
}

export class CreateWorkspaceInviteDto {
  @IsIn(INVITE_ROLES)
  role!: 'editor' | 'viewer';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  expiresInDays?: number;
}
