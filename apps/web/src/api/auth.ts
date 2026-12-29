import type { AuthSessionResponse, AuthenticatedUser } from '@agentflow/shared-types';
import { apiRequest } from './http.js';

export interface RegisterRequest {
  email: string;
  displayName: string;
  password: string;
  confirmPassword: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export function register(request: RegisterRequest): Promise<AuthSessionResponse> {
  return apiRequest('/auth/register', {
    method: 'POST',
    body: JSON.stringify(request),
    authenticated: false,
  });
}

export function login(request: LoginRequest): Promise<AuthSessionResponse> {
  return apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify(request),
    authenticated: false,
  });
}

export function logout(): Promise<void> {
  return apiRequest('/auth/logout', { method: 'POST', authenticated: false });
}

export interface UpdateProfileRequest {
  displayName?: string;
  bio?: string | null;
  avatarUrl?: string | null;
  avatarColor?: string | null;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export function getCurrentUser(options?: { silentError?: boolean }): Promise<AuthenticatedUser> {
  return apiRequest(
    '/auth/me',
    options?.silentError !== undefined ? { silentError: options.silentError } : undefined,
  );
}

export function updateProfile(request: UpdateProfileRequest): Promise<AuthenticatedUser> {
  return apiRequest('/auth/me', {
    method: 'PATCH',
    body: JSON.stringify(request),
  });
}

export function changePassword(request: ChangePasswordRequest): Promise<void> {
  return apiRequest('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(request),
  });
}
