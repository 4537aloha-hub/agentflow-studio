import { Global, Module } from '@nestjs/common';
import { API_ENVIRONMENT, readApiEnvironment } from './environment.js';

@Global()
@Module({
  providers: [{ provide: API_ENVIRONMENT, useFactory: readApiEnvironment }],
  exports: [API_ENVIRONMENT],
})
export class ApiConfigModule {}
