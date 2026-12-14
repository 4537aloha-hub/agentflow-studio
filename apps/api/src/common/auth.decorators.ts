import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';
import type { AuthenticatedRequest, AuthPrincipal } from './authenticated-request.js';

export const PUBLIC_ROUTE_KEY = 'agentflow:public-route';
export const ALLOW_API_TOKEN_ORIGIN_KEY = 'agentflow:allow-api-token-origin';
export const WORKSPACE_ROLES_KEY = 'agentflow:workspace-roles';

export const Public = () => SetMetadata(PUBLIC_ROUTE_KEY, true);

export const AllowApiTokenOrigin = () => SetMetadata(ALLOW_API_TOKEN_ORIGIN_KEY, true);

export const WorkspaceRoles = (...roles: WorkspaceMemberRole[]) =>
  SetMetadata(WORKSPACE_ROLES_KEY, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthPrincipal => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.auth) throw new Error('Authenticated user context is missing.');
    return request.auth;
  },
);
