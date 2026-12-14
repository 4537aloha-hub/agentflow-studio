import { expectTypeOf, it } from 'vitest';
import type {
  DocumentStatus,
  NodeRunStatus,
  WorkflowRunStatus,
  WorkflowStatus,
  WorkspaceMemberRole,
} from '@agentflow/shared-types';
import type {
  DocumentStatus as PrismaDocumentStatus,
  NodeRunStatus as PrismaNodeRunStatus,
  WorkflowRunStatus as PrismaWorkflowRunStatus,
  WorkflowStatus as PrismaWorkflowStatus,
  WorkspaceMemberRole as PrismaWorkspaceMemberRole,
} from '../src/generated/prisma/enums.js';

it('keeps Prisma database enums aligned with the shared TypeScript contracts', () => {
  expectTypeOf<PrismaWorkspaceMemberRole>().toEqualTypeOf<WorkspaceMemberRole>();
  expectTypeOf<PrismaWorkflowStatus>().toEqualTypeOf<WorkflowStatus>();
  expectTypeOf<PrismaWorkflowRunStatus>().toEqualTypeOf<WorkflowRunStatus>();
  expectTypeOf<PrismaNodeRunStatus>().toEqualTypeOf<NodeRunStatus>();
  expectTypeOf<PrismaDocumentStatus>().toEqualTypeOf<DocumentStatus>();
});
