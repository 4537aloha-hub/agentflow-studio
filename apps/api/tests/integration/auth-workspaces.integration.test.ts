import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeJwt, SignJWT } from 'jose';
import { createApiApplication } from '../../src/app-factory.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import type { PrismaClient } from '@agentflow/database/client';
import type {
  AuthSessionResponse,
  WorkspaceMemberSummary,
  WorkspaceSummary,
} from '@agentflow/shared-types';

const ORIGIN = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173';
const runId = randomUUID();
const createdUserIds: string[] = [];
const createdWorkspaceIds: string[] = [];
let app: INestApplication | undefined;
let baseUrl: string;
let prisma: PrismaClient | undefined;
let registrationCount = 0;

interface HttpResult<T = unknown> {
  response: Response;
  body: T;
  cookie: string | null;
  setCookie: string | null;
}

async function request<T = unknown>(
  path: string,
  options: RequestInit & { json?: unknown } = {},
): Promise<HttpResult<T>> {
  const headers = new Headers(options.headers);
  if (options.method && !['GET', 'HEAD', 'OPTIONS'].includes(options.method.toUpperCase())) {
    headers.set('Origin', ORIGIN);
  }
  if (options.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    options.body = JSON.stringify(options.json);
  }
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  let body: unknown = null;
  if (response.status !== 204) body = await response.json();
  const setCookie = response.headers.get('set-cookie');
  return {
    response,
    body: body as T,
    cookie: setCookie ? (setCookie.split(';', 1)[0] ?? null) : null,
    setCookie,
  };
}

function cookieHeader(cookie: string | null): HeadersInit {
  return cookie ? { Cookie: cookie } : {};
}

function authHeader(accessToken: string): HeadersInit {
  return { Authorization: `Bearer ${accessToken}` };
}

function getDatabase(): PrismaClient {
  if (!prisma) throw new Error('Integration database has not been initialized.');
  return prisma;
}

async function registerUser(label: string): Promise<{
  email: string;
  session: AuthSessionResponse;
  cookie: string;
  setCookie: string;
  workspace: WorkspaceSummary;
}> {
  registrationCount += 1;
  const email = `1b-${runId.slice(0, 8)}-${label}-${registrationCount}@example.test`;
  const password = 'correct-horse-battery-9';
  const result = await request<AuthSessionResponse>('/api/auth/register', {
    method: 'POST',
    json: { email, displayName: `测试 ${label}`, password, confirmPassword: password },
  });
  expect(result.response.status).toBe(201);
  expect(result.cookie?.startsWith('agentflow_refresh=')).toBe(true);
  if (!result.cookie || !result.setCookie)
    throw new Error('Registration did not set a refresh cookie.');
  createdUserIds.push(result.body.user.id);
  const workspaces = await request<WorkspaceSummary[]>('/api/workspaces', {
    headers: authHeader(result.body.accessToken),
  });
  expect(workspaces.response.status).toBe(200);
  expect(workspaces.body).toHaveLength(1);
  createdWorkspaceIds.push(workspaces.body[0]!.id);
  return {
    email,
    session: result.body,
    cookie: result.cookie,
    setCookie: result.setCookie,
    workspace: workspaces.body[0]!,
  };
}

beforeAll(async () => {
  const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname;
  if (!['/agentflow_test', '/agentflow_5a_test', '/agentflow_5b_test'].includes(databaseName)) {
    throw new Error('API auth integration tests require an isolated loopback test database.');
  }
  app = await createApiApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  const server = app.getHttpServer() as Server;
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  prisma = app.get(PrismaService).client;
});

afterAll(async () => {
  if (prisma && createdUserIds.length) {
    await prisma.$transaction(async (transaction) => {
      await transaction.authRefreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await transaction.workspaceMember.deleteMany({
        where: {
          OR: [
            { userId: { in: createdUserIds } },
            ...(createdWorkspaceIds.length ? [{ workspaceId: { in: createdWorkspaceIds } }] : []),
          ],
        },
      });
      if (createdWorkspaceIds.length) {
        await transaction.workflow.deleteMany({
          where: { workspaceId: { in: createdWorkspaceIds } },
        });
        await transaction.application.deleteMany({
          where: { workspaceId: { in: createdWorkspaceIds } },
        });
        await transaction.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
      }
      await transaction.user.deleteMany({ where: { id: { in: createdUserIds } } });
    });
  }
  await app?.close();
});

describe('real HTTP authentication and workspace authorization', () => {
  it('registers transactionally, stores Argon2id, rejects duplicates, and logs in with generic failures', async () => {
    const passwordMismatch = await request<{ code: string }>('/api/auth/register', {
      method: 'POST',
      json: {
        email: `mismatch-${runId}@example.test`,
        displayName: '密码确认',
        password: 'correct-horse-battery-9',
        confirmPassword: 'different-password-123',
      },
    });
    expect(passwordMismatch.response.status).toBe(400);
    expect(passwordMismatch.body.code).toBe('PASSWORD_CONFIRMATION_MISMATCH');

    const account = await registerUser('register');
    expect(account.workspace.role).toBe('owner');
    expect(account.session.user.email).toBe(account.email);

    const storedUser = await getDatabase().user.findUniqueOrThrow({
      where: { id: account.session.user.id },
      select: { passwordHash: true },
    });
    expect(storedUser.passwordHash).toMatch(/^\$argon2id\$/);

    const refreshValue = account.cookie.split('=', 2)[1] ?? '';
    const tokenHash = createHash('sha256').update(refreshValue).digest('hex');
    const storedRefresh = await getDatabase().authRefreshToken.findUniqueOrThrow({
      where: { tokenHash },
      select: { tokenHash: true },
    });
    expect(storedRefresh.tokenHash).toBe(tokenHash);
    expect(account.setCookie.includes('HttpOnly')).toBe(true);
    expect(account.setCookie.includes('SameSite=Strict')).toBe(true);
    expect(JSON.stringify(account.session)).not.toContain('passwordHash');
    expect(JSON.stringify(account.session)).not.toContain(refreshValue);

    const duplicate = await request('/api/auth/register', {
      method: 'POST',
      json: {
        email: account.email.toUpperCase(),
        displayName: '重复用户',
        password: 'correct-horse-battery-9',
        confirmPassword: 'correct-horse-battery-9',
      },
    });
    expect(duplicate.response.status).toBe(409);

    const login = await request<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      json: { email: account.email, password: 'correct-horse-battery-9' },
    });
    expect(login.response.status).toBe(201);
    expect(login.body.user.id).toBe(account.session.user.id);
    expect(login.cookie !== account.cookie).toBe(true);

    const invalidLogin = await request<{ code: string; message: string }>('/api/auth/login', {
      method: 'POST',
      json: { email: account.email, password: 'wrong-password-value' },
    });
    const missingUserLogin = await request<{ code: string; message: string }>('/api/auth/login', {
      method: 'POST',
      json: { email: 'not-registered@example.test', password: 'wrong-password-value' },
    });
    expect(invalidLogin.response.status).toBe(401);
    expect(missingUserLogin.response.status).toBe(401);
    expect(invalidLogin.body).toEqual(missingUserLogin.body);
    expect(invalidLogin.body.code).toBe('INVALID_CREDENTIALS');

    const unauthenticated = await request<{ code: string }>('/api/auth/me');
    expect(unauthenticated.response.status).toBe(401);
    expect(unauthenticated.body.code).toBe('AUTH_REQUIRED');
  });

  it('rejects invalid and expired access tokens, rotates refresh credentials, and revokes a replayed family', async () => {
    const account = await registerUser('rotation');
    const payload = decodeJwt(account.session.accessToken);
    const secret = process.env.AUTH_JWT_SECRET;
    if (!secret || typeof payload.sid !== 'string')
      throw new Error('Test JWT configuration is missing.');
    const now = Math.floor(Date.now() / 1_000);
    const expiredAccessToken = await new SignJWT({ sid: payload.sid })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('agentflow-api')
      .setAudience('agentflow-web')
      .setSubject(account.session.user.id)
      .setIssuedAt(now - 120)
      .setExpirationTime(now - 60)
      .sign(new TextEncoder().encode(secret));

    const expiredAccess = await request('/api/auth/me', {
      headers: authHeader(expiredAccessToken),
    });
    const invalidAccess = await request('/api/auth/me', { headers: authHeader('not.a.jwt') });
    expect(expiredAccess.response.status).toBe(401);
    expect(invalidAccess.response.status).toBe(401);

    const refresh = await request<AuthSessionResponse>('/api/auth/refresh', {
      method: 'POST',
      headers: cookieHeader(account.cookie),
    });
    expect(refresh.response.status).toBe(201);
    expect(refresh.cookie !== account.cookie).toBe(true);
    expect(
      (await request('/api/auth/me', { headers: authHeader(refresh.body.accessToken) })).response
        .status,
    ).toBe(200);

    const replay = await request('/api/auth/refresh', {
      method: 'POST',
      headers: cookieHeader(account.cookie),
    });
    expect(replay.response.status).toBe(401);
    const revokedAccess = await request('/api/auth/me', {
      headers: authHeader(refresh.body.accessToken),
    });
    expect(revokedAccess.response.status).toBe(401);
  });

  it('revokes the refresh family and access token on logout, and rejects expired refresh credentials', async () => {
    const account = await registerUser('logout');
    const logout = await request('/api/auth/logout', {
      method: 'POST',
      headers: cookieHeader(account.cookie),
    });
    expect(logout.response.status).toBe(204);
    expect(logout.setCookie?.includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT')).toBe(true);
    expect(
      (
        await request('/api/auth/refresh', {
          method: 'POST',
          headers: cookieHeader(account.cookie),
        })
      ).response.status,
    ).toBe(401);
    expect(
      (await request('/api/auth/me', { headers: authHeader(account.session.accessToken) })).response
        .status,
    ).toBe(401);

    const expiring = await registerUser('expired');
    const refreshValue = expiring.cookie.split('=', 2)[1] ?? '';
    const tokenHash = createHash('sha256').update(refreshValue).digest('hex');
    await getDatabase().authRefreshToken.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    const expiredRefresh = await request('/api/auth/refresh', {
      method: 'POST',
      headers: cookieHeader(expiring.cookie),
    });
    expect(expiredRefresh.response.status).toBe(401);
  });

  it('rate-limits repeated login attempts and rejects unsafe requests from untrusted origins', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const result = await request('/api/auth/login', {
        method: 'POST',
        json: { email: 'rate-limit@example.test', password: 'wrong-password-value' },
      });
      statuses.push(result.response.status);
    }
    expect(statuses).toContain(429);

    const rejectedOrigin = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { Origin: 'https://untrusted.invalid', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'origin@example.test',
        displayName: '来源检查',
        password: 'correct-horse-battery-9',
        confirmPassword: 'correct-horse-battery-9',
      }),
    });
    expect(rejectedOrigin.status).toBe(403);
  });

  it('isolates workspaces and enforces OWNER, EDITOR, VIEWER, and last-owner rules server-side', async () => {
    const owner = await registerUser('owner');
    const invitee = await registerUser('invitee');

    const privateWorkspace = await request<WorkspaceSummary>(
      `/api/workspaces/${invitee.workspace.id}`,
      {
        headers: authHeader(owner.session.accessToken),
      },
    );
    expect(privateWorkspace.response.status).toBe(403);

    const createdWorkspace = await request<WorkspaceSummary>('/api/workspaces', {
      method: 'POST',
      headers: authHeader(owner.session.accessToken),
      json: { name: '研发工作组' },
    });
    expect(createdWorkspace.response.status).toBe(201);
    expect(createdWorkspace.body.role).toBe('owner');
    createdWorkspaceIds.push(createdWorkspace.body.id);

    const ownerMembers = await request<WorkspaceMemberSummary[]>(
      `/api/workspaces/${createdWorkspace.body.id}/members`,
      { headers: authHeader(owner.session.accessToken) },
    );
    const ownerMember = ownerMembers.body.find((member) => member.userId === owner.session.user.id);
    expect(ownerMember?.role).toBe('owner');
    if (!ownerMember) throw new Error('Owner membership was not created.');

    const cannotRemoveLastOwner = await request(
      `/api/workspaces/${createdWorkspace.body.id}/members/${ownerMember.id}`,
      {
        method: 'DELETE',
        headers: authHeader(owner.session.accessToken),
      },
    );
    const cannotDemoteLastOwner = await request(
      `/api/workspaces/${createdWorkspace.body.id}/members/${ownerMember.id}`,
      {
        method: 'PATCH',
        headers: authHeader(owner.session.accessToken),
        json: { role: 'viewer' },
      },
    );
    expect(cannotRemoveLastOwner.response.status).toBe(409);
    expect(cannotDemoteLastOwner.response.status).toBe(409);

    const addInvitee = await request<WorkspaceMemberSummary>(
      `/api/workspaces/${createdWorkspace.body.id}/members`,
      {
        method: 'POST',
        headers: authHeader(owner.session.accessToken),
        json: { email: invitee.email },
      },
    );
    expect(addInvitee.response.status).toBe(201);
    expect(addInvitee.body.role).toBe('viewer');
    const inviteeMemberId = addInvitee.body.id;

    const inviteeWorkspace = await request<WorkspaceSummary>(
      `/api/workspaces/${createdWorkspace.body.id}`,
      {
        headers: authHeader(invitee.session.accessToken),
      },
    );
    expect(inviteeWorkspace.response.status).toBe(200);
    expect(inviteeWorkspace.body.role).toBe('viewer');

    const viewerCannotPromoteSelf = await request(
      `/api/workspaces/${createdWorkspace.body.id}/members/${inviteeMemberId}`,
      {
        method: 'PATCH',
        headers: authHeader(invitee.session.accessToken),
        json: { role: 'owner' },
      },
    );
    const viewerCannotRename = await request(`/api/workspaces/${createdWorkspace.body.id}`, {
      method: 'PATCH',
      headers: authHeader(invitee.session.accessToken),
      json: { name: '越权更新' },
    });
    const viewerCannotAdd = await request(`/api/workspaces/${createdWorkspace.body.id}/members`, {
      method: 'POST',
      headers: authHeader(invitee.session.accessToken),
      json: { email: owner.email },
    });
    expect(viewerCannotPromoteSelf.response.status).toBe(403);
    expect(viewerCannotRename.response.status).toBe(403);
    expect(viewerCannotAdd.response.status).toBe(403);

    const makeEditor = await request<WorkspaceMemberSummary>(
      `/api/workspaces/${createdWorkspace.body.id}/members/${inviteeMemberId}`,
      {
        method: 'PATCH',
        headers: authHeader(owner.session.accessToken),
        json: { role: 'editor' },
      },
    );
    expect(makeEditor.response.status).toBe(200);
    expect(makeEditor.body.role).toBe('editor');

    const editorCannotManageMembers = await request(
      `/api/workspaces/${createdWorkspace.body.id}/members`,
      {
        method: 'POST',
        headers: authHeader(invitee.session.accessToken),
        json: { email: owner.email },
      },
    );
    expect(editorCannotManageMembers.response.status).toBe(403);

    const promoteSecondOwner = await request<WorkspaceMemberSummary>(
      `/api/workspaces/${createdWorkspace.body.id}/members/${inviteeMemberId}`,
      {
        method: 'PATCH',
        headers: authHeader(owner.session.accessToken),
        json: { role: 'owner' },
      },
    );
    expect(promoteSecondOwner.response.status).toBe(200);

    const removeFormerOwner = await request(
      `/api/workspaces/${createdWorkspace.body.id}/members/${ownerMember.id}`,
      { method: 'DELETE', headers: authHeader(invitee.session.accessToken) },
    );
    expect(removeFormerOwner.response.status).toBe(204);
  });

  it('requires an Authorization bearer token on /me and keeps health public', async () => {
    const health = await request<{ status: string }>('/api/health');
    const readiness = await request<{
      status: string;
      dependencies: { postgres: boolean; redis: boolean };
    }>('/api/health/ready');
    const me = await request('/api/auth/me');
    expect(health.response.status).toBe(200);
    expect(health.body.status).toBe('ok');
    expect(readiness.response.status).toBe(200);
    expect(readiness.body).toEqual({ status: 'ok', dependencies: { postgres: true, redis: true } });
    expect(me.response.status).toBe(401);
  });

  it('persists applications and workflow drafts, enforces workspace roles, and protects archive history', async () => {
    const owner = await registerUser('content-owner');
    const viewer = await registerUser('content-viewer');
    const auth = authHeader(owner.session.accessToken);
    const base = `/api/workspaces/${owner.workspace.id}`;

    const createdApplication = await request<{
      id: string;
      name: string;
      description: string | null;
    }>(`${base}/applications`, {
      method: 'POST',
      headers: auth,
      json: { name: '内容平台', description: '应用管理集成验证' },
    });
    expect(createdApplication.response.status).toBe(201);
    expect(createdApplication.body.name).toBe('内容平台');
    expect(createdApplication.body).not.toHaveProperty('nameKey');
    const duplicateApplication = await request(`${base}/applications`, {
      method: 'POST',
      headers: auth,
      json: { name: ' 内容平台 ', description: '' },
    });
    expect(duplicateApplication.response.status).toBe(409);

    const appList = await request<{
      items: Array<{ id: string; workflowCount: number }>;
      total: number;
    }>(`${base}/applications?search=%E5%86%85%E5%AE%B9&page=1&pageSize=1`, { headers: auth });
    expect(appList.response.status).toBe(200);
    expect(appList.body.total).toBe(1);
    expect(appList.body.items[0]?.id).toBe(createdApplication.body.id);
    expect(appList.body.items[0]?.workflowCount).toBe(0);
    const ownApplication = await request<{ id: string }>(
      `${base}/applications/${createdApplication.body.id}`,
      { headers: auth },
    );
    expect(ownApplication.response.status).toBe(200);
    expect(ownApplication.body.id).toBe(createdApplication.body.id);
    const appUpdate = await request(`${base}/applications/${createdApplication.body.id}`, {
      method: 'PATCH',
      headers: auth,
      json: { name: '内容工作台', description: '已更新' },
    });
    expect(appUpdate.response.status).toBe(200);

    const foreignApp = await request(
      `/api/workspaces/${viewer.workspace.id}/applications/${createdApplication.body.id}`,
      {
        headers: authHeader(viewer.session.accessToken),
      },
    );
    expect(foreignApp.response.status).toBe(404);
    const forbiddenWorkspace = await request(`/api/workspaces/${owner.workspace.id}/applications`, {
      headers: authHeader(viewer.session.accessToken),
    });
    expect(forbiddenWorkspace.response.status).toBe(403);
    const foreignWorkflow = await request(
      `/api/workspaces/${viewer.workspace.id}/workflows/00000000-0000-4000-8000-000000000001`,
      {
        headers: authHeader(viewer.session.accessToken),
      },
    );
    expect(foreignWorkflow.response.status).toBe(404);
    const forgedParent = await request(
      `/api/workspaces/${viewer.workspace.id}/applications/${createdApplication.body.id}/workflows`,
      {
        method: 'POST',
        headers: authHeader(viewer.session.accessToken),
        json: { name: '伪造父级' },
      },
    );
    expect(forgedParent.response.status).toBe(404);
    const invalidWorkflowId = await request(
      `/api/workspaces/${owner.workspace.id}/workflows/not-a-uuid`,
      { headers: auth },
    );
    expect(invalidWorkflowId.response.status).toBe(400);

    const createdWorkflow = await request<{
      id: string;
      draftRevision: number;
      draftDefinition: { workflowId: string };
    }>(`${base}/applications/${createdApplication.body.id}/workflows`, {
      method: 'POST',
      headers: auth,
      json: { name: '入门流程', description: '初始草稿' },
    });
    expect(createdWorkflow.response.status).toBe(201);
    expect(createdWorkflow.body.draftRevision).toBe(1);
    expect(createdWorkflow.body.draftDefinition.workflowId).toBe(createdWorkflow.body.id);
    const workflowList = await request<{
      total: number;
      items: Array<{ applicationId: string; status: string }>;
    }>(
      `${base}/workflows?search=${encodeURIComponent('入门')}&status=draft&applicationId=${createdApplication.body.id}&page=1&pageSize=1`,
      { headers: auth },
    );
    expect(workflowList.response.status).toBe(200);
    expect(workflowList.body.total).toBe(1);
    expect(workflowList.body.items[0]?.applicationId).toBe(createdApplication.body.id);
    const actualForeignWorkflow = await request(
      `/api/workspaces/${viewer.workspace.id}/workflows/${createdWorkflow.body.id}`,
      {
        headers: authHeader(viewer.session.accessToken),
      },
    );
    expect(actualForeignWorkflow.response.status).toBe(404);

    const draftPath = `${base}/workflows/${createdWorkflow.body.id}/draft`;
    const originalDraft = await request<{
      revision: number;
      definition: Record<string, unknown>;
      layout: Record<string, unknown>;
    }>(draftPath, { headers: auth });
    expect(originalDraft.response.status).toBe(200);
    const changedDefinition = {
      ...originalDraft.body.definition,
      nodes: [
        { id: 'start-1', type: 'core.start', definitionVersion: 1, config: { label: '开始' } },
      ],
    };
    const changedLayout = {
      layoutVersion: 1,
      positions: { 'start-1': { x: 80, y: 120 } },
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    const competingDefinition = {
      ...originalDraft.body.definition,
      nodes: [
        {
          id: 'start-2',
          type: 'core.start',
          definitionVersion: 1,
          config: { label: '另一个标签页' },
        },
      ],
    };
    const competingLayout = {
      layoutVersion: 1,
      positions: { 'start-2': { x: 180, y: 220 } },
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    const competingWrites = await Promise.all([
      request<{ revision: number; definition: { nodes: unknown[] } }>(draftPath, {
        method: 'PUT',
        headers: auth,
        json: { expectedRevision: 1, definition: changedDefinition, layout: changedLayout },
      }),
      request<{ revision: number; definition: { nodes: unknown[] } }>(draftPath, {
        method: 'PUT',
        headers: auth,
        json: { expectedRevision: 1, definition: competingDefinition, layout: competingLayout },
      }),
    ]);
    const savedDraft = competingWrites.find((item) => item.response.status === 200);
    const conflictedDraft = competingWrites.find((item) => item.response.status === 409);
    expect(savedDraft).toBeDefined();
    expect(conflictedDraft).toBeDefined();
    expect(savedDraft?.body.revision).toBe(2);
    expect(savedDraft?.body.definition.nodes).toHaveLength(1);
    const conflictBody = (conflictedDraft?.body ?? {}) as {
      code?: string;
      currentRevision?: number;
    };
    expect(conflictBody.code).toBe('DRAFT_REVISION_CONFLICT');
    expect(conflictBody.currentRevision).toBe(2);
    const restoredDraft = await request<{
      revision: number;
      layout: { positions: Record<string, unknown> };
    }>(draftPath, { headers: auth });
    expect(restoredDraft.response.status).toBe(200);
    expect(restoredDraft.body.revision).toBe(2);
    expect(restoredDraft.body.layout.positions).toHaveProperty('start-1');
    const staleDraft = await request<{ code: string; currentRevision: number }>(draftPath, {
      method: 'PUT',
      headers: auth,
      json: { expectedRevision: 1, definition: changedDefinition, layout: changedLayout },
    });
    expect(staleDraft.response.status).toBe(409);
    expect(staleDraft.body.code).toBe('DRAFT_REVISION_CONFLICT');
    expect(staleDraft.body.currentRevision).toBe(2);
    const invalidDraft = await request(draftPath, {
      method: 'PUT',
      headers: auth,
      json: { expectedRevision: 2, definition: { schemaVersion: '9.0' }, layout: changedLayout },
    });
    expect(invalidDraft.response.status).toBe(422);

    const copied = await request<{
      id: string;
      draftRevision: number;
      draftDefinition: { workflowId: string; nodes: unknown[] };
    }>(`${base}/workflows/${createdWorkflow.body.id}/copy`, {
      method: 'POST',
      headers: auth,
      json: { name: '入门流程副本' },
    });
    expect(copied.response.status).toBe(201);
    expect(copied.body.id).not.toBe(createdWorkflow.body.id);
    expect(copied.body.draftDefinition.workflowId).toBe(copied.body.id);
    expect(copied.body.draftRevision).toBe(1);
    expect(copied.body.draftDefinition.nodes).toHaveLength(1);
    const copyDraft = await request<{
      revision: number;
      definition: Record<string, unknown>;
      layout: Record<string, unknown>;
    }>(`${base}/workflows/${copied.body.id}/draft`, { headers: auth });
    const independentCopy = await request(`${base}/workflows/${copied.body.id}/draft`, {
      method: 'PUT',
      headers: auth,
      json: {
        expectedRevision: 1,
        definition: { ...copyDraft.body.definition, nodes: [] },
        layout: copyDraft.body.layout,
      },
    });
    expect(independentCopy.response.status).toBe(200);
    const originalAfterCopyEdit = await request<{ definition: { nodes: unknown[] } }>(draftPath, {
      headers: auth,
    });
    expect(originalAfterCopyEdit.body.definition.nodes).toHaveLength(1);

    const addViewer = await request<WorkspaceMemberSummary>(`${base}/members`, {
      method: 'POST',
      headers: auth,
      json: { email: viewer.email },
    });
    expect(addViewer.response.status).toBe(201);
    const viewerAuth = authHeader(viewer.session.accessToken);
    const viewerRead = await request(`${base}/workflows/${createdWorkflow.body.id}`, {
      headers: viewerAuth,
    });
    const viewerWrite = await request(`${base}/workflows/${createdWorkflow.body.id}`, {
      method: 'PATCH',
      headers: viewerAuth,
      json: { name: '越权名称' },
    });
    const viewerCreate = await request(`${base}/applications`, {
      method: 'POST',
      headers: viewerAuth,
      json: { name: '越权应用' },
    });
    expect(viewerRead.response.status).toBe(200);
    expect(viewerWrite.response.status).toBe(403);
    expect(viewerCreate.response.status).toBe(403);
    expect(addViewer.body.role).toBe('viewer');

    const editorMember = await request<WorkspaceMemberSummary>(
      `${base}/members/${addViewer.body.id}`,
      {
        method: 'PATCH',
        headers: auth,
        json: { role: 'editor' },
      },
    );
    expect(editorMember.response.status).toBe(200);
    const editorCreated = await request(`${base}/applications`, {
      method: 'POST',
      headers: viewerAuth,
      json: { name: '编辑者应用' },
    });
    expect(editorCreated.response.status).toBe(201);
    const editorUpdate = await request(`${base}/workflows/${createdWorkflow.body.id}`, {
      method: 'PATCH',
      headers: viewerAuth,
      json: { name: '编辑者修改的流程', description: '由编辑者更新' },
    });
    expect(editorUpdate.response.status).toBe(200);
    expect((editorUpdate.body as { description: string }).description).toBe('由编辑者更新');

    const summary = await request<{
      applicationCount: number;
      workflowCount: number;
      recentWorkflows: unknown[];
    }>(`${base}/summary`, { headers: auth });
    expect(summary.body.applicationCount).toBeGreaterThanOrEqual(1);
    expect(summary.body.workflowCount).toBeGreaterThanOrEqual(2);
    expect(summary.body.recentWorkflows.length).toBeGreaterThan(0);

    const cannotArchiveWithWorkflows = await request(
      `${base}/applications/${createdApplication.body.id}/archive`,
      { method: 'POST', headers: auth },
    );
    expect(cannotArchiveWithWorkflows.response.status).toBe(409);
    for (const id of [createdWorkflow.body.id, copied.body.id]) {
      const archiveWorkflow = await request(`${base}/workflows/${id}/archive`, {
        method: 'POST',
        headers: auth,
      });
      expect(archiveWorkflow.response.status).toBe(201);
      expect((archiveWorkflow.body as { status: string }).status).toBe('archived');
    }
    const activeWorkflows = await request<{ total: number }>(
      `${base}/applications/${createdApplication.body.id}/workflows?status=active`,
      { headers: auth },
    );
    expect(activeWorkflows.response.status).toBe(200);
    expect(activeWorkflows.body.total).toBe(0);

    const restoredWorkflow = await request<{ status: string }>(
      `${base}/workflows/${createdWorkflow.body.id}/restore`,
      { method: 'POST', headers: auth },
    );
    expect(restoredWorkflow.response.status).toBe(201);
    expect(restoredWorkflow.body.status).toBe('draft');
    const activeAfterRestore = await request<{ total: number }>(
      `${base}/applications/${createdApplication.body.id}/workflows?status=active`,
      { headers: auth },
    );
    expect(activeAfterRestore.body.total).toBe(1);
    const rearchivedWorkflow = await request(
      `${base}/workflows/${createdWorkflow.body.id}/archive`,
      {
        method: 'POST',
        headers: auth,
      },
    );
    expect(rearchivedWorkflow.response.status).toBe(201);

    const archiveApplication = await request(
      `${base}/applications/${createdApplication.body.id}/archive`,
      { method: 'POST', headers: auth },
    );
    expect(archiveApplication.response.status).toBe(201);
    expect((archiveApplication.body as { archivedAt: string | null }).archivedAt).not.toBeNull();
    const retainedWorkflows = await request<{ total: number; items: Array<{ status: string }> }>(
      `${base}/applications/${createdApplication.body.id}/workflows?status=archived`,
      { headers: auth },
    );
    expect(retainedWorkflows.response.status).toBe(200);
    expect(retainedWorkflows.body.total).toBe(2);
    expect(retainedWorkflows.body.items.every((workflow) => workflow.status === 'archived')).toBe(
      true,
    );
    const retainedWorkflowDetail = await request(`${base}/workflows/${createdWorkflow.body.id}`, {
      headers: auth,
    });
    expect(retainedWorkflowDetail.response.status).toBe(200);
  });
});
