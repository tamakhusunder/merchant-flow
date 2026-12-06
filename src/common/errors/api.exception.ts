import { HttpException, HttpStatus } from '@nestjs/common';

export enum ErrorCode {
  INVALID_CREDENTIALS = 'INVALID_CREDENTIALS',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  NOT_FOUND = 'NOT_FOUND',
  INTERNAL_SERVER_ERROR = 'INTERNAL_SERVER_ERROR',
}

export class ApiException extends HttpException {
  constructor(
    message: string,
    status: HttpStatus,
    readonly errorCode: ErrorCode,
  ) {
    super({ message, errorCode }, status);
  }
}
