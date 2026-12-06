# Demo guide

A walkthrough of Eventra on a **local** installation, for customers, organizers
and a super admin. Everything below uses local test data: no real people, no real
payments. Never run the seed or these steps against a production database.

## 1. Prepare a local environment

```bash
pnpm install
pnpm infra:up                               # local MongoDB replica set + Redis
pnpm db:indexes apply
pnpm --filter @eventra/server dev:seed      # categories, a demo organizer, venues, 10 published events
pnpm dev                                    # http://localhost:5173
```

- The seed creates the organizer account `organizer@eventra.local`; its generated
  password is appended to the git-ignored `server/.dev-credentials.txt`
  (never printed). It invents no sales, reviews or popularity.
- Customer accounts: register in the app with any address on a domain you
  control or a local test address. Without `RESEND_API_KEY` the verification
  email is written to `server/.dev-mailbox/`; open it and follow the link.
  Alternatively `pnpm --filter @eventra/server dev:user --email you@example.test`
  creates a verified account (password in `.dev-credentials.txt`).
- Super admin: promote one local account in `mongosh`:
  `db.users.updateOne({ email: "you@example.test" }, { $set: { platformRole: "super_admin" } })`
  then sign out and back in.
- Payments: with no Razorpay keys, paid checkout says payments are unavailable;
  use **free** ticket types for the full journey. With Razorpay **test** keys
  (`rzp_test_…`) in `server/.env`, use Razorpay's published test cards/UPI ids;
  no money moves. Webhooks need a tunnel to your machine (see `payments.md`).
- QR scanning needs a camera (phone on the same network or a laptop webcam) or
  the manual code entry in the scanner page.

## 2. Customer scenario

1. Open `/` — featured/upcoming rows show the seeded events; search for a city or
   keyword from the hero.
2. `/events` — filter by category, city, date, price; open an event page (details,
   map link, policies, organizer).
3. Save the event to the wishlist (heart), then open **Account → Wishlist**.
4. Choose a quantity and **Reserve tickets** — a 10-minute hold starts (timer on
   the checkout page); inventory is held atomically.
5. Apply a coupon if the organizer created one (step 3.4), review the quote and
   confirm. Free orders confirm immediately; paid orders open Razorpay test checkout.
6. **Account → Tickets**: each ticket has a QR code and a PDF download; the
   confirmation email (dev mailbox) includes the tickets.
7. **Account → Bookings → booking**: refund eligibility follows the event's
   refund policy; request a cancellation/refund to see the `refund_pending` flow.
8. Notifications (bell) record confirmations and refund decisions.

## 3. Organizer scenario

Sign in as `organizer@eventra.local` (or create your own organization from
**For organizers**).

1. **Dashboard** — event counts, upcoming events with sold/checked-in figures,
   30-day sales and revenue (permission-dependent).
2. **Events → New event** — the editor walks through details, schedule, location,
   media (Cloudinary required for images), tickets and policies; publish rules are
   checked before publishing. With an AI key configured, the description assistant
   drafts copy that you edit before saving.
3. **Tickets** — add free and paid ticket types with sales windows and limits.
4. **Coupons** — create a percentage or fixed coupon with usage limits.
5. **Bookings** — search and open the customer's booking; **Refunds** — approve or
   reject the request from step 2.7.
6. **Check-in** — open the scanner for the event and scan the customer's QR from
   step 2.6: the first scan admits, a second scan reports _already used_;
   **Attendees** shows the status and allows reversing a mistaken check-in.
7. **Finance** — captured, refunded and net amounts with CSV export;
   **Analytics**, **Marketing** (campaign to opted-in customers; emails go to the
   dev mailbox), **Reports** (CSV).
8. **Team** — invite a member with a limited role (e.g. check-in staff) and sign in
   as them to see the permission-gated navigation.

## 4. Super admin scenario

Sign in with the promoted account and open `/admin`.

1. **Dashboard** — platform totals and the work queues (pending verifications,
   event reviews, reports, review moderation, payment exceptions, failed outbox
   messages).
2. **Organizations** — verify the demo organization; suspend and restore it (its
   events disappear from discovery and the sitemap while suspended).
3. **Moderation** — review flagged events; hide/restore with a reason.
4. **Reviews** — moderate customer reviews.
5. **Oversight** — payments and refunds across organizations.
6. **Users** — search, view sessions/memberships, suspend a test user.
7. **Settings** — feature flags and maintenance mode (writes are refused with a
   banner while enabled); **Plans**; **AI usage** when AI is configured.
8. Every action above is written to the immutable audit log.

## 5. Reset

`docker compose down -v` deletes the local database and Redis data; run the
setup again for a clean demo.
