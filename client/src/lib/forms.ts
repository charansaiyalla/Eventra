import type { ValidationIssue } from '@eventra/shared';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

import { normalizeApiError } from './api/api-error';

/**
 * Copies the API's field-level validation errors onto a React Hook Form.
 * Returns true when at least one field error was applied.
 */
export function applyServerFieldErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): boolean {
  const apiError = normalizeApiError(error);
  if (apiError.code !== 'VALIDATION_ERROR' || !Array.isArray(apiError.details)) return false;

  let applied = false;
  for (const issue of apiError.details as ValidationIssue[]) {
    const field = fields.find((name) => name === issue.path);
    if (field) {
      setError(field, { type: 'server', message: issue.message });
      applied = true;
    }
  }
  return applied;
}
