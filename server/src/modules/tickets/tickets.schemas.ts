import { TICKET_KINDS, TICKET_LIMITS, TICKET_STATUSES, TICKET_VISIBILITIES } from '@eventra/shared';
import { z } from 'zod';

import { objectIdSchema, optionalText, text } from '../../utils/schemas.js';

const dateTime = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .nullable()
  .optional();

/** Integer paise: free (0) or at least ₹1. */
const price = z
  .number()
  .int('Prices are whole paise')
  .min(0)
  .max(TICKET_LIMITS.maxPricePaise)
  .refine((value) => value === 0 || value >= TICKET_LIMITS.minPaidPricePaise, {
    message: 'Paid tickets cost at least ₹1',
  });

const fields = {
  name: text(1, 80),
  description: optionalText(500, true),
  kind: z.enum(TICKET_KINDS).optional(),
  price,
  capacity: z.number().int().min(1).max(TICKET_LIMITS.maxCapacity),
  salesStartAt: dateTime,
  salesEndAt: dateTime,
  minPerOrder: z.number().int().min(1).max(TICKET_LIMITS.maxPerOrder).optional(),
  maxPerOrder: z.number().int().min(1).max(TICKET_LIMITS.maxPerOrder).optional(),
  perCustomerLimit: z.number().int().min(1).max(1000).nullable().optional(),
  visibility: z.enum(TICKET_VISIBILITIES).optional(),
};

export const createTicketSchema = z.strictObject(fields);
export type CreateTicketInput = z.output<typeof createTicketSchema>;

export const updateTicketSchema = z
  .strictObject({ ...fields, expectedVersion: z.number().int().min(0).optional() })
  .partial()
  .refine(
    (value) => Object.keys(value).some((key) => key !== 'expectedVersion'),
    'Nothing to update',
  );
export type UpdateTicketInput = z.output<typeof updateTicketSchema>;

export const ticketParamsSchema = z.object({ eventId: objectIdSchema, ticketId: objectIdSchema });
export const eventTicketsParamsSchema = z.object({ eventId: objectIdSchema });
export const ticketStatusSchema = z.strictObject({ status: z.enum(TICKET_STATUSES) });
export const reorderTicketsSchema = z.strictObject({
  ids: z.array(objectIdSchema).min(1).max(TICKET_LIMITS.maxTypesPerEvent),
});
