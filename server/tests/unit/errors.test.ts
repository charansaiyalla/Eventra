import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { isValidRequestId } from '../../src/middleware/request-id.middleware.js';
import { normalizeError } from '../../src/middleware/error.middleware.js';
import { AppError } from '../../src/utils/app-error.js';

describe('AppError', () => {
  it('classifies 4xx as operational and 5xx as unexpected by default', () => {
    expect(AppError.notFound().isOperational).toBe(true);
    expect(AppError.internal().isOperational).toBe(false);
    expect(
      new AppError({ statusCode: 502, code: 'UPSTREAM', message: 'x', isOperational: true })
        .isOperational,
    ).toBe(true);
  });
});

describe('normalizeError', () => {
  it('passes AppErrors through unchanged', () => {
    const error = AppError.conflict('Already exists');
    expect(normalizeError(error)).toBe(error);
  });

  it('turns a thrown ZodError into a VALIDATION_ERROR', () => {
    const result = z.object({ name: z.string() }).safeParse({});
    if (result.success) throw new Error('expected failure');

    const normalized = normalizeError(result.error);

    expect(normalized.statusCode).toBe(400);
    expect(normalized.code).toBe('VALIDATION_ERROR');
    expect(normalized.details).toEqual([
      expect.objectContaining({ location: 'body', path: 'name' }),
    ]);
  });

  it('turns unknown errors into a generic, non-operational 500 that keeps the cause', () => {
    const original = new Error('socket hang up');
    const normalized = normalizeError(original);

    expect(normalized.statusCode).toBe(500);
    expect(normalized.message).toBe('An unexpected error occurred');
    expect(normalized.isOperational).toBe(false);
    expect(normalized.cause).toBe(original);
  });
});

describe('isValidRequestId', () => {
  it.each(['3f2b8c1e-1d2a-4b5c-9e8f-0a1b2c3d4e5f', 'Root=1-67891233-abcdef012345678912345678'])(
    'accepts %s',
    (value) => expect(isValidRequestId(value)).toBe(true),
  );

  it.each([undefined, '', 'short', 'has space in it', 'x'.repeat(129), 'line\nbreak-injected'])(
    'rejects %j',
    (value) => expect(isValidRequestId(value)).toBe(false),
  );
});
