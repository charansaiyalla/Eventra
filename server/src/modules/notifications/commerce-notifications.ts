import type { EmailService } from '../../infrastructure/email/email.service.js';
import {
  bookingConfirmedTemplate,
  eventCancelledTemplate,
  paymentFailedTemplate,
  refundUpdateTemplate,
  ticketsIssuedTemplate,
} from '../../infrastructure/email/templates/commerce-emails.js';
import { RefundModel } from '../refunds/refund.model.js';
import { BookingModel } from '../bookings/booking.model.js';
import { IssuedTicketModel } from '../digital-tickets/issued-ticket.model.js';
import { EventModel } from '../events/event.model.js';
import type { OutboxService } from '../outbox/outbox.service.js';

import type { NotificationsService } from './notifications.service.js';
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
  notifications: NotificationsService,
): void {
  outbox.register('email.booking_confirmed', async (payload) => {
    const facts = await bookingEmailFacts(String(payload.bookingId), clientUrl);
    if (!facts) return;
    await notifications.createOnce({
      userId: facts.booking.userId,
      type: 'booking_confirmed',
      title: `Booking confirmed: ${facts.eventTitle}`,
      body: `Booking ${facts.booking.reference} is confirmed. ${facts.when}.`,
      link: `/account/bookings/${String(payload.bookingId)}`,
      dedupeKey: `booking-confirmed:${String(payload.bookingId)}`,
    });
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

  outbox.register('email.tickets_issued', async (payload) => {
    const bookingId = String(payload.bookingId);
    const facts = await bookingEmailFacts(bookingId, clientUrl);
    if (!facts) return;
    const tickets = await IssuedTicketModel.find({ bookingId: facts.booking._id, status: 'valid' })
      .select('ticketId snapshot.ticketName')
      .sort({ sequence: 1 })
      .lean();
    if (tickets.length === 0) return; // voided before delivery: nothing to send
    await notifications.createOnce({
      userId: facts.booking.userId,
      type: 'tickets_issued',
      title: `Your tickets for ${facts.eventTitle} are ready`,
      body: `${tickets.length} ticket${tickets.length === 1 ? '' : 's'} with QR codes. Show them at the entrance.`,
      link: '/account/tickets',
      dedupeKey: `tickets-issued:${bookingId}`,
    });
    await email.send({
      to: facts.to,
      category: 'tickets_issued',
      idempotencyKey: `tickets-issued-${bookingId}`,
      email: ticketsIssuedTemplate({
        eventTitle: facts.eventTitle,
        when: facts.when,
        where: facts.where,
        reference: facts.booking.reference,
        tickets: tickets.map((t) => ({ ticketId: t.ticketId, name: t.snapshot.ticketName })),
        url: new URL('/account/tickets', clientUrl).toString(),
        pdfUrl: new URL(`/account/bookings/${bookingId}?download=tickets`, clientUrl).toString(),
      }),
    });
  });

  outbox.register('email.payment_failed', async (payload, messageId) => {
    const facts = await bookingEmailFacts(String(payload.bookingId), clientUrl);
    if (!facts) return;
    await notifications.createOnce({
      userId: facts.booking.userId,
      type: 'payment_failed',
      title: 'Payment failed',
      body: `The payment for booking ${facts.booking.reference} (${facts.eventTitle}) didn't go through.`,
      link: `/account/bookings/${String(payload.bookingId)}`,
      dedupeKey: `payment-failed:${messageId.toString()}`,
    });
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

  outbox.register('email.refund_update', async (payload) => {
    const refund = await RefundModel.findById(String(payload.refundId)).lean();
    if (!refund) return;
    const facts = await bookingEmailFacts(refund.bookingId.toString(), clientUrl);
    if (!facts) return;
    const status = String(payload.status) as 'processing' | 'succeeded' | 'failed' | 'rejected';
    const statusText = {
      processing: 'is being processed',
      succeeded: 'was completed',
      failed: 'failed',
      rejected: 'was declined',
    }[status];
    await notifications.createOnce({
      userId: facts.booking.userId,
      type: 'refund_update',
      title: `Refund ${statusText}`,
      body: `Your refund for booking ${facts.booking.reference} (${facts.eventTitle}) ${statusText}.`,
      link: `/account/bookings/${refund.bookingId.toString()}`,
      dedupeKey: `refund-${status}:${refund._id.toString()}`,
    });
    await email.send({
      to: facts.to,
      category: `refund_${status}`,
      idempotencyKey: `refund-${status}-${refund._id.toString()}`,
      email: refundUpdateTemplate({
        reference: facts.booking.reference,
        eventTitle: facts.eventTitle,
        amount: refund.amount,
        currency: refund.currency,
        status,
        note: status === 'rejected' ? (refund.rejectionReason ?? null) : null,
        url: facts.url,
      }),
    });
  });

  outbox.register('email.event_cancelled', async (payload) => {
    const facts = await bookingEmailFacts(String(payload.bookingId), clientUrl);
    if (!facts) return;
    const event = await EventModel.findById(facts.booking.eventId).select('cancellation').lean();
    const paid = facts.booking.totalAmount > 0 && facts.booking.paymentStatus !== 'unpaid';
    await notifications.createOnce({
      userId: facts.booking.userId,
      type: 'event_cancelled',
      title: `${facts.eventTitle} was cancelled`,
      body: paid
        ? 'A full refund has been started for your booking.'
        : 'Your booking was cancelled. No payment was taken.',
      link: `/account/bookings/${String(payload.bookingId)}`,
      dedupeKey: `event-cancelled:${String(payload.bookingId)}`,
    });
    await email.send({
      to: facts.to,
      category: 'event_cancelled',
      idempotencyKey: `event-cancelled-${String(payload.bookingId)}`,
      email: eventCancelledTemplate({
        eventTitle: facts.eventTitle,
        reason: event?.cancellation?.reason ?? 'The organizer cancelled this event.',
        reference: facts.booking.reference,
        refundNote: paid
          ? "a full refund has been started. We'll email you when your bank confirms it."
          : 'no payment was taken, so there is nothing to refund.',
        url: facts.url,
      }),
    });
  });
}
