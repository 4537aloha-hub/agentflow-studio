import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AccessTokenGuard } from '../src/common/access-token.guard.js';
import {
  ALLOW_API_TOKEN_ORIGIN_KEY,
  PUBLIC_ROUTE_KEY,
  WORKSPACE_ROLES_KEY,
} from '../src/common/auth.decorators.js';
import type { AuthenticatedRequest } from '../src/common/authenticated-request.js';
import { OriginGuard } from '../src/common/origin.guard.js';
import type { ApiEnvironment } from '../src/config/environment.js';
import type { PrismaService } from '../src/database/prisma.service.js';
import type { AuthService } from '../src/modules/auth/auth.service.js';
import { WorkspaceRolesGuard } from '../src/modules/workspaces/workspace-roles.guard.js';
import { WorkspacesService } from '../src/modules/workspaces/workspaces.service.js';

function createHttpContext(request: Record<string, unknown>): ExecutionContext {
  const handler = () => undefined;
  class DummyController {}
  return {
    getHandler: () => handler,
    getClass: () => DummyController,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('AccessTokenGuard', () => {
  it('allows routes marked with @Public() without checking authorization header', async () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: unknown) => key === PUBLIC_ROUTE_KEY),
    } as unknown as Reflector;
    const authService = { verifyAccessToken: vi.fn() } as unknown as AuthService;
    const guard = new AccessTokenGuard(reflector, authService);

    await expect(guard.canActivate(createHttpContext({ headers: {} }))).resolves.toBe(true);
    expect(authService.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('rejects requests without a Bearer token with AUTH_REQUIRED', async () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const authService = { verifyAccessToken: vi.fn() } as unknown as AuthService;
    const guard = new AccessTokenGuard(reflector, authService);

    await expect(guard.canActivate(createHttpContext({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      guard.canActivate(createHttpContext({ headers: { authorization: 'Basic abc' } })),
    ).rejects.toMatchObject({ response: { code: 'AUTH_REQUIRED' } });
  });

  it('rejects expired or tampered access tokens with AUTH_INVALID', async () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const authService = {
      verifyAccessToken: vi.fn(async () => null),
    } as unknown as AuthService;
    const guard = new AccessTokenGuard(reflector, authService);

    await expect(
      guard.canActivate(createHttpContext({ headers: { authorization: 'Bearer forged-token' } })),
    ).rejects.toMatchObject({ response: { code: 'AUTH_INVALID' } });
  });

  it('attaches verified principal to request.auth for valid Bearer tokens', async () => {
    const principal = { userId: 'u-1', email: 'owner@example.test', displayName: 'Owner' };
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const authService = {
      verifyAccessToken: vi.fn(async () => principal),
    } as unknown as AuthService;
    const guard = new AccessTokenGuard(reflector, authService);
    const request = { headers: { authorization: 'Bearer valid-token' } } as AuthenticatedRequest;

    await expect(
      guard.canActivate(createHttpContext(request as unknown as Record<string, unknown>)),
    ).resolves.toBe(true);
    expect(request.auth).toEqual(principal);
  });
});

describe('OriginGuard', () => {
  const env = { webOrigin: 'http://localhost:5173' } as ApiEnvironment;

  it('allows safe HTTP methods regardless of origin', () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const guard = new OriginGuard(env, reflector);

    expect(guard.canActivate(createHttpContext({ method: 'GET', headers: {} }))).toBe(true);
    expect(guard.canActivate(createHttpContext({ method: 'HEAD', headers: {} }))).toBe(true);
    expect(guard.canActivate(createHttpContext({ method: 'OPTIONS', headers: {} }))).toBe(true);
  });

  it('allows mutating requests from the configured webOrigin and blocks cross-origin requests', () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const guard = new OriginGuard(env, reflector);

    expect(
      guard.canActivate(
        createHttpContext({ method: 'POST', headers: { origin: 'http://localhost:5173' } }),
      ),
    ).toBe(true);

    expect(() =>
      guard.canActivate(
        createHttpContext({ method: 'POST', headers: { origin: 'https://evil.example' } }),
      ),
    ).toThrow(ForbiddenException);

    expect(() => guard.canActivate(createHttpContext({ method: 'DELETE', headers: {} }))).toThrow(
      ForbiddenException,
    );
  });

  it('allows non-browser API-token calls on @AllowApiTokenOrigin routes but rejects mismatched Origin', () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: unknown) => key === ALLOW_API_TOKEN_ORIGIN_KEY),
    } as unknown as Reflector;
    const guard = new OriginGuard(env, reflector);

    expect(
      guard.canActivate(
        createHttpContext({ method: 'POST', headers: { 'x-api-key': 'af_app_secret123' } }),
      ),
    ).toBe(true);

    expect(
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { authorization: 'Bearer af_app_secret123' },
        }),
      ),
    ).toBe(true);

    expect(() =>
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { origin: 'https://evil.example', 'x-api-key': 'af_app_secret123' },
        }),
      ),
    ).toThrow(ForbiddenException);
  });
});

describe('WorkspacesService permission boundaries', () => {
  const workspaceId = '11111111-1111-4111-8111-111111111111';

  it('rejects non-members listing workspace members with WORKSPACE_FORBIDDEN', async () => {
    const database = {
      client: {
        workspaceMember: {
          findUnique: vi.fn(async () => null),
        },
      },
    } as unknown as PrismaService;
    const service = new WorkspacesService(database);

    await expect(service.listMembers('outsider', workspaceId)).rejects.toMatchObject({
      response: { code: 'WORKSPACE_FORBIDDEN' },
    });
  });

  it('rejects non-members reading workspace metadata with WORKSPACE_NOT_FOUND', async () => {
    const database = {
      client: {
        workspaceMember: {
          findUnique: vi.fn(async () => null),
        },
      },
    } as unknown as PrismaService;
    const service = new WorkspacesService(database);

    await expect(service.getById('outsider', workspaceId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects editor and viewer attempts to update workspace settings with WORKSPACE_OWNER_REQUIRED', async () => {
    for (const role of ['editor', 'viewer'] as const) {
      const tx = {
        $queryRaw: vi.fn(async () => [{ id: workspaceId }]),
        workspaceMember: {
          findUnique: vi.fn(async () => ({ role })),
        },
      };
      const database = {
        client: {
          $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
        },
      } as unknown as PrismaService;
      const service = new WorkspacesService(database);

      await expect(
        service.update('actor-1', workspaceId, { name: 'Renamed' }),
      ).rejects.toMatchObject({
        response: { code: 'WORKSPACE_OWNER_REQUIRED' },
      });
    }
  });

  it('blocks demoting or removing the last workspace owner with LAST_OWNER_REQUIRED', async () => {
    const tx = {
      $queryRaw: vi.fn(async () => [{ id: workspaceId }]),
      workspaceMember: {
        findUnique: vi.fn(async () => ({ role: 'owner' })),
        findFirst: vi.fn(async () => ({ id: 'member-owner', role: 'owner' })),
        count: vi.fn(async () => 0),
        delete: vi.fn(),
        update: vi.fn(),
      },
    };
    const database = {
      client: {
        $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
      },
    } as unknown as PrismaService;
    const service = new WorkspacesService(database);

    await expect(
      service.updateMemberRole('owner-1', workspaceId, 'member-owner', { role: 'editor' }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.removeMember('owner-1', workspaceId, 'member-owner'),
    ).rejects.toMatchObject({
      response: { code: 'LAST_OWNER_REQUIRED' },
    });
    expect(tx.workspaceMember.delete).not.toHaveBeenCalled();
  });
});

describe('WorkspaceRolesGuard', () => {
  const workspaceId = '11111111-1111-4111-8111-111111111111';

  it('rejects malformed workspaceId with WORKSPACE_ID_INVALID before querying database', async () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: unknown) =>
        key === WORKSPACE_ROLES_KEY ? ['owner', 'editor'] : undefined,
      ),
    } as unknown as Reflector;
    const findUnique = vi.fn();
    const database = { client: { workspaceMember: { findUnique } } } as unknown as PrismaService;
    const guard = new WorkspaceRolesGuard(reflector, database);

    await expect(
      guard.canActivate(
        createHttpContext({
          params: { workspaceId: 'not-a-uuid' },
          auth: { userId: 'u-1', email: 'a@b.test', displayName: 'A' },
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('rejects non-members with WORKSPACE_FORBIDDEN and insufficient roles with WORKSPACE_ROLE_REQUIRED', async () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: unknown) =>
        key === WORKSPACE_ROLES_KEY ? ['owner', 'editor'] : undefined,
      ),
    } as unknown as Reflector;
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ role: 'viewer' });
    const database = { client: { workspaceMember: { findUnique } } } as unknown as PrismaService;
    const guard = new WorkspaceRolesGuard(reflector, database);

    const request = {
      params: { workspaceId },
      auth: { userId: 'u-1', email: 'a@b.test', displayName: 'A' },
    };

    await expect(guard.canActivate(createHttpContext(request))).rejects.toMatchObject({
      response: { code: 'WORKSPACE_FORBIDDEN' },
    });

    await expect(guard.canActivate(createHttpContext(request))).rejects.toMatchObject({
      response: { code: 'WORKSPACE_ROLE_REQUIRED' },
    });
  });

  it('grants access and populates request.workspaceRole when membership role is permitted', async () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: unknown) =>
        key === WORKSPACE_ROLES_KEY ? ['owner', 'editor'] : undefined,
      ),
    } as unknown as Reflector;
    const database = {
      client: {
        workspaceMember: {
          findUnique: vi.fn(async () => ({ role: 'editor' })),
        },
      },
    } as unknown as PrismaService;
    const guard = new WorkspaceRolesGuard(reflector, database);
    const request: Record<string, unknown> = {
      params: { workspaceId },
      auth: { userId: 'u-2', email: 'editor@b.test', displayName: 'Editor' },
    };

    await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(true);
    expect(request.workspaceRole).toBe('editor');
  });
});
