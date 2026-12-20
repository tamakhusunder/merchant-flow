import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiException } from '../errors/api.exception';

export interface ErrorResponseBody {
  statusCode: number;
  message: string | string[];
  errorCode: string;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter<unknown> {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host.switchToHttp().getRequest<{
      method: string;
      url: string;
      headers: Record<string, string | string[] | undefined>;
    }>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let errorCode = 'INTERNAL_SERVER_ERROR';

    if (exception instanceof ApiException) {
      statusCode = exception.getStatus();
      message = this.resolveMessage(exception);
      errorCode = exception.errorCode;
    } else if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      message = this.resolveMessage(exception);
      errorCode = HttpStatus[statusCode] ?? 'UNKNOWN_ERROR';
    } else {
      this.logger.error('Unhandled exception', String(exception));
    }

    // Log method, path and status only — never request bodies or headers
    // (including Authorization), so secrets cannot leak into logs.
    this.logger.log(`${request.method} ${request.url} ${statusCode}`);

    const body: ErrorResponseBody = { statusCode, message, errorCode };
    response.status(statusCode).json(body);
  }

  private resolveMessage(exception: HttpException): string | string[] {
    const exceptionResponse = exception.getResponse();

    if (typeof exceptionResponse === 'string') {
      return exceptionResponse;
    }

    if (exceptionResponse !== null && typeof exceptionResponse === 'object') {
      const { message } = exceptionResponse as { message?: unknown };
      if (typeof message === 'string') {
        return message;
      }
      if (Array.isArray(message)) {
        return message.map(String);
      }
    }

    return exception.message;
  }
}
