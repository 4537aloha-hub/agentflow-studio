import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@agentflow/database/client';
import type { AuthSessionResponse, WorkspaceSummary } from '@agentflow/shared-types';
import { createApiApplication } from '../../src/app-factory.js';
import { PrismaService } from '../../src/database/prisma.service.js';

const ORIGIN = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173';
const testTag = randomUUID().slice(0, 8);
const createdWorkspaceIds: string[] = [];

let app: INestApplication | undefined;
let baseUrl = '';
let prisma: PrismaClient | undefined;
let seq = 0;

interface HttpResult<T = unknown> {
  response: Response;
  body: T;
  rawText: string;
}

async function api<T = unknown>(
  path: string,
  options: RequestInit & { json?: unknown; origin?: string | null; token?: string } = {},
): Promise<HttpResult<T>> {
  const headers = new Headers(options.headers);
  const method = (options.method ?? 'GET').toUpperCase();
  if (options.origin !== undefined) {
    if (options.origin !== null) headers.set('Origin', options.origin);
  } else if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set('Origin', ORIGIN);
  }
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.json);
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
  });
  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }
  }
  return { response, body: parsed as T, rawText };
}

async function registerAccount(label: string) {
  seq += 1;
  const email = `7c-sec-${testTag}-${label}-${seq}@example.test`;
  const password = `Sec7C!Pass-${testTag}-${seq}`;
  const res = await api<AuthSessionResponse>('/api/auth/register', {
    method: 'POST',
    json: { email, displayName: `7C ${label}`, password, confirmPassword: password },
  });
  expect(res.response.status).toBe(201);
  const setCookie = res.response.headers.get('set-cookie') ?? '';
  const workspaces = await api<WorkspaceSummary[]>('/api/workspaces', {
    token: res.body.accessToken,
  });
  expect(workspaces.response.status).toBe(200);
  const workspace = workspaces.body[0]!;
  createdWorkspaceIds.push(workspace.id);
  return {
    email,
    user: res.body.user,
    token: res.body.accessToken,
    workspace,
    setCookie,
  };
}

describe('7C Security Audit: Cross-Workspace IDOR, RBAC, Security Headers, CSRF & Secret Redaction', () => {
  let victim!: Awaited<ReturnType<typeof registerAccount>>;
  let attacker!: Awaited<ReturnType<typeof registerAccount>>;
  let viewer!: Awaited<ReturnType<typeof registerAccount>>;

  let victimAppId = '';
  let victimWorkflowId = '';
  let victimVersionId = '';
  let victimRunId = '';
  let victimDatasetId = '';
  let victimProfileId = '';
  let victimPublishedSlug = '';
  const secretApiKey = `sk-7c-super-secret-key-${testTag}-do-not-leak`;

  beforeAll(async () => {
    app = await createApiApplication({ logger: false });
    await app.init();
    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as Server;
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
    prisma = app.get(PrismaService).client;

    victim = await registerAccount('victim-owner');
    attacker = await registerAccount('outsider-attacker');
    viewer = await registerAccount('victim-viewer');

    // Add viewer as read-only member to victim's workspace
    const addMember = await api(`/api/workspaces/${victim.workspace.id}/members`, {
      method: 'POST',
      token: victim.token,
      json: { email: viewer.email },
    });
    expect(addMember.response.status).toBe(201);

    // Seed victim resources across all sensitive domains
    const appRes = await api<{ id: string }>(
      `/api/workspaces/${victim.workspace.id}/applications`,
      {
        method: 'POST',
        token: victim.token,
        json: { name: `Victim App ${testTag}` },
      },
    );
    expect(appRes.response.status).toBe(201);
    victimAppId = appRes.body.id;

    const wfRes = await api<{ id: string }>(
      `/api/workspaces/${victim.workspace.id}/applications/${victimAppId}/workflows`,
      {
        method: 'POST',
        token: victim.token,
        json: { name: `Victim Workflow ${testTag}` },
      },
    );
    expect(wfRes.response.status).toBe(201);
    victimWorkflowId = wfRes.body.id;

    const definition = {
      schemaVersion: '1.0',
      workflowId: victimWorkflowId,
      inputs: {
        type: 'object',
        properties: { q: { type: 'string', title: 'Q' } },
        required: ['q'],
        additionalProperties: false,
      },
      outputs: { type: 'object', properties: {}, required: [], additionalProperties: true },
      nodes: [
        {
          id: 'start',
          type: 'core.start',
          definitionVersion: 1,
          config: { name: 'Start', summary: '' },
        },
        {
          id: 'end',
          type: 'core.end',
          definitionVersion: 1,
          config: { name: 'End', summary: '', resultTemplate: '{{start.output.q}}' },
        },
      ],
      edges: [
        { id: 'e1', source: 'start', sourcePort: 'output', target: 'end', targetPort: 'input' },
      ],
      settings: { timeoutMs: 30_000, maxSteps: 10 },
    };
    const layout = {
      layoutVersion: 1,
      viewport: { x: 0, y: 0, zoom: 1 },
      positions: { start: { x: 0, y: 0 }, end: { x: 240, y: 0 } },
    };

    const saveDraft = await api(
      `/api/workspaces/${victim.workspace.id}/workflows/${victimWorkflowId}/draft`,
      {
        method: 'PUT',
        token: victim.token,
        json: { expectedRevision: 1, definition, layout },
      },
    );
    expect(saveDraft.response.status).toBe(200);

    const publishRes = await api<{ id: string }>(
      `/api/workspaces/${victim.workspace.id}/workflows/${victimWorkflowId}/publish`,
      {
        method: 'POST',
        token: victim.token,
        json: { expectedRevision: 2 },
      },
    );
    expect(publishRes.response.status).toBe(201);
    victimVersionId = publishRes.body.id;

    const runRes = await api<{ runId: string }>(
      `/api/workspaces/${victim.workspace.id}/workflows/${victimWorkflowId}/runs`,
      {
        method: 'POST',
        token: victim.token,
        headers: { 'Idempotency-Key': `sec-run-${testTag}` },
        json: { draftRevision: 2, input: { q: 'confidential-payload' } },
      },
    );
    expect(runRes.response.status).toBe(202);
    victimRunId = runRes.body.runId;

    const dsRes = await api<{ id: string }>(`/api/workspaces/${victim.workspace.id}/datasets`, {
      method: 'POST',
      token: victim.token,
      json: { name: `Victim KB ${testTag}` },
    });
    expect(dsRes.response.status).toBe(201);
    victimDatasetId = dsRes.body.id;

    const profileRes = await api<{ id: string }>(
      `/api/workspaces/${victim.workspace.id}/model-profiles`,
      {
        method: 'POST',
        token: victim.token,
        json: {
          profileKey: `sec-profile-${testTag}`,
          name: 'Confidential Provider',
          provider: 'openai_compatible',
          model: 'gpt-4o-mini',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: secretApiKey,
        },
      },
    );
    expect(profileRes.response.status).toBe(201);
    expect(profileRes.rawText).not.toContain(secretApiKey);
    victimProfileId = profileRes.body.id;

    victimPublishedSlug = `sec-private-${testTag}`;
    const pubAppRes = await api(
      `/api/workspaces/${victim.workspace.id}/workflows/${victimWorkflowId}/published-app`,
      {
        method: 'PUT',
        token: victim.token,
        json: {
          workflowVersionId: victimVersionId,
          name: `Victim Private WebApp ${testTag}`,
          slug: victimPublishedSlug,
          uiMode: 'form',
          accessMode: 'private',
        },
      },
    );
    expect(pubAppRes.response.status).toBe(200);
  });

  afterAll(async () => {
    try {
      if (prisma && createdWorkspaceIds.length) {
        await prisma.publishedApp.deleteMany({
          where: { workspaceId: { in: createdWorkspaceIds } },
        });
        await prisma.dataset.deleteMany({
          where: { workspaceId: { in: createdWorkspaceIds } },
        });
        await prisma.modelProfile.deleteMany({
          where: { workspaceId: { in: createdWorkspaceIds } },
        });
      }
    } finally {
      if (app) await app.close();
    }
  });

  it('blocks an outsider account from accessing or mutating any resource in another workspace', async () => {
    const wid = victim.workspace.id;
    const directAttempts: Array<{ method: string; path: string; json?: unknown }> = [
      { method: 'GET', path: `/api/workspaces/${wid}` },
      { method: 'GET', path: `/api/workspaces/${wid}/members` },
      { method: 'POST', path: `/api/workspaces/${wid}/members`, json: { email: attacker.email } },
      { method: 'GET', path: `/api/workspaces/${wid}/applications` },
      { method: 'GET', path: `/api/workspaces/${wid}/applications/${victimAppId}` },
      { method: 'GET', path: `/api/workspaces/${wid}/workflows` },
      { method: 'GET', path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}` },
      { method: 'GET', path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/draft` },
      { method: 'GET', path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/versions` },
      { method: 'GET', path: `/api/workspaces/${wid}/runs` },
      { method: 'GET', path: `/api/workspaces/${wid}/runs/${victimRunId}` },
      { method: 'GET', path: `/api/workspaces/${wid}/runs/${victimRunId}/snapshot` },
      { method: 'GET', path: `/api/workspaces/${wid}/runs/${victimRunId}/events` },
      { method: 'GET', path: `/api/workspaces/${wid}/runs/${victimRunId}/stream` },
      { method: 'POST', path: `/api/workspaces/${wid}/runs/${victimRunId}/cancel` },
      { method: 'GET', path: `/api/workspaces/${wid}/approvals` },
      { method: 'GET', path: `/api/workspaces/${wid}/datasets` },
      { method: 'GET', path: `/api/workspaces/${wid}/datasets/${victimDatasetId}` },
      { method: 'DELETE', path: `/api/workspaces/${wid}/datasets/${victimDatasetId}` },
      { method: 'GET', path: `/api/workspaces/${wid}/model-profiles` },
      { method: 'POST', path: `/api/workspaces/${wid}/model-profiles/${victimProfileId}/test` },
      { method: 'DELETE', path: `/api/workspaces/${wid}/model-profiles/${victimProfileId}` },
      { method: 'GET', path: `/api/workspaces/${wid}/mcp/overview` },
      { method: 'GET', path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/published-app` },
      {
        method: 'POST',
        path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/published-app/tokens`,
        json: { name: 'stolen-token' },
      },
      {
        method: 'GET',
        path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/published-app/audit-logs`,
      },
      { method: 'GET', path: `/api/workspaces/${wid}/analytics/overview` },
      { method: 'GET', path: `/api/workspaces/${wid}/agent/conversations` },
    ];

    for (const attempt of directAttempts) {
      const res = await api(attempt.path, {
        method: attempt.method,
        token: attacker.token,
        ...(attempt.json !== undefined ? { json: attempt.json } : {}),
      });
      expect(
        [403, 404].includes(res.response.status),
        `Expected 403/404 for ${attempt.method} ${attempt.path}, got ${res.response.status}`,
      ).toBe(true);
      expect(res.rawText).not.toContain('confidential-payload');
      expect(res.rawText).not.toContain(secretApiKey);
    }

    // Outsider calling victim's private published WebApp must receive 403
    const privInvoke = await api(`/api/published-apps/${victimPublishedSlug}/runs`, {
      method: 'POST',
      token: attacker.token,
      json: { input: { q: 'hijack' } },
    });
    expect(privInvoke.response.status).toBe(403);
  });

  it('blocks parameter-tampered IDOR where attacker supplies own workspaceId with victim resource IDs', async () => {
    const ownWid = attacker.workspace.id;
    const tamperedAttempts: Array<{ method: string; path: string; json?: unknown }> = [
      { method: 'GET', path: `/api/workspaces/${ownWid}/applications/${victimAppId}` },
      { method: 'GET', path: `/api/workspaces/${ownWid}/workflows/${victimWorkflowId}` },
      { method: 'GET', path: `/api/workspaces/${ownWid}/workflows/${victimWorkflowId}/draft` },
      { method: 'GET', path: `/api/workspaces/${ownWid}/workflows/${victimWorkflowId}/versions` },
      { method: 'GET', path: `/api/workspaces/${ownWid}/runs/${victimRunId}` },
      { method: 'GET', path: `/api/workspaces/${ownWid}/runs/${victimRunId}/snapshot` },
      { method: 'POST', path: `/api/workspaces/${ownWid}/runs/${victimRunId}/cancel` },
      { method: 'GET', path: `/api/workspaces/${ownWid}/datasets/${victimDatasetId}` },
      { method: 'DELETE', path: `/api/workspaces/${ownWid}/datasets/${victimDatasetId}` },
      { method: 'POST', path: `/api/workspaces/${ownWid}/model-profiles/${victimProfileId}/test` },
      { method: 'DELETE', path: `/api/workspaces/${ownWid}/model-profiles/${victimProfileId}` },
      {
        method: 'GET',
        path: `/api/workspaces/${ownWid}/workflows/${victimWorkflowId}/published-app`,
      },
    ];

    for (const attempt of tamperedAttempts) {
      const res = await api(attempt.path, {
        method: attempt.method,
        token: attacker.token,
        ...(attempt.json !== undefined ? { json: attempt.json } : {}),
      });
      expect(
        [403, 404].includes(res.response.status),
        `Expected 403/404 for tampered IDOR ${attempt.method} ${attempt.path}, got ${res.response.status}`,
      ).toBe(true);
    }

    // Confirm victim dataset and model profile remain intact
    const dsVerify = await api(
      `/api/workspaces/${victim.workspace.id}/datasets/${victimDatasetId}`,
      {
        token: victim.token,
      },
    );
    expect(dsVerify.response.status).toBe(200);
  });

  it('prevents workspace viewer from privilege escalation on mutating endpoints', async () => {
    const wid = victim.workspace.id;
    const viewerMutations: Array<{ method: string; path: string; json?: unknown }> = [
      { method: 'POST', path: `/api/workspaces/${wid}/members`, json: { email: attacker.email } },
      { method: 'POST', path: `/api/workspaces/${wid}/applications`, json: { name: 'Illegal' } },
      {
        method: 'POST',
        path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/publish`,
        json: { expectedRevision: 2 },
      },
      {
        method: 'POST',
        path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/runs`,
        json: { draftRevision: 2, input: { q: 'viewer-run' } },
      },
      { method: 'POST', path: `/api/workspaces/${wid}/runs/${victimRunId}/cancel` },
      { method: 'POST', path: `/api/workspaces/${wid}/datasets`, json: { name: 'Illegal KB' } },
      {
        method: 'POST',
        path: `/api/workspaces/${wid}/model-profiles`,
        json: {
          profileKey: 'viewer-model',
          name: 'Viewer Model',
          provider: 'mock',
          model: 'mock-v1',
        },
      },
      {
        method: 'POST',
        path: `/api/workspaces/${wid}/workflows/${victimWorkflowId}/published-app/tokens`,
        json: { name: 'viewer-token' },
      },
    ];

    for (const attempt of viewerMutations) {
      const res = await api(attempt.path, {
        method: attempt.method,
        token: viewer.token,
        ...(attempt.json !== undefined ? { json: attempt.json } : {}),
      });
      expect(
        res.response.status,
        `Viewer mutation ${attempt.method} ${attempt.path} must return 403`,
      ).toBe(403);
    }
  });

  it('enforces hardened security headers, cookie flags, CSRF origin guard, SSRF block, and zero secret echo', async () => {
    // 1. Security headers + no-store on authenticated response
    const profileList = await api(`/api/workspaces/${victim.workspace.id}/model-profiles`, {
      token: victim.token,
    });
    expect(profileList.response.status).toBe(200);
    expect(profileList.response.headers.get('x-powered-by')).toBeNull();
    expect(profileList.response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(profileList.response.headers.get('x-frame-options')).toBe('DENY');
    expect(profileList.response.headers.get('referrer-policy')).toBe(
      'strict-origin-when-cross-origin',
    );
    expect(profileList.response.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    );
    expect(profileList.response.headers.get('permissions-policy')).toContain('camera=()');
    expect(profileList.response.headers.get('cross-origin-resource-policy')).toBe('same-site');
    expect(profileList.response.headers.get('cache-control')).toBe('no-store');
    expect(profileList.rawText).not.toContain(secretApiKey);

    // 2. Refresh cookie flags (strict CSRF protection)
    expect(victim.setCookie).toContain('HttpOnly');
    expect(victim.setCookie).toContain('SameSite=Strict');
    expect(victim.setCookie).toContain('Path=/api/auth');

    // 3. Cross-origin CSRF attempt rejected with 403 ORIGIN_NOT_ALLOWED
    const csrfAttempt = await api<{ code: string }>(
      `/api/workspaces/${victim.workspace.id}/applications`,
      {
        method: 'POST',
        token: victim.token,
        origin: 'https://evil-csrf.example',
        json: { name: 'CSRF App' },
      },
    );
    expect(csrfAttempt.response.status).toBe(403);
    expect(csrfAttempt.body.code).toBe('ORIGIN_NOT_ALLOWED');

    // 4. Model profile SSRF link-local metadata URL rejected with 400
    const ssrfAttempt = await api(`/api/workspaces/${victim.workspace.id}/model-profiles`, {
      method: 'POST',
      token: victim.token,
      json: {
        profileKey: `ssrf-${testTag}`,
        name: 'Metadata SSRF',
        provider: 'openai_compatible',
        model: 'gpt-4o-mini',
        baseUrl: 'http://169.254.169.254/latest/meta-data',
        apiKey: 'sk-test-ssrf',
      },
    });
    expect([400, 422]).toContain(ssrfAttempt.response.status);
  });

  it('soft-deletes workflows within the workspace while hiding routes and preserving history', async () => {
    const wid = victim.workspace.id;
    const path = `/api/workspaces/${wid}/workflows/${victimWorkflowId}`;

    const viewerDelete = await api(path, { method: 'DELETE', token: viewer.token });
    expect(viewerDelete.response.status).toBe(403);

    const deleted = await api<{ id: string; deletedAt: string }>(path, {
      method: 'DELETE',
      token: victim.token,
    });
    expect(deleted.response.status).toBe(200);
    expect(deleted.body.id).toBe(victimWorkflowId);
    expect(new Date(deleted.body.deletedAt).getTime()).not.toBeNaN();

    const duplicateDelete = await api<{ code: string; message: string }>(path, {
      method: 'DELETE',
      token: victim.token,
    });
    expect(duplicateDelete.response.status).toBe(404);
    expect(duplicateDelete.body).toMatchObject({
      code: 'WORKFLOW_NOT_FOUND',
      message: '工作流不存在或已删除。',
    });

    const [list, detail, draft, versions, history, runCreate, copy, archive, restore, publish] =
      await Promise.all([
        api<{ items: Array<{ id: string }>; total: number }>(
          `/api/workspaces/${wid}/workflows?status=all&search=${encodeURIComponent(`Victim Workflow ${testTag}`)}`,
          { token: victim.token },
        ),
        api(path, { token: victim.token }),
        api(`${path}/draft`, { token: victim.token }),
        api(`${path}/versions`, { token: victim.token }),
        api(`${path}/runs`, { token: victim.token }),
        api(`${path}/runs`, {
          method: 'POST',
          token: victim.token,
          json: { draftRevision: 2, input: { q: 'after-delete' } },
        }),
        api(`${path}/copy`, {
          method: 'POST',
          token: victim.token,
          json: { name: `Deleted copy ${testTag}` },
        }),
        api(`${path}/archive`, { method: 'POST', token: victim.token }),
        api(`${path}/restore`, { method: 'POST', token: victim.token }),
        api(`${path}/publish`, {
          method: 'POST',
          token: victim.token,
          json: { expectedRevision: 2 },
        }),
      ]);

    expect(list.response.status).toBe(200);
    expect(list.body.items).toHaveLength(0);
    expect(list.body.total).toBe(0);
    for (const response of [
      detail,
      draft,
      versions,
      history,
      runCreate,
      copy,
      archive,
      restore,
      publish,
    ]) {
      expect(response.response.status).toBe(404);
      expect((response.body as { code?: string }).code).toBe('WORKFLOW_NOT_FOUND');
    }

    const persistedWorkflow = await prisma!.workflow.findUnique({
      where: { id: victimWorkflowId },
      select: { deletedAt: true, status: true },
    });
    expect(persistedWorkflow?.deletedAt).not.toBeNull();
    expect(persistedWorkflow?.status).toBe('published');
    expect(await prisma!.workflowVersion.count({ where: { workflowId: victimWorkflowId } })).toBe(
      1,
    );
    expect(await prisma!.workflowRun.count({ where: { id: victimRunId } })).toBe(1);
  });

  it('soft-deletes knowledge bases only when no active workflow references them', async () => {
    const wid = victim.workspace.id;
    const datasetPath = `/api/workspaces/${wid}/datasets/${victimDatasetId}`;

    const viewerDelete = await api(datasetPath, { method: 'DELETE', token: viewer.token });
    expect(viewerDelete.response.status).toBe(403);

    await prisma!.workflow.update({
      where: { id: victimWorkflowId },
      data: {
        deletedAt: null,
        draftDefinition: {
          schemaVersion: '1.0',
          workflowId: victimWorkflowId,
          inputs: {
            type: 'object',
            properties: { q: { type: 'string' } },
            required: ['q'],
            additionalProperties: false,
          },
          outputs: {
            type: 'object',
            properties: {},
            required: [],
            additionalProperties: true,
          },
          nodes: [
            {
              id: 'start',
              type: 'core.start',
              definitionVersion: 1,
              config: { name: 'Start', summary: '' },
            },
            {
              id: 'kb',
              type: 'core.knowledge_retrieval',
              definitionVersion: 1,
              config: {
                name: 'Knowledge Retrieval',
                summary: '',
                knowledgeBaseId: victimDatasetId,
                query: '{{start.output.q}}',
                topK: 3,
              },
            },
            {
              id: 'end',
              type: 'core.end',
              definitionVersion: 1,
              config: { name: 'End', summary: '', resultTemplate: '{{start.output.q}}' },
            },
          ],
          edges: [
            { id: 'e1', source: 'start', sourcePort: 'output', target: 'kb', targetPort: 'input' },
            { id: 'e2', source: 'kb', sourcePort: 'output', target: 'end', targetPort: 'input' },
          ],
          settings: { timeoutMs: 30_000, maxSteps: 10 },
        },
      },
    });

    const referenced = await api<{
      code: string;
      message: string;
      refCount: number;
      references: Array<{ id: string; name: string }>;
    }>(datasetPath, { method: 'DELETE', token: victim.token });
    expect(referenced.response.status).toBe(409);
    expect(referenced.body.code).toBe('DATASET_REFERENCED_BY_WORKFLOWS');
    expect(referenced.body.refCount).toBeGreaterThanOrEqual(1);
    expect(referenced.body.references.some((item) => item.id === victimWorkflowId)).toBe(true);

    await prisma!.workflow.update({
      where: { id: victimWorkflowId },
      data: {
        draftDefinition: {
          schemaVersion: '1.0',
          workflowId: victimWorkflowId,
          inputs: {
            type: 'object',
            properties: { q: { type: 'string' } },
            required: ['q'],
            additionalProperties: false,
          },
          outputs: {
            type: 'object',
            properties: {},
            required: [],
            additionalProperties: true,
          },
          nodes: [
            {
              id: 'start',
              type: 'core.start',
              definitionVersion: 1,
              config: { name: 'Start', summary: '' },
            },
            {
              id: 'end',
              type: 'core.end',
              definitionVersion: 1,
              config: { name: 'End', summary: '', resultTemplate: '{{start.output.q}}' },
            },
          ],
          edges: [
            { id: 'e1', source: 'start', sourcePort: 'output', target: 'end', targetPort: 'input' },
          ],
        },
      },
    });

    const deleted = await api<{ id: string; deletedAt: string }>(datasetPath, {
      method: 'DELETE',
      token: victim.token,
    });
    expect(deleted.response.status).toBe(200);
    expect(deleted.body.id).toBe(victimDatasetId);

    const duplicate = await api<{ code: string; message: string }>(datasetPath, {
      method: 'DELETE',
      token: victim.token,
    });
    expect(duplicate.response.status).toBe(404);
    expect(duplicate.body).toMatchObject({
      code: 'DATASET_NOT_FOUND',
      message: '知识库不存在或已删除。',
    });

    const persisted = await prisma!.dataset.findUnique({
      where: { id: victimDatasetId },
      select: { deletedAt: true },
    });
    expect(persisted?.deletedAt).not.toBeNull();
  });
});
