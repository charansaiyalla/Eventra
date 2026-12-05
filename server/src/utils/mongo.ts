import type { PaginationMeta } from '@eventra/shared';
import mongoose from 'mongoose';

import type { AppError } from './app-error.js';

/** Duplicate-key error, optionally for a specific index name. */
export function isDuplicateKey(err: unknown, index?: string): boolean {
  if (!(err instanceof mongoose.mongo.MongoServerError) || err.code !== 11000) return false;
  return !index || err.message.includes(index);
}

/** Escapes user text for use inside a RegExp (prefix matches only; never unanchored scans). */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}

/** Parses an id from input or throws the given not-found error (never a CastError 500). */
export function toObjectId(value: string, notFound: () => AppError): mongoose.Types.ObjectId {
  if (!isObjectId(value)) throw notFound();
  return new mongoose.Types.ObjectId(value);
}

export function paginationMeta(page: number, limit: number, totalItems: number): PaginationMeta {
  return { page, limit, totalItems, totalPages: Math.max(1, Math.ceil(totalItems / limit)) };
}
