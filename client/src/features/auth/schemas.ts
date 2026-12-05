import { EMAIL_MAX_LENGTH, NAME_MAX_LENGTH, PASSWORD_POLICY } from '@eventra/shared';
import { z } from 'zod';

/** Client-side mirrors of the API's rules (the API remains the authority). */
export const emailField = z
  .string()
  .trim()
  .min(1, 'Enter your email address')
  .max(EMAIL_MAX_LENGTH)
  .pipe(z.email('Enter a valid email address'));

export const newPasswordField = z
  .string()
  .min(PASSWORD_POLICY.minLength, `Use at least ${PASSWORD_POLICY.minLength} characters`)
  .max(PASSWORD_POLICY.maxLength, `Use at most ${PASSWORD_POLICY.maxLength} characters`)
  .regex(/\p{L}/u, 'Include at least one letter')
  .regex(/\p{N}/u, 'Include at least one number');

const matching = <T extends { password: string; confirmPassword: string }>(value: T) =>
  value.password === value.confirmPassword;
const mismatch = { path: ['confirmPassword'], message: 'Passwords do not match' };

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Enter your password'),
});

export const registerSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter your name').max(NAME_MAX_LENGTH),
    email: emailField,
    password: newPasswordField,
    confirmPassword: z.string().min(1, 'Confirm your password'),
    acceptTerms: z.boolean().refine((value) => value, 'You must accept the terms to continue'),
  })
  .refine(matching, mismatch);

export const emailOnlySchema = z.object({ email: emailField });

export const resetPasswordSchema = z
  .object({
    password: newPasswordField,
    confirmPassword: z.string().min(1, 'Confirm your password'),
  })
  .refine(matching, mismatch);

export type LoginValues = z.infer<typeof loginSchema>;
export type RegisterValues = z.infer<typeof registerSchema>;
export type EmailOnlyValues = z.infer<typeof emailOnlySchema>;
export type ResetPasswordValues = z.infer<typeof resetPasswordSchema>;
