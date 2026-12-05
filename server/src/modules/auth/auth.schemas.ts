import { EMAIL_MAX_LENGTH, NAME_MAX_LENGTH } from '@eventra/shared';
import { z } from 'zod';

import { passwordSchema } from './security/password.js';

export const emailSchema = z
  .string()
  .trim()
  .max(EMAIL_MAX_LENGTH)
  .pipe(z.email('Enter a valid email address'))
  .transform((email) => email.toLowerCase());

export const nameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your name')
  .max(NAME_MAX_LENGTH, `Name must be at most ${NAME_MAX_LENGTH} characters`)
  // No control characters (they break emails and logs).
  .regex(/^[^\p{Cc}]+$/u, 'Name contains invalid characters');

/** Opaque tokens are 43 base64url characters; anything else is rejected early. */
export const opaqueTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid token');

const passwordsMatch = {
  check: (value: { password: string; confirmPassword: string }) =>
    value.password === value.confirmPassword,
  params: { path: ['confirmPassword'], message: 'Passwords do not match' },
};

export const registerSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
    acceptTerms: z.literal(true, { error: 'You must accept the terms to continue' }),
  })
  .refine(passwordsMatch.check, passwordsMatch.params);

export const loginSchema = z.object({
  email: emailSchema,
  // Length-capped only: policy applies to new passwords, not to sign-in attempts.
  password: z.string().min(1, 'Enter your password').max(256),
});

export const emailOnlySchema = z.object({ email: emailSchema });

export const tokenSchema = z.object({ token: opaqueTokenSchema });

export const resetPasswordSchema = z
  .object({ token: opaqueTokenSchema, password: passwordSchema, confirmPassword: z.string() })
  .refine(passwordsMatch.check, passwordsMatch.params);

export const googleLoginSchema = z.object({
  // A Google ID token is a JWT; the verifier does the real validation.
  credential: z.string().min(100).max(4096),
});

export const sessionIdParamsSchema = z.object({
  sessionId: z.string().regex(/^[a-f0-9]{24}$/, 'Invalid session id'),
});
