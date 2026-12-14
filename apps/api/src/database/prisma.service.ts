import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createPrismaClient, type PrismaClient } from '@agentflow/database';

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly prisma: PrismaClient | undefined;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      this.logger.warn('DATABASE_URL is not configured; database readiness is false.');
      return;
    }

    try {
      this.prisma = createPrismaClient(connectionString);
    } catch {
      this.logger.error('DATABASE_URL is invalid; database readiness is false.');
    }
  }

  onModuleInit(): void {
    if (!this.prisma) return;

    void this.prisma
      .$connect()
      .then(() => this.logger.log('PostgreSQL connection established.'))
      .catch(() => {
        this.logger.error(
          'PostgreSQL connection failed; check DATABASE_URL and service availability.',
        );
      });
  }

  async isReady(): Promise<boolean> {
    if (!this.prisma) return false;

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  get client(): PrismaClient {
    if (!this.prisma) {
      throw new Error('Database client is unavailable; configure DATABASE_URL first.');
    }
    return this.prisma;
  }

  async onModuleDestroy(): Promise<void> {
    await this.prisma?.$disconnect();
  }
}
