import { hash, verify } from '@node-rs/argon2';
import { PASSWORD_POLICY } from '@eventra/shared';
import { z } from 'zod';

/**
 * OWASP-recommended Argon2id parameters (19 MiB, 2 iterations, 1 lane).
 * The library's default algorithm is Argon2id (asserted by a unit test).
 */
const ARGON2_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false; // malformed hash
  }
}

/**
 * Verifying against this when no user/password exists keeps the response time
 * of "unknown email" equal to "wrong password" (no user enumeration by timing).
 */
let dummyHash: Promise<string> | null = null;
export async function verifyAgainstDummy(password: string): Promise<void> {
  dummyHash ??= hashPassword('dummy-password-for-timing-1');
  await verifyPassword(await dummyHash, password);
}

export const passwordSchema = z
  .string()
  .min(
    PASSWORD_POLICY.minLength,
    `Password must be at least ${PASSWORD_POLICY.minLength} characters`,
  )
  .max(
    PASSWORD_POLICY.maxLength,
    `Password must be at most ${PASSWORD_POLICY.maxLength} characters`,
  )
  .regex(/\p{L}/u, 'Password must contain a letter')
  .regex(/\p{N}/u, 'Password must contain a number');
