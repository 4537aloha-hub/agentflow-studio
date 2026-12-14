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

export function getCurrentUser(): Promise<AuthenticatedUser> {
  return apiRequest('/auth/me');
}
