import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { createRunProducer, runQueueSettings } from '@agentflow/run-queue';
import { runEventChannel } from '@agentflow/event-protocol';

@Injectable()
export class RunProducer implements OnModuleDestroy {
  private readonly logger = new Logger(RunProducer.name);
  private queue?: ReturnType<typeof createRunProducer>;

  notify(runId: string): void {
    try {
      const settings = runQueueSettings();
      this.queue ??= createRunProducer(settings, () => undefined);
      void this.queue.publish(runEventChannel(settings.prefix), runId).catch(() => undefined);
    } catch {
      // Active subscriptions also poll PostgreSQL.
    }
  }

  async enqueue(runId: string): Promise<void> {
    this.notify(runId);
    try {
      const settings = runQueueSettings();
      this.queue ??= createRunProducer(settings, () => undefined);
      await this.queue.enqueue(runId);
    } catch {
      this.logger.warn(`Run ${runId} is waiting for dispatch recovery.`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
  }
}
