import type { EmailService } from '../../infrastructure/email/email.service.js';
import {
  bookingConfirmedTemplate,
  paymentFailedTemplate,
} from '../../infrastructure/email/templates/commerce-emails.js';
import { BookingModel } from '../bookings/booking.model.js';
import { EventModel } from '../events/event.model.js';
import type { OutboxService } from '../outbox/outbox.service.js';
import { UserModel } from '../users/user.model.js';

function when(startsAt: Date | null | undefined, timezone: string): string {
  if (!startsAt) return 'Date to be announced';
  // dateStyle can't be combined with timeZoneName, so spell the fields out.
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(startsAt);
}

/** Loads what a booking email needs; returns null if the booking or user is gone. */
export async function bookingEmailFacts(bookingId: string, clientUrl: string) {
  const booking = await BookingModel.findById(bookingId).lean();
  if (!booking) return null;
  const [user, event] = await Promise.all([
    UserModel.findById(booking.userId).select('email name status').lean(),
    EventModel.findById(booking.eventId).select('title startsAt timezone location').lean(),
  ]);
  if (!user || user.status === 'deactivated' || !event) return null;
  return {
    booking,
    to: user.email,
    eventTitle: event.title,
    when: when(event.startsAt, event.timezone),
    where:
      event.location?.type === 'online'
        ? `Online${event.location.onlinePlatform ? ` · ${event.location.onlinePlatform}` : ''}`
        : (event.location?.formattedAddress ?? ''),
    url: new URL(`/account/bookings/${bookingId}`, clientUrl).toString(),
  };
}

/**
 * Customer emails for commerce events, delivered via the outbox. The email
 * idempotency key is stable per logical message, so a retried outbox delivery
 * can't send twice through Resend.
 */
export function registerCommerceNotifications(
  outbox: OutboxService,
  email: EmailService,
  clientUrl: string,
): void {
  outbox.register('email.booking_confirmed', async (payload) => {
    const facts = await bookingEmailFacts(String(payload.bookingId), clientUrl);
    if (!facts) return;
    await email.send({
      to: facts.to,
      category: 'booking_confirmed',
      idempotencyKey: `booking-confirmed-${String(payload.bookingId)}`,
      email: bookingConfirmedTemplate({
        reference: facts.booking.reference,
        eventTitle: facts.eventTitle,
        when: facts.when,
        where: facts.where,
        total: facts.booking.totalAmount,
        currency: facts.booking.currency,
        lines: facts.booking.items.map((i) => ({ name: i.ticketName, quantity: i.quantity })),
        url: facts.url,
      }),
    });
  });

  outbox.register('email.payment_failed', async (payload, messageId) => {
    const facts = await bookingEmailFacts(String(payload.bookingId), clientUrl);
    if (!facts) return;
    await email.send({
      to: facts.to,
      category: 'payment_failed',
      idempotencyKey: `payment-failed-${messageId.toString()}`,
      email: paymentFailedTemplate({
        reference: facts.booking.reference,
        eventTitle: facts.eventTitle,
        url: facts.url,
      }),
    });
  });
}
