/**
 * Approved knowledge for the support assistant. Written from Eventra's actual
 * behaviour (see docs/). The assistant may only answer from these articles
 * plus the signed-in user's own account facts read by the backend.
 */
export interface KnowledgeArticle {
  id: string;
  title: string;
  keywords: string[];
  body: string;
  links: string[];
}

/** The only in-app paths the assistant may link to. */
export const SUPPORT_LINKS: Record<string, string> = {
  '/events': 'Browse events',
  '/account': 'My account',
  '/account/bookings': 'My bookings',
  '/account/tickets': 'My tickets',
  '/account/notifications': 'Notifications',
  '/account/settings/security': 'Security settings',
  '/account/settings/notifications': 'Notification settings',
  '/account/wishlist': 'Wishlist',
  '/forgot-password': 'Reset password',
  '/organizer': 'Organizer studio',
};

export const KNOWLEDGE: KnowledgeArticle[] = [
  {
    id: 'find-events',
    title: 'Finding events',
    keywords: [
      'find',
      'search',
      'browse',
      'discover',
      'city',
      'category',
      'filter',
      'event',
      'events',
      'wishlist',
      'save',
    ],
    body: 'Browse events from the Events page. Search by name and filter by city, category, date, price and online/in-person. Save events with the heart button; saved events are in your Wishlist.',
    links: ['/events', '/account/wishlist'],
  },
  {
    id: 'booking-status',
    title: 'Booking statuses',
    keywords: [
      'booking',
      'order',
      'status',
      'pending',
      'confirmed',
      'expired',
      'payment',
      'failed',
      'paid',
      'reference',
    ],
    body: 'After you reserve tickets they are held for a few minutes while you pay. "Awaiting payment" means the booking is not paid yet; "Confirmed" means it is paid (or free) and your tickets are issued; "Payment failed" means no money was taken for that attempt and you can retry while the hold lasts; "Expired" means the hold ended before payment and the tickets were released. A booking is only confirmed after Eventra verifies the payment with Razorpay, never just because the payment page closed.',
    links: ['/account/bookings'],
  },
  {
    id: 'tickets-access',
    title: 'Accessing your tickets',
    keywords: [
      'ticket',
      'tickets',
      'qr',
      'code',
      'download',
      'pdf',
      'print',
      'email',
      'where',
      'access',
    ],
    body: 'Confirmed bookings get one digital ticket per person. Open My Tickets to see each ticket with its QR code, download it as a PDF or print it. Tickets are also emailed after confirmation. Each QR code admits one person once, so do not share screenshots.',
    links: ['/account/tickets'],
  },
  {
    id: 'checkin',
    title: 'Check-in at the venue',
    keywords: [
      'checkin',
      'check-in',
      'entry',
      'entrance',
      'scan',
      'gate',
      'door',
      'used',
      'already',
    ],
    body: 'At the entrance, staff scan the QR code on your ticket (phone screen or printout). Each code works once; a second scan shows "already used". Cancelled, refunded or revoked tickets do not admit entry. If your phone is dead, staff can find you by name in the attendee list.',
    links: ['/account/tickets'],
  },
  {
    id: 'refunds',
    title: 'Cancellations and refunds',
    keywords: ['refund', 'refunds', 'cancel', 'cancellation', 'money', 'back', 'return', 'policy'],
    body: "Each event has its own cancellation policy, shown on the event page and on your booking. If the policy allows it, request a cancellation from the booking page; some organizers review requests first. Refunds go back to the original payment method and are marked completed only when Razorpay confirms them; banks can take several working days. If an organizer cancels an event, paid bookings are refunded in full automatically. The assistant can't approve or speed up refunds.",
    links: ['/account/bookings'],
  },
  {
    id: 'event-cancelled',
    title: 'When an event is cancelled',
    keywords: ['event', 'cancelled', 'canceled', 'postponed', 'organizer'],
    body: "If an organizer cancels an event, your tickets stop working, you're notified by email and in the app, and any payment is refunded in full automatically.",
    links: ['/account/bookings', '/account/notifications'],
  },
  {
    id: 'account',
    title: 'Account and sign-in',
    keywords: [
      'account',
      'password',
      'login',
      'sign',
      'email',
      'verify',
      'google',
      'session',
      'profile',
      'reset',
    ],
    body: 'You can sign in with email and password or Google. Forgot your password? Use Reset password. Manage your profile, password and signed-in devices in Settings. Verify your email from the link we sent to unlock booking.',
    links: ['/forgot-password', '/account/settings/security'],
  },
  {
    id: 'notifications',
    title: 'Notifications and emails',
    keywords: [
      'notification',
      'notifications',
      'email',
      'emails',
      'marketing',
      'unsubscribe',
      'newsletter',
    ],
    body: 'Booking, ticket, payment and refund messages are always sent. Marketing emails from organizers are off unless you turn them on in Notification settings; every marketing email has an unsubscribe link.',
    links: ['/account/notifications', '/account/settings/notifications'],
  },
  {
    id: 'organizer',
    title: 'Hosting events',
    keywords: ['organizer', 'host', 'create', 'sell', 'publish', 'organization'],
    body: 'Anyone can create an organization in the Organizer studio, add events and ticket types, publish them and check guests in with the QR scanner.',
    links: ['/organizer'],
  },
];

/** Keyword retrieval: the top `limit` articles for a question. */
export function retrieve(question: string, limit = 3): KnowledgeArticle[] {
  const words = new Set(
    question
      .toLowerCase()
      .split(/[^a-z0-9-]+/)
      .filter((w) => w.length > 2),
  );
  return KNOWLEDGE.map((a) => ({
    a,
    score:
      a.keywords.filter((k) => words.has(k)).length * 2 +
      a.title
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => words.has(w)).length,
  }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, limit)
    .map((x) => x.a);
}
