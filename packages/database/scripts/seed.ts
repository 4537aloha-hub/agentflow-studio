import { resolve } from 'node:path';
import { config as loadDotEnv } from 'dotenv';
import { createPrismaClient } from '../src/client.js';

loadDotEnv({ path: resolve(process.cwd(), '../../.env') });

if (process.env.NODE_ENV === 'production') {
  throw new Error('The local demo seed is disabled when NODE_ENV=production.');
}

const databaseUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('Set DATABASE_URL in the root .env before seeding.');
const parsedUrl = new URL(databaseUrl);
const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\//, ''));
const allowedSeedDatabases = new Set([
  'agentflow',
  'agentflow_test',
  'agentflow_5a_test',
  'agentflow_5b_test',
  'agentflow_e2e_test',
]);
if (
  !['localhost', '127.0.0.1', '::1'].includes(parsedUrl.hostname) ||
  !allowedSeedDatabases.has(databaseName)
) {
  throw new Error(
    'The demo seed only accepts local loopback agentflow or isolated test databases.',
  );
}

const prisma = createPrismaClient(databaseUrl);

try {
  const user = await prisma.user.upsert({
    where: { email: 'demo@agentflow.local' },
    update: {},
    create: { email: 'demo@agentflow.local', displayName: 'AgentFlow Demo' },
  });
  const workspace = await prisma.workspace.upsert({
    where: { slug: 'agentflow-demo' },
    update: {},
    create: { name: 'AgentFlow Demo', slug: 'agentflow-demo' },
  });
  await prisma.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId: workspace.id, userId: user.id } },
    update: { role: 'owner' },
    create: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
  });
  await prisma.application.upsert({
    where: { workspaceId_slug: { workspaceId: workspace.id, slug: 'demo-app' } },
    update: {},
    create: {
      workspaceId: workspace.id,
      createdById: user.id,
      name: 'Demo Application',
      nameKey: 'demo application',
      slug: 'demo-app',
      description: 'Local seed record for development and acceptance checks.',
    },
  });
  console.info(JSON.stringify({ event: 'database.seed_completed', workspaceSlug: workspace.slug }));
} finally {
  await prisma.$disconnect();
}
