import { applyDecorators } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import {
  ApiErrorResponseDto,
  ApiSuccessResponseDto,
} from '../dto/api-response.dto';

export interface ApiSuccessResponseOptions {
  status?: number;
  description?: string;
}

export function ApiSuccessResponse<TModel>(
  model: Type<TModel>,
  options: ApiSuccessResponseOptions = {},
) {
  return applyDecorators(
    ApiExtraModels(ApiSuccessResponseDto, model),
    ApiResponse({
      status: options.status ?? 200,
      description: options.description,
      schema: {
        allOf: [
          { $ref: getSchemaPath(ApiSuccessResponseDto) },
          {
            properties: {
              data: { $ref: getSchemaPath(model) },
            },
            required: ['data'],
          },
        ],
      },
    }),
  );
}

export function ApiAuthErrors() {
  return applyDecorators(
    ApiResponse({
      status: 401,
      description: 'Unauthorized',
      type: ApiErrorResponseDto,
    }),
    ApiResponse({
      status: 403,
      description: 'Forbidden',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiValidationError() {
  return applyDecorators(
    ApiResponse({
      status: 400,
      description: 'Validation error',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiNotFound() {
  return applyDecorators(
    ApiResponse({
      status: 404,
      description: 'Not found',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiConflict(description: string) {
  return applyDecorators(
    ApiResponse({ status: 409, description, type: ApiErrorResponseDto }),
  );
}
