import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ModelProfilesController } from './model-profiles.controller.js';
import { ModelProfilesService } from './model-profiles.service.js';

@Module({
  imports: [WorkspacesModule],
  controllers: [ModelProfilesController],
  providers: [ModelProfilesService],
  exports: [ModelProfilesService],
})
export class ModelProfilesModule {}
