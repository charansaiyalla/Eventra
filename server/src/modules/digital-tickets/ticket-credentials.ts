import { createHash, createHmac, randomBytes } from 'node:crypto';

const TICKET_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Version prefix: lets the scanner reject foreign codes cheaply and allows a future format. */
export const CREDENTIAL_PREFIX = 'EVT1.';

/** Public, human-readable identifier (not a credential): TKT- + 10 chars (~50 bits). */
export function newTicketId(): string {
  const bytes = randomBytes(10);
  return `TKT-${Array.from(bytes, (b) => TICKET_ID_ALPHABET[b % TICKET_ID_ALPHABET.length]).join('')}`;
}

export function newCredentialNonce(): string {
  return randomBytes(32).toString('base64url');
}

/** The opaque value encoded in the QR: HMAC(secret, nonce). Recomputable, never stored. */
export function deriveCredential(secret: string, nonce: string): string {
  return CREDENTIAL_PREFIX + createHmac('sha256', secret).update(nonce).digest('base64url');
}

export function hashCredential(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Cheap shape check before any database lookup. */
export function looksLikeCredential(value: string): boolean {
  return /^EVT1\.[A-Za-z0-9_-]{43}$/.test(value);
}
