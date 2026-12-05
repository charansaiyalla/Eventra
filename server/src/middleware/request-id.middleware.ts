import { randomUUID } from 'node:crypto';

import { REQUEST_ID_HEADER } from '@eventra/shared';
import type { RequestHandler } from 'express';

/**
 * Accepts an incoming ID only if it is short and made of safe characters, so
 * it cannot inject content into logs or headers. Upstream proxies/load
 * balancers commonly send UUIDs or trace tokens (e.g. AWS `Root=1-...`), which this allows.
 */
const VALID_REQUEST_ID = /^[A-Za-z0-9._:=-]{8,128}$/;

export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && VALID_REQUEST_ID.test(value);
}

/** Must be the first middleware so every log line and response carries the ID. */
export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const incoming = req.get(REQUEST_ID_HEADER);
  req.requestId = isValidRequestId(incoming) ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, req.requestId);
  next();
};
