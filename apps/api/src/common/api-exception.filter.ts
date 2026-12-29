import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

interface HttpErrorBody {
  statusCode: number;
  code: string;
  message: string;
  currentRevision?: number;
  refCount?: number;
  references?: Array<{ id: string; name: string }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const statusCode = exception instanceof HttpException ? exception.getStatus() : 500;
    if (statusCode >= 500) {
      const errorName =
        exception instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(exception.name)
          ? exception.name
          : 'UnknownError';
      console.error(
        JSON.stringify({
          event: 'api.unhandled_exception',
          statusCode,
          errorName,
        }),
      );
    }
    if (response.headersSent) return;
    const raw = exception instanceof HttpException ? exception.getResponse() : null;

    if (
      statusCode === 503 &&
      isRecord(raw) &&
      raw.status === 'not_ready' &&
      isRecord(raw.dependencies)
    ) {
      response.status(statusCode).json(raw);
      return;
    }

    let code = `HTTP_${statusCode}`;
    let message = statusCode >= 500 ? '服务器暂时无法处理请求。' : '请求无效。';
    if (typeof raw === 'string') message = raw;
    if (isRecord(raw)) {
      if (typeof raw.code === 'string') code = raw.code;
      if (typeof raw.message === 'string') message = raw.message;
      else if (Array.isArray(raw.message)) message = raw.message.join('；');
    }

    const body: HttpErrorBody = { statusCode, code, message };
    if (isRecord(raw) && typeof raw.currentRevision === 'number') {
      body.currentRevision = raw.currentRevision;
    }
    if (isRecord(raw) && typeof raw.refCount === 'number') {
      body.refCount = raw.refCount;
    }
    if (isRecord(raw) && Array.isArray(raw.references)) {
      body.references = raw.references as Array<{ id: string; name: string }>;
    }
    response.status(statusCode).json(body);
  }
}
