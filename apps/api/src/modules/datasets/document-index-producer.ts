import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { createDocumentIndexProducer, runQueueSettings } from '@agentflow/run-queue';

@Injectable()
export class DocumentIndexProducer implements OnModuleDestroy {
  private readonly logger = new Logger(DocumentIndexProducer.name);
  private queue?: ReturnType<typeof createDocumentIndexProducer>;

  async enqueue(indexVersionId: string): Promise<void> {
    try {
      this.queue ??= createDocumentIndexProducer(runQueueSettings(), () => undefined);
      await this.queue.enqueue(indexVersionId);
    } catch {
      this.logger.warn('Document index is waiting for Worker dispatch recovery.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
  }
}
