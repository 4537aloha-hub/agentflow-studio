import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { EVENT_PROTOCOL_VERSION } from '@agentflow/event-protocol';
import { WORKFLOW_SCHEMA_VERSION } from '@agentflow/workflow-schema';
import { PrismaService } from '../database/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { Public } from '../common/auth.decorators.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  @Get()
  getHealth() {
    return {
      status: 'ok',
      service: 'agentflow-api',
      workflowSchemaVersion: WORKFLOW_SCHEMA_VERSION,
      eventProtocolVersion: EVENT_PROTOCOL_VERSION,
    } as const;
  }

  @Get('ready')
  async getReadiness() {
    const [postgres, redis] = await Promise.all([this.prisma.isReady(), this.redis.isReady()]);
    const dependencies = { postgres, redis };
    if (!postgres || !redis) {
      throw new ServiceUnavailableException({ status: 'not_ready', dependencies });
    }

    return { status: 'ok', dependencies } as const;
  }
}
