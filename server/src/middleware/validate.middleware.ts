import type { ValidationIssue } from '@eventra/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';

import { toValidationIssues, validationError } from '../utils/validation.js';

export interface RequestSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

type Output<S extends RequestSchemas, K extends keyof RequestSchemas> = S[K] extends z.ZodType
  ? z.output<S[K]>
  : undefined;

/** Parsed, typed request input. Parts without a schema are `undefined`. */
export interface ValidatedInput<S extends RequestSchemas> {
  body: Output<S, 'body'>;
  query: Output<S, 'query'>;
  params: Output<S, 'params'>;
}

export type ValidatedHandler<S extends RequestSchemas> = (
  input: ValidatedInput<S>,
  req: Request,
  res: Response,
  next: NextFunction,
) => unknown;

const LOCATIONS = ['params', 'query', 'body'] as const;

/**
 * Validates `params`, `query` and `body` with Zod before the controller runs.
 *
 * All failing parts are reported together as one `VALIDATION_ERROR` (400).
 * On success the controller receives the parsed values (with Zod defaults and
 * coercions applied) as a typed `input` argument, rather than reading the raw,
 * untyped `req.body` / `req.query`.
 *
 * Usage:
 *   router.post('/', validate({ body: createThingSchema }, controller.create));
 *   // controller.create = ({ body }, req, res) => { body is z.output<typeof createThingSchema> }
 */
export function validate<S extends RequestSchemas>(
  schemas: S,
  handler: ValidatedHandler<S>,
): RequestHandler {
  return (req, res, next) => {
    const issues: ValidationIssue[] = [];
    const parsed: Partial<Record<(typeof LOCATIONS)[number], unknown>> = {};

    for (const location of LOCATIONS) {
      const schema = schemas[location];
      if (!schema) continue;

      const result = schema.safeParse(req[location]);
      if (result.success) {
        parsed[location] = result.data;
      } else {
        issues.push(...toValidationIssues(result.error.issues, location));
      }
    }

    if (issues.length > 0) {
      throw validationError(issues);
    }

    // Returning the result lets Express 5 forward async rejections to the error middleware.
    return handler(parsed as ValidatedInput<S>, req, res, next);
  };
}
