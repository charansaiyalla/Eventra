import type { ValidationIssue } from '@eventra/shared';
import type { z } from 'zod';

import { AppError } from './app-error.js';

/**
 * Converts Zod issues to the public `ValidationIssue` shape. Zod issues do not
 * carry the rejected input by default, so submitted values never leak back.
 */
export function toValidationIssues(
  issues: readonly z.core.$ZodIssue[],
  location: ValidationIssue['location'],
): ValidationIssue[] {
  return issues.map((issue) => ({
    location,
    path: issue.path.map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

export function validationError(details: ValidationIssue[]): AppError {
  return new AppError({
    statusCode: 400,
    code: 'VALIDATION_ERROR',
    message: 'A validation error occurred',
    details,
  });
}
