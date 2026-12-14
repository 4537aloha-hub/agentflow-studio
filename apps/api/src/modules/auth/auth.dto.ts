import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';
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

export type { AuthSessionResponse };
export type AuthUserDto = AuthenticatedUser;
