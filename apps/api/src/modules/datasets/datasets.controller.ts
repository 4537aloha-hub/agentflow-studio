import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { readApiEnvironment } from '../../config/environment.js';
import { CurrentUser, WorkspaceRoles } from '../../common/auth.decorators.js';
import type { AuthPrincipal } from '../../common/authenticated-request.js';
import { WorkspaceRolesGuard } from '../workspaces/workspace-roles.guard.js';
import {
  CreateDatasetDto,
  DatasetListQueryDto,
  DatasetSearchDto,
  DocumentChunkQueryDto,
  DocumentListQueryDto,
  StartDocumentIndexDto,
} from './datasets.dto.js';
import type { UploadedDocumentFile } from './document-upload.js';
import { DatasetsService } from './datasets.service.js';

@Injectable()
class DocumentFileInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const maxBytes = readApiEnvironment().maxDocumentUploadBytes;
    const DynamicFileInterceptor = FileInterceptor('file', {
      defParamCharset: 'utf8',
      limits: { files: 1, fields: 0, fileSize: maxBytes + 1 },
    });
    const interceptor = new DynamicFileInterceptor();
    return interceptor.intercept(context, next);
  }
}

@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceRolesGuard)
export class DatasetsController {
  constructor(private readonly datasets: DatasetsService) {}

  @Post('datasets')
  @WorkspaceRoles('owner', 'editor')
  create(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: CreateDatasetDto,
  ) {
    return this.datasets.create(workspaceId, user.userId, dto);
  }

  @Get('datasets')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  list(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: DatasetListQueryDto,
  ) {
    return this.datasets.list(workspaceId, query);
  }

  @Get('datasets/:datasetId')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  get(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
  ) {
    return this.datasets.get(workspaceId, datasetId);
  }

  @Get('datasets/:datasetId/upload-policy')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  uploadPolicy(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
  ) {
    return this.datasets.uploadPolicy(workspaceId, datasetId);
  }

  @Get('datasets/:datasetId/documents')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  listDocuments(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Query() query: DocumentListQueryDto,
  ) {
    return this.datasets.listDocuments(workspaceId, datasetId, query);
  }

  @Get('datasets/:datasetId/documents/:documentId/chunks')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  chunks(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Query() query: DocumentChunkQueryDto,
  ) {
    return this.datasets.listChunks(workspaceId, datasetId, documentId, query);
  }

  @Post('datasets/:datasetId/documents/:documentId/index')
  @WorkspaceRoles('owner', 'editor')
  startIndexing(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: StartDocumentIndexDto,
  ) {
    return this.datasets.startIndexing(workspaceId, datasetId, documentId, dto);
  }

  @Post('datasets/:datasetId/search')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  search(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Body() dto: DatasetSearchDto,
  ) {
    return this.datasets.search(workspaceId, datasetId, dto);
  }

  @Post('datasets/:datasetId/documents')
  @WorkspaceRoles('owner', 'editor')
  @UseInterceptors(DocumentFileInterceptor)
  upload(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @UploadedFile() file: UploadedDocumentFile | undefined,
  ) {
    return this.datasets.upload(workspaceId, datasetId, idempotencyKey ?? '', file);
  }

  @Get('datasets/:datasetId/documents/:documentId')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  getDocument(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.datasets.getDocument(workspaceId, datasetId, documentId);
  }

  @Get('datasets/:datasetId/documents/:documentId/status')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  status(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.datasets.getDocument(workspaceId, datasetId, documentId);
  }

  @Post('datasets/:datasetId/documents/:documentId/retry')
  @WorkspaceRoles('owner', 'editor')
  @UseInterceptors(DocumentFileInterceptor)
  retry(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @UploadedFile() file: UploadedDocumentFile | undefined,
  ) {
    return this.datasets.retryUpload(workspaceId, datasetId, documentId, file);
  }

  @Get('datasets/:datasetId/documents/:documentId/download')
  @WorkspaceRoles('owner', 'editor', 'viewer')
  async download(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.datasets.download(workspaceId, datasetId, documentId);
    const fallback = file.name.replace(/[^\x20-\x7e]|["\\]/gu, '_') || 'download';
    const encoded = encodeURIComponent(file.name).replace(
      /['()*]/gu,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    response.set({
      'Content-Type': file.mimeType,
      'Content-Length': String(file.fileSize),
      'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    response.once('close', () => {
      if (!response.writableEnded) file.stream.destroy();
    });
    file.stream.on('error', () => response.destroy());
    file.stream.pipe(response);
  }

  @Delete('datasets/:datasetId/documents/:documentId')
  @WorkspaceRoles('owner', 'editor')
  @HttpCode(204)
  async delete(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ): Promise<void> {
    await this.datasets.delete(workspaceId, datasetId, documentId);
  }

  @Delete('datasets/:datasetId')
  @WorkspaceRoles('owner', 'editor')
  deleteDataset(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('datasetId', ParseUUIDPipe) datasetId: string,
  ) {
    return this.datasets.deleteDataset(workspaceId, datasetId);
  }
}
