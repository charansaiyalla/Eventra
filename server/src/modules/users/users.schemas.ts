import { z } from 'zod';

import { emailSchema, nameSchema, opaqueTokenSchema } from '../auth/auth.schemas.js';
import { passwordSchema } from '../auth/security/password.js';

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, 'Contains invalid characters')
    .transform((value) => (value === '' ? null : value))
    .nullable();

/**
 * Strict: any other key (email, status, platformRole, passwordHash, ...) is
 * rejected with 400 instead of being silently ignored, so attempts to change
 * protected fields are visible.
 */
export const updateProfileSchema = z
  .strictObject({
    name: nameSchema.optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{6,14}$/, 'Use international format, e.g. +919876543210')
      .nullable()
      .optional()
      .or(z.literal('').transform(() => null)),
    city: nullableText(80).optional(),
    countryCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, 'Use a two-letter country code')
      .transform((value) => value.toUpperCase())
      .nullable()
      .optional()
      .or(z.literal('').transform(() => null)),
    bio: nullableText(280).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to update' });

export const setAvatarSchema = z.strictObject({
  publicId: z.string().min(1).max(255),
  version: z.number().int().positive().optional(),
});

/** Re-authentication: current password, or (Google-only accounts) the account email typed back. */
const identityProof = {
  password: z.string().min(1).max(256).optional(),
  confirmEmail: z.string().max(254).optional(),
};

export const changeEmailSchema = z.strictObject({ newEmail: emailSchema, ...identityProof });

export const confirmEmailChangeSchema = z.strictObject({ token: opaqueTokenSchema });

export const changePasswordSchema = z
  .strictObject({
    currentPassword: z.string().min(1, 'Enter your current password').max(256),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export const deletionRequestSchema = z.strictObject({
  ...identityProof,
  /** Typed confirmation against accidental deletion. */
  confirmation: z.literal('DELETE', { error: 'Type DELETE to confirm' }),
});
