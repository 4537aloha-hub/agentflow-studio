import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsString, Length, MaxLength } from 'class-validator';
import { WORKSPACE_MEMBER_ROLES } from '@agentflow/shared-types';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';

export class CreateWorkspaceDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 160)
  name!: string;
}

export class UpdateWorkspaceDto extends CreateWorkspaceDto {}

export class AddWorkspaceMemberDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;
}

export class UpdateWorkspaceMemberDto {
  @IsIn(WORKSPACE_MEMBER_ROLES)
  role!: WorkspaceMemberRole;
}
