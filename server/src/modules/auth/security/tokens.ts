import { createHmac, randomBytes } from 'node:crypto';

/** 256-bit random token, URL-safe. Used for refresh, verification, reset and invitation tokens. */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Keyed hash for storing opaque tokens. The purpose is mixed in so a hash of
 * one kind of token can never match another kind. A database leak alone is
 * not enough to forge lookups (the key lives outside the database).
 */
export function hashToken(secret: string, purpose: string, token: string): string {
  return createHmac('sha256', secret).update(`${purpose}:${token}`).digest('hex');
}
