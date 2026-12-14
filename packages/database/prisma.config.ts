import { resolve } from 'node:path';
import { config as loadDotEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

loadDotEnv({ path: resolve(process.cwd(), '../../.env') });

const directUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx scripts/seed.ts',
  },
  ...(directUrl ? { datasource: { url: directUrl } } : {}),
});
