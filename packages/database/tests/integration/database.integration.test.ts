import { afterAll, describe, expect, it } from 'vitest';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { createPrismaClient, cosineDistance, getVectorExtensionVersion } from '../../src/index.js';

const databaseUrl = process.env.DB_TEST_URL;
if (!databaseUrl) throw new Error('DB_TEST_URL is required.');

const prisma = createPrismaClient(databaseUrl);
const rollback = Symbol('rollback-test-transaction');

async function inRollbackTransaction(work: (tx: Prisma.TransactionClient) => Promise<void>) {
  try {
    await prisma.$transaction(async (tx) => {
      await work(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

async function createRunFixture(tx: Prisma.TransactionClient) {
  const user = await tx.user.create({
    data: { email: `${crypto.randomUUID()}@test.agentflow.local` },
  });
  const workspace = await tx.workspace.create({
    data: { name: 'Integration', slug: `test-${crypto.randomUUID()}` },
  });
  const application = await tx.application.create({
    data: {
      workspaceId: workspace.id,
      createdById: user.id,
      name: 'Test App',
      nameKey: 'test app',
      slug: `app-${crypto.randomUUID()}`,
    },
  });
  const workflow = await tx.workflow.create({
    data: {
      workspaceId: workspace.id,
      applicationId: application.id,
      createdById: user.id,
      draftUpdatedById: user.id,
      name: `Workflow ${crypto.randomUUID()}`,
      draftSchemaVersion: '1.0',
      draftDefinition: { schemaVersion: '1.0', nodes: [], edges: [] },
      draftLayout: { nodes: [] },
    },
  });
  const version = await tx.workflowVersion.create({
    data: {
      workflowId: workflow.id,
      versionNumber: 1,
      schemaVersion: '1.0',
      definition: { schemaVersion: '1.0', nodes: [], edges: [] },
      definitionHash: 'a'.repeat(64),
      createdById: user.id,
    },
  });
  const run = await tx.workflowRun.create({
    data: {
      workspaceId: workspace.id,
      workflowId: workflow.id,
      workflowVersionId: version.id,
      createdById: user.id,
      snapshotSchemaVersion: '1.0',
      snapshotRevision: 1,
      snapshotHash: 'b'.repeat(64),
      definitionSnapshot: { schemaVersion: '1.0', nodes: [], edges: [] },
      input: { query: 'test' },
      idempotencyKey: crypto.randomUUID(),
    },
  });
  return { user, workspace, application, workflow, version, run };
}

afterAll(async () => prisma.$disconnect());

describe('PostgreSQL schema, migrations, and pgvector', () => {
  it('persists the core workspace, application, workflow, version, run, node, and event records', async () => {
    await inRollbackTransaction(async (tx) => {
      const fixture = await createRunFixture(tx);
      await tx.workspaceMember.create({
        data: { workspaceId: fixture.workspace.id, userId: fixture.user.id, role: 'owner' },
      });
      const nodeRun = await tx.nodeRun.create({
        data: { runId: fixture.run.id, nodeId: 'start-node' },
      });
      const dataset = await tx.dataset.create({
        data: {
          workspaceId: fixture.workspace.id,
          createdById: fixture.user.id,
          name: 'Integration Knowledge Base',
        },
      });
      const document = await tx.document.create({
        data: {
          workspaceId: fixture.workspace.id,
          datasetId: dataset.id,
          externalKey: crypto.randomUUID(),
          name: 'integration.txt',
          status: 'ready',
        },
      });
      const event = await tx.runEvent.create({
        data: {
          runId: fixture.run.id,
          nodeRunId: nodeRun.id,
          seq: 1,
          type: 'run.queued',
          payload: { status: 'queued' },
        },
      });
      const fetched = await tx.workflowRun.findUniqueOrThrow({
        where: { id: fixture.run.id },
        include: { workflowVersion: true, nodeRuns: true, events: true },
      });
      const fetchedDocument = await tx.document.findUniqueOrThrow({
        where: { id: document.id },
        include: { dataset: true },
      });

      expect(fetched.workflowVersion?.id).toBe(fixture.version.id);
      expect(fetched.nodeRuns).toHaveLength(1);
      expect(fetched.events[0]?.id).toBe(event.id);
      expect(fetchedDocument.dataset.id).toBe(dataset.id);
    });
  });

  it('enforces unique event sequence numbers within one run', async () => {
    await inRollbackTransaction(async (tx) => {
      const { run } = await createRunFixture(tx);
      const event = { runId: run.id, seq: 1, type: 'run.queued', payload: { status: 'queued' } };
      await tx.runEvent.create({ data: event });
      await expect(tx.runEvent.create({ data: event })).rejects.toMatchObject({ code: 'P2002' });
    });
  });

  it('persists Agent step attempts and multiple logical calls for one node', async () => {
    await inRollbackTransaction(async (tx) => {
      const { run } = await createRunFixture(tx);
      const nodeRun = await tx.nodeRun.create({
        data: { runId: run.id, nodeId: 'agent', nodeType: 'core.agent', attempt: 1 },
      });
      const secondNodeRun = await tx.nodeRun.create({
        data: { runId: run.id, nodeId: 'agent', nodeType: 'core.agent', attempt: 2 },
      });
      const firstStep = await tx.agentStep.create({
        data: {
          runId: run.id,
          nodeRunId: nodeRun.id,
          nodeId: 'agent',
          stepIndex: 0,
          attempt: 1,
          kind: 'model',
          logicalCallId: 'agent-model-0',
          input: { messages: [] },
        },
      });
      await tx.agentStep.create({
        data: {
          runId: run.id,
          nodeRunId: secondNodeRun.id,
          nodeId: 'agent',
          stepIndex: 0,
          attempt: 2,
          kind: 'model',
          logicalCallId: 'agent-model-0',
          input: { messages: [] },
        },
      });
      await tx.agentStep.update({
        where: { id: firstStep.id },
        data: { status: 'succeeded', output: { text: 'reused' }, finishedAt: new Date() },
      });
      for (const callId of ['agent-model-0', 'agent-model-2']) {
        await tx.llmCall.create({
          data: {
            runId: run.id,
            nodeId: 'agent',
            callId,
            attempt: 1,
            provider: 'mock',
            model: 'mock-model',
            requestHash: 'c'.repeat(64),
          },
        });
        await tx.httpCall.create({
          data: {
            runId: run.id,
            nodeId: 'agent',
            callId: callId.replace('model', 'tool'),
            attempt: 1,
            requestHash: 'd'.repeat(64),
            method: 'GET',
            targetOrigin: 'https://approved.example',
          },
        });
      }
      expect(await tx.agentStep.count({ where: { runId: run.id, nodeId: 'agent' } })).toBe(2);
      expect(await tx.llmCall.count({ where: { runId: run.id, nodeId: 'agent' } })).toBe(2);
      expect(await tx.httpCall.count({ where: { runId: run.id, nodeId: 'agent' } })).toBe(2);
      await expect(tx.agentStep.delete({ where: { id: firstStep.id } })).rejects.toThrow(
        /immutable/i,
      );
    });
  });

  it('keeps published WorkflowVersion snapshots immutable', async () => {
    await inRollbackTransaction(async (tx) => {
      const { version } = await createRunFixture(tx);
      await expect(
        tx.workflowVersion.update({
          where: { id: version.id },
          data: { definition: { changed: true } },
        }),
      ).rejects.toThrow(/immutable/i);
    });
  });

  it('prevents deletion of published WorkflowVersion snapshots', async () => {
    await inRollbackTransaction(async (tx) => {
      const { version } = await createRunFixture(tx);
      await expect(tx.workflowVersion.delete({ where: { id: version.id } })).rejects.toThrow(
        /immutable/i,
      );
    });
  });

  it('keeps persisted RunEvent rows append-only', async () => {
    await inRollbackTransaction(async (tx) => {
      const { run } = await createRunFixture(tx);
      const event = await tx.runEvent.create({
        data: { runId: run.id, seq: 1, type: 'run.queued', payload: { status: 'queued' } },
      });
      await expect(tx.runEvent.delete({ where: { id: event.id } })).rejects.toThrow(/append-only/i);
    });
  });

  it('prevents mutation of persisted RunEvent rows', async () => {
    await inRollbackTransaction(async (tx) => {
      const { run } = await createRunFixture(tx);
      const event = await tx.runEvent.create({
        data: { runId: run.id, seq: 1, type: 'run.queued', payload: { status: 'queued' } },
      });
      await expect(
        tx.runEvent.update({ where: { id: event.id }, data: { payload: { changed: true } } }),
      ).rejects.toThrow(/append-only/i);
    });
  });

  it('installs pgvector 0.8.7 and executes a parameterized cosine-distance query', async () => {
    await prisma.$connect();
    expect(await getVectorExtensionVersion(prisma)).toBe('0.8.7');
    expect(await cosineDistance(prisma, [1, 0], [0, 1])).toBeCloseTo(1, 6);
  });
});
