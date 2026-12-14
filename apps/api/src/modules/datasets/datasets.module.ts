import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { DatasetsController } from './datasets.controller.js';
import { DatasetsService } from './datasets.service.js';
import { LocalStorageProvider, STORAGE_PROVIDER } from './storage-provider.js';
import { DocumentIndexProducer } from './document-index-producer.js';

@Module({
  imports: [WorkspacesModule],
  controllers: [DatasetsController],
  providers: [
    DatasetsService,
    DocumentIndexProducer,
    LocalStorageProvider,
    { provide: STORAGE_PROVIDER, useExisting: LocalStorageProvider },
  ],
})
export class DatasetsModule {}
