import type { PrismaClient } from './generated/prisma/client.js';

export function serializeVector(values: readonly number[]): string {
  if (values.length === 0 || values.length > 16_000) {
    throw new Error('A vector must contain between 1 and 16000 dimensions.');
  }

  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error('Vector components must be finite numbers.');
  }

  return `[${values.map((value) => (Object.is(value, -0) ? '0' : String(value))).join(',')}]`;
}

export async function cosineDistance(
  prisma: PrismaClient,
  left: readonly number[],
  right: readonly number[],
): Promise<number> {
  if (left.length !== right.length) {
    throw new Error('Vectors must have the same number of dimensions.');
  }

  const leftVector = serializeVector(left);
  const rightVector = serializeVector(right);
  const rows = await prisma.$queryRaw<Array<{ distance: number }>>`
    SELECT ${leftVector}::vector <=> ${rightVector}::vector AS distance
  `;
  const distance = rows[0]?.distance;
  if (distance === undefined) {
    throw new Error('PostgreSQL returned no vector distance result.');
  }

  return distance;
}

export async function getVectorExtensionVersion(prisma: PrismaClient): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ version: string }>>`
    SELECT extversion AS version
    FROM pg_extension
    WHERE extname = 'vector'
  `;
  const version = rows[0]?.version;
  if (!version) {
    throw new Error('The PostgreSQL vector extension is not installed.');
  }

  return version;
}
