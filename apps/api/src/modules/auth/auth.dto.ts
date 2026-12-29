import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { AuthenticatedUser, AuthSessionResponse } from '@agentflow/shared-types';

export class RegisterDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 160)
  displayName!: string;

  @IsString()
  @Length(12, 128)
  password!: string;

  @IsString()
  @Length(12, 128)
  confirmPassword!: string;
}

export class LoginDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsString()
  @Length(1, 128)
  password!: string;
}

export class UpdateProfileDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 160)
  displayName?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === null) return null;
    return typeof value === 'string' ? value.trim() : value;
  })
  @IsString()
  @MaxLength(200)
  bio?: string | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === null) return null;
    return typeof value === 'string' ? value.trim() : value;
  })
  @IsString()
  @MaxLength(32)
  @Matches(/^[#a-zA-Z0-9(),.\s-]+$/)
  avatarColor?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(720_000)
  avatarUrl?: string | null;
}

export class ChangePasswordDto {
  @IsString()
  @Length(1, 128)
  currentPassword!: string;

  @IsString()
  @Length(12, 128)
  newPassword!: string;

  @IsString()
  @Length(12, 128)
  confirmPassword!: string;
}

export type { AuthSessionResponse };
export type AuthUserDto = AuthenticatedUser;
