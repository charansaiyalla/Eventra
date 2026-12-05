import { z } from 'zod';

import { emailField } from '@/features/auth/schemas';

const optional = (max: number, message?: string) => z.string().trim().max(max, message);
const url = (https = false) =>
  z
    .string()
    .trim()
    .refine(
      (value) => value === '' || (https ? /^https:\/\/\S+$/ : /^https?:\/\/\S+$/).test(value),
      https ? 'Use a full https:// link' : 'Use a full link starting with http:// or https://',
    );

export const organizationSchema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters').max(100),
  description: optional(2000),
  contactEmail: emailField,
  contactPhone: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || /^\+[1-9]\d{6,14}$/.test(value),
      'Use international format, e.g. +919876543210',
    ),
  website: url(),
  city: optional(80),
  state: optional(80),
  countryCode: z
    .string()
    .trim()
    .refine((value) => value === '' || /^[A-Za-z]{2}$/.test(value), 'Two letters, e.g. IN'),
  line1: optional(120),
  line2: optional(120),
  postalCode: optional(20),
  instagram: url(true),
  x: url(true),
  facebook: url(true),
  linkedin: url(true),
  youtube: url(true),
});

export type OrganizationFormValues = z.infer<typeof organizationSchema>;

export const verificationSchema = z.object({
  legalName: z.string().trim().min(2, 'Enter the registered legal name').max(200),
  registrationNumber: z.string().trim().max(100),
  note: z.string().trim().max(1000),
});
export type VerificationValues = z.infer<typeof verificationSchema>;

const nullIfEmpty = (value: string) => (value === '' ? null : value);

/** Maps the flat form to the API's nested shape ('' clears a field). */
export function toOrganizationInput(values: OrganizationFormValues) {
  return {
    name: values.name,
    description: nullIfEmpty(values.description),
    contactEmail: values.contactEmail,
    contactPhone: nullIfEmpty(values.contactPhone),
    website: nullIfEmpty(values.website),
    address: {
      line1: nullIfEmpty(values.line1),
      line2: nullIfEmpty(values.line2),
      city: nullIfEmpty(values.city),
      state: nullIfEmpty(values.state),
      postalCode: nullIfEmpty(values.postalCode),
      countryCode: values.countryCode ? values.countryCode.toUpperCase() : null,
    },
    socialLinks: {
      instagram: nullIfEmpty(values.instagram),
      x: nullIfEmpty(values.x),
      facebook: nullIfEmpty(values.facebook),
      linkedin: nullIfEmpty(values.linkedin),
      youtube: nullIfEmpty(values.youtube),
    },
  };
}

export const emptyOrganizationForm: OrganizationFormValues = {
  name: '',
  description: '',
  contactEmail: '',
  contactPhone: '',
  website: '',
  city: '',
  state: '',
  countryCode: '',
  line1: '',
  line2: '',
  postalCode: '',
  instagram: '',
  x: '',
  facebook: '',
  linkedin: '',
  youtube: '',
};
