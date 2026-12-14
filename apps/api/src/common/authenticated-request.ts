import type { Request } from 'express';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';

export interface AuthPrincipal {
  userId: string;
  sessionFamilyId: string;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthPrincipal;
  workspaceRole?: WorkspaceMemberRole;
}
