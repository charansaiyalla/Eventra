# Analytics, reviews, notifications, marketing and reports (Module 23)

New permissions: `analytics.read` (Event Manager, Finance Manager, Admin, Owner)
and `marketing.manage` (Event Manager, Admin, Owner). System roles re-sync at
startup, so existing organizations get them automatically.

## Event analytics

- The public event page sends `POST /events/:slug/views` `{ visitorId? }` once
  per page load. `visitorId` is a random UUID kept in the browser's
  localStorage (no cookie). Without it, a hash of IP + user agent is used.
- **Privacy:** browsers sending `DNT: 1` or `Sec-GPC: 1` are not counted at all.
  The visitor key is turned into `HMAC(secret, day + key)`: not reversible, not
  linkable across days or events. No IP address, user agent or user id is
  stored. Visitor rows (`event_visitor_days`) expire after 35 days; only daily
  totals (`event_daily_stats`) are kept.
- **Deduplication:** a new visitor that day counts as a view and a unique
  visitor; repeat loads within 30 minutes don't count; later loads count as a
  view only.
- `GET /organizations/:orgId/analytics?from&to&eventId` (`analytics.read`):
  views, unique visitors (per event per day), checkouts started (reservation
  groups), confirmed bookings, tickets sold, conversion = bookings ÷ unique
  visitors, daily series, top events and ticket types. Sales figures need
  `booking.read` as well.
- `AnalyticsService.platformOverview()` is the platform-wide foundation used by
  the super-admin dashboard (Module 24).

## Reviews

- Only users with a **checked-in (used) ticket** for the event can review it;
  one review per user per event (unique index).
- Statuses: `pending → published | rejected`, `published ⇄ hidden`,
  `published|hidden → rejected`. Default **pre-moderation** (new and edited
  reviews are pending); Module 24 platform settings can switch to
  post-moderation.
- Public list shows published reviews only, with first name + initial, average
  and star distribution. Reports: one per user per review, never on your own;
  the moderation queue sorts by report count.
- APIs: `GET /events/:slug/reviews`, `GET|POST /events/:slug/reviews/me|`,
  `PATCH|DELETE /reviews/:id` (author), `POST /reviews/:id/report`,
  `GET /organizations/:orgId/events/:eventId/reviews` (`event.read`, read-only, no
  reviewer emails), `GET /admin/reviews`, `POST /admin/reviews/:id/moderate`
  (super admin; audited; author notified in-app).

## In-app notifications

- `notifications` collection (TTL 180 days), owner-only APIs:
  `GET /notifications?unread&page`, `GET /notifications/unread-count`,
  `POST /notifications/:id/read`, `POST /notifications/read-all`,
  `GET|PUT /notifications/preferences`.
- Triggers come from real committed events through the **outbox** handlers that
  already send emails: booking confirmed, tickets issued, payment failed, refund
  processing/succeeded/failed/rejected, event cancelled, review published or
  rejected. Each has a dedupe key, so outbox retries never duplicate.
- Preferences: transactional notices are always delivered; review notices can be
  muted; **marketing email is off by default** and requires explicit consent
  (timestamped, audited as `marketing.consent_given` / `_withdrawn`).
- UI: header bell with unread badge (list fetched on open), `/account/notifications`,
  Settings → Notifications.

## Marketing

- Coupon performance (`GET /organizations/:orgId/marketing/coupons`): redemptions,
  discount given and confirmed-booking revenue per Module 17 coupon.
- Campaigns (`/organizations/:orgId/marketing/campaigns`, `marketing.manage`):
  draft → (preview) → confirmed send → `sending` → `sent | failed`; drafts can
  be cancelled.
  - Audience: attendees of one event, or all past customers of the organization.
  - **Eligible = active account ∧ marketing consent ∧ not unsubscribed from this
    organizer.** Re-checked per recipient at delivery time.
  - `GET …/:id/preview` renders the email and the exact eligible count;
    `POST …/:id/send` requires `{ confirm: true, expectedRecipients }` equal to
    the current count (else `RECIPIENTS_CHANGED`).
  - Rate limit: 3 sends per organization per 24 h (`CAMPAIGN_RATE_LIMITED`).
  - Delivery: recipients frozen in `campaign_recipients`, sent in batches of 50
    by the `campaign.deliver` outbox handler with Resend idempotency key
    `campaign-<id>-<user>`; status counts (sent / skipped / failed) tracked.
  - Body is plain text, HTML-escaped; every email has an unsubscribe link.
- Unsubscribe: signed token (HMAC) → `/unsubscribe?token=…` page →
  `POST /marketing/unsubscribe` (one click, no sign-in, idempotent, audited).

## Reports

`GET /organizations/:orgId/reports` lists the reports the member may export;
`GET /organizations/:orgId/reports/:type.csv?from&to&eventId`:

| Report    | Permission         | Rows                                            |
| --------- | ------------------ | ----------------------------------------------- |
| sales     | `booking.read`     | bookings with customer, totals, refunds, coupon |
| attendees | `checkin.read`     | issued tickets with holder, status, check-in    |
| checkins  | `checkin.read`     | check-in log                                    |
| coupons   | `marketing.manage` | coupon performance                              |

CSV uses the formula-injection guard from Module 22, max 50 000 rows, 10/min.

## Not included

No push notifications (in-app + email only), no SMS, no scheduled campaigns,
no A/B tests or open/click tracking (no tracking pixels by design).
