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

export function ticketsIssuedTemplate(input: {
  eventTitle: string;
  when: string;
  where: string;
  reference: string;
  tickets: { ticketId: string; name: string }[];
  url: string;
  pdfUrl: string;
}): RenderedEmail {
  const lines = input.tickets.map((t) => `${t.ticketId} · ${t.name}`);
  const count = input.tickets.length;
  return {
    subject: `Your ${count === 1 ? 'ticket' : `${count} tickets`} for ${input.eventTitle}`,
    html: renderLayout({
      preheader: `Booking ${input.reference}: your tickets are ready.`,
      heading: 'Your tickets are ready',
      bodyHtml: `Here ${count === 1 ? 'is your ticket' : `are your ${count} tickets`} for <strong>${escapeHtml(input.eventTitle)}</strong>.<br><br>${escapeHtml(input.when)}<br>${escapeHtml(input.where)}<br><br>${lines.map(escapeHtml).join('<br>')}<br><br>Open your tickets in ${escapeHtml(APP_NAME)} to show the QR code at the entrance, or <a href="${escapeHtml(input.pdfUrl)}">download them as a PDF</a> (sign-in required). Each code admits one person once; don't share it.`,
      action: { label: 'View my tickets', url: input.url },
    }),
    text: renderText([
      `Your tickets for ${input.eventTitle} (booking ${input.reference}).`,
      `${input.when}\n${input.where}`,
      lines.join('\n'),
      `View my tickets: ${input.url}`,
      `Download PDF (sign-in required): ${input.pdfUrl}`,
      "Each code admits one person once; don't share it.",
    ]),
  };
}

/**
 * Organizer marketing email. The body is the organizer's plain text (escaped,
 * never HTML), and every message carries a one-click unsubscribe link.
 */
export function campaignTemplate(input: {
  organizationName: string;
  subject: string;
  body: string;
  eventUrl: string | null;
  unsubscribeUrl: string;
}): RenderedEmail {
  const paragraphs = input.body.split(/\n{2,}/).map((p) => escapeHtml(p).replace(/\n/g, '<br>'));
  return {
    subject: input.subject,
    html: renderLayout({
      preheader: input.subject,
      heading: input.subject,
      bodyHtml: `<p style="margin:0 0 8px;color:#929292">From ${escapeHtml(input.organizationName)}</p>${paragraphs.map((p) => `<p style="margin:0 0 12px">${p}</p>`).join('')}`,
      ...(input.eventUrl && { action: { label: 'View event', url: input.eventUrl } }),
      footnoteHtml: `You receive this because you booked with ${escapeHtml(input.organizationName)} and agreed to marketing emails. <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#929292">Unsubscribe</a>.`,
    }),
    text: renderText([
      `From ${input.organizationName}`,
      input.body,
      ...(input.eventUrl ? [`View event: ${input.eventUrl}`] : []),
      `Unsubscribe: ${input.unsubscribeUrl}`,
    ]),
  };
}
