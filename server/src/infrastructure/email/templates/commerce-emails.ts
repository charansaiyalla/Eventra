import { APP_NAME, formatPaise } from '@eventra/shared';

import { escapeHtml, renderLayout, renderText, type RenderedEmail } from './layout.js';

interface BookingFacts {
  reference: string;
  eventTitle: string;
  when: string;
  where: string;
  total: number;
  currency: string;
  lines: { name: string; quantity: number }[];
  url: string;
}

export function bookingConfirmedTemplate(input: BookingFacts): RenderedEmail {
  const items = input.lines.map((l) => `${l.quantity} × ${l.name}`);
  return {
    subject: `You're going: ${input.eventTitle} (${input.reference})`,
    html: renderLayout({
      preheader: `Booking ${input.reference} is confirmed.`,
      heading: "You're going!",
      bodyHtml: `Your booking <strong>${escapeHtml(input.reference)}</strong> for <strong>${escapeHtml(input.eventTitle)}</strong> is confirmed.<br><br>${escapeHtml(input.when)}<br>${escapeHtml(input.where)}<br><br>${items.map(escapeHtml).join('<br>')}<br>Total paid: <strong>${escapeHtml(formatPaise(input.total, input.currency))}</strong>`,
      action: { label: 'View booking', url: input.url },
    }),
    text: renderText([
      `Your booking ${input.reference} for ${input.eventTitle} is confirmed.`,
      `${input.when}\n${input.where}`,
      `${items.join('\n')}\nTotal paid: ${formatPaise(input.total, input.currency)}`,
      `View booking: ${input.url}`,
    ]),
  };
}

export function paymentFailedTemplate(input: {
  reference: string;
  eventTitle: string;
  url: string;
}): RenderedEmail {
  return {
    subject: `Payment didn't go through for ${input.eventTitle}`,
    html: renderLayout({
      preheader: 'Your tickets are held for a few more minutes.',
      heading: 'Your payment failed',
      bodyHtml: `The payment for booking <strong>${escapeHtml(input.reference)}</strong> (${escapeHtml(input.eventTitle)}) didn't go through. No money was taken for this attempt. If your hold hasn't expired you can try again.`,
      action: { label: 'Try again', url: input.url },
    }),
    text: renderText([
      `The payment for booking ${input.reference} (${input.eventTitle}) didn't go through. No money was taken for this attempt.`,
      `Try again: ${input.url}`,
    ]),
  };
}

export function eventCancelledTemplate(input: {
  eventTitle: string;
  reason: string;
  reference: string;
  refundNote: string;
  url: string;
}): RenderedEmail {
  return {
    subject: `Cancelled: ${input.eventTitle}`,
    html: renderLayout({
      preheader: `${input.eventTitle} has been cancelled.`,
      heading: 'This event has been cancelled',
      bodyHtml: `We're sorry: <strong>${escapeHtml(input.eventTitle)}</strong> has been cancelled by the organizer.<br><br><em>${escapeHtml(input.reason)}</em><br><br>Booking ${escapeHtml(input.reference)}: ${escapeHtml(input.refundNote)}`,
      action: { label: 'View booking', url: input.url },
    }),
    text: renderText([
      `${input.eventTitle} has been cancelled by the organizer.`,
      `Reason: ${input.reason}`,
      `Booking ${input.reference}: ${input.refundNote}`,
      `View booking: ${input.url}`,
    ]),
  };
}

export function refundUpdateTemplate(input: {
  reference: string;
  eventTitle: string;
  amount: number;
  currency: string;
  status: 'processing' | 'succeeded' | 'failed' | 'rejected';
  note: string | null;
  url: string;
}): RenderedEmail {
  const headline = {
    processing: 'Your refund is on its way',
    succeeded: 'Your refund has been processed',
    failed: "We couldn't process your refund yet",
    rejected: 'Your refund request was declined',
  }[input.status];
  const amount = formatPaise(input.amount, input.currency);
  return {
    subject: `${headline} (${input.reference})`,
    html: renderLayout({
      preheader: `${amount} for ${input.eventTitle}`,
      heading: headline,
      bodyHtml: `Booking <strong>${escapeHtml(input.reference)}</strong> · ${escapeHtml(input.eventTitle)}<br>Refund amount: <strong>${escapeHtml(amount)}</strong>${input.note ? `<br><br>${escapeHtml(input.note)}` : ''}${input.status === 'succeeded' ? '<br><br>Banks usually take 5–7 working days to show it.' : ''}`,
      action: { label: 'View booking', url: input.url },
      footnoteHtml: `Questions? Reply to the organizer through ${APP_NAME}.`,
    }),
    text: renderText([
      `${headline}. Booking ${input.reference} · ${input.eventTitle}. Refund amount: ${amount}.`,
      input.note ?? undefined,
      `View booking: ${input.url}`,
    ]),
  };
}
