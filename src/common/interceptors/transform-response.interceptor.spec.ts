import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { TransformResponseInterceptor } from './transform-response.interceptor';

describe('TransformResponseInterceptor', () => {
  const interceptor = new TransformResponseInterceptor<unknown>();
  const context = {} as ExecutionContext;

  function handlerFor(data: unknown): CallHandler {
    return { handle: () => of(data) };
  }

  it('wraps a defined response in a data envelope', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(context, handlerFor({ id: 'app-1' })),
    );

    expect(result).toEqual({ data: { id: 'app-1' } });
  });

  it('passes undefined through unchanged', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(context, handlerFor(undefined)),
    );

    expect(result).toBeUndefined();
  });
});
