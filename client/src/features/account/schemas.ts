import { NAME_MAX_LENGTH } from '@eventra/shared';
import { z } from 'zod';

import { emailField, newPasswordField } from '@/features/auth/schemas';

export const profileSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(NAME_MAX_LENGTH),
  phone: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || /^\+[1-9]\d{6,14}$/.test(value),
      'Use international format, e.g. +919876543210',
    ),
  city: z.string().trim().max(80),
  countryCode: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || /^[A-Za-z]{2}$/.test(value),
      'Use a two-letter country code, e.g. IN',
    ),
  bio: z.string().trim().max(280, 'Keep it under 280 characters'),
});

export const changeEmailSchema = z.object({
  newEmail: emailField,
  password: z.string(),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: newPasswordField,
    confirmPassword: z.string().min(1, 'Confirm your new password'),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export type ProfileValues = z.infer<typeof profileSchema>;
export type ChangeEmailValues = z.infer<typeof changeEmailSchema>;
export type ChangePasswordValues = z.infer<typeof changePasswordSchema>;
