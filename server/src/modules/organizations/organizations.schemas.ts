import { z } from 'zod';

import { emailSchema } from '../auth/auth.schemas.js';

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, 'Contains invalid characters');

/** '' clears an optional field. */
const optionalText = (max: number) =>
  text(0, max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

/** Only web links; blocks javascript:, data: and other schemes. */
const webUrl = (protocols: RegExp) =>
  z
    .union([
      z.literal(''),
      z.url({ protocol: protocols, error: 'Enter a full link starting with https://' }).max(300),
    ])
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

const phone = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{6,14}$/, 'Use international format, e.g. +919876543210'),
  ])
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .optional();

const countryCode = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, 'Use a two-letter country code'),
  ])
  .transform((value) => (value === '' ? null : value.toUpperCase()))
  .nullable()
  .optional();

export const addressSchema = z.strictObject({
  line1: optionalText(120),
  line2: optionalText(120),
  city: optionalText(80),
  state: optionalText(80),
  postalCode: optionalText(20),
  countryCode,
});

export const socialLinksSchema = z.strictObject({
  instagram: webUrl(/^https$/),
  x: webUrl(/^https$/),
  facebook: webUrl(/^https$/),
  linkedin: webUrl(/^https$/),
  youtube: webUrl(/^https$/),
});

export const createOrganizationSchema = z.strictObject({
  name: text(2, 100),
  description: optionalText(2000),
  contactEmail: emailSchema,
  contactPhone: phone,
  website: webUrl(/^https?$/),
  address: addressSchema.optional(),
});

/** Profile/contact fields. Status, verification, slug and ownership are not editable here. */
export const updateOrganizationSchema = z
  .strictObject({
    name: text(2, 100).optional(),
    description: optionalText(2000),
    contactEmail: emailSchema.optional(),
    contactPhone: phone,
    website: webUrl(/^https?$/),
    address: addressSchema.partial().optional(),
    socialLinks: socialLinksSchema.partial().optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Nothing to update',
  });

export const updateSettingsSchema = z
  .strictObject({
    visibility: z.enum(['public', 'private']).optional(),
    timezone: z
      .string()
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Unknown time zone')
      .optional(),
    currency: z.enum(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD']).optional(),
    notifications: z
      .strictObject({
        teamChanges: z.boolean().optional(),
        bookingAlerts: z.boolean().optional(),
        weeklySummary: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Nothing to update',
  });

export const imageSchema = z.strictObject({
  publicId: z.string().min(1).max(255),
  version: z.number().int().positive().optional(),
});

export const imageKindParamsSchema = z.object({
  organizationId: z.string(),
  kind: z.enum(['logo', 'cover']),
});

export const submitVerificationSchema = z.strictObject({
  legalName: text(2, 200),
  registrationNumber: optionalText(100),
  note: optionalText(1000),
});

export const reviewVerificationSchema = z
  .strictObject({
    decision: z.enum(['approve', 'reject']),
    reason: text(3, 1000).optional(),
  })
  .refine((value) => value.decision === 'approve' || value.reason, {
    path: ['reason'],
    message: 'Give a reason when rejecting',
  });

export const organizationStatusSchema = z.strictObject({ status: z.enum(['active', 'suspended']) });

export const slugParamsSchema = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,60}$/) });
export const organizationIdParamsSchema = z.object({
  organizationId: z.string().regex(/^[a-f0-9]{24}$/),
});

export type CreateOrganizationInput = z.output<typeof createOrganizationSchema>;
export type UpdateOrganizationInput = z.output<typeof updateOrganizationSchema>;
export type UpdateSettingsInput = z.output<typeof updateSettingsSchema>;
export type SubmitVerificationInput = z.output<typeof submitVerificationSchema>;
export type ReviewVerificationInput = z.output<typeof reviewVerificationSchema>;
