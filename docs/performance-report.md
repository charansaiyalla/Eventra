# Performance test report (Module 26)

## Environment

- Workstation: Windows 11, single machine (API, MongoDB and load generator share CPU).
- MongoDB 8.2, single-member replica set (`rs0`), local disk.
- One Node.js 22 API process, no Redis (in-process maintenance), rate limits disabled for the test instance.
- Tool: autocannon, 20 concurrent connections, 10 s per scenario.
- Dataset (`eventra_perf`, created and dropped by the script): 1 organization, 30 published events
  (31 ticket types), 240 customers, 20 paid + 20 free confirmed bookings with issued tickets.
- Script: `server/tests/perf/load.ts` (`pnpm --filter @eventra/server perf`). Never point it at production.

## Results (2026-12-06)

| Scenario                                                    | Requests | Req/s | p50 ms | p97.5 ms | p99 ms | Errors | Non-2xx |
| ----------------------------------------------------------- | -------: | ----: | -----: | -------: | -----: | -----: | ------: |
| GET homepage feed (`/marketplace/home`)                     |    1,328 |   133 |    145 |      210 |    247 |      0 |       0 |
| GET event search (`/events?q=concert`)                      |    3,120 |   312 |     63 |       77 |     83 |      0 |       0 |
| GET event detail                                            |    3,740 |   374 |     51 |       74 |     90 |      0 |       0 |
| POST login (Argon2 hashing)                                 |    1,032 |   103 |    191 |      251 |    262 |      0 |       0 |
| POST reservation — 200 distinct customers, same ticket type |      200 |    40 |     74 |    2,569 |  3,176 |      0 |       0 |
| POST QR verification (scan)                                 |    1,538 |   154 |    125 |      175 |    188 |      0 |       0 |
| GET attendee list                                           |    1,759 |   176 |    109 |      151 |    245 |      0 |       0 |
| GET organizer dashboard                                     |      480 |    48 |    385 |      644 |    644 |      0 |       0 |
| GET super admin dashboard                                   |      457 |    46 |    423 |      656 |    684 |      0 |       0 |

Notes:

- A first run of the reservation scenario reused 40 customers and got 409
  `ACTIVE_RESERVATION_EXISTS` for repeats — the intended one-hold-per-customer rule —
  so the scenario was changed to one reservation per distinct customer. All 200 succeeded
  and the ticket type's counters stayed exact (no overselling).
- The reservation tail latency comes from MongoDB write conflicts on a single hot
  inventory document; the transaction helper retries them. Different ticket types don't contend.
- Login cost is dominated by Argon2 (deliberately slow).
- QR scans after the first return `already_used`; the measured path includes the hash lookup,
  status check and log write.

## Interpretation and limits

- These are single-machine numbers with the load generator on the same host; they show
  relative cost and correctness under concurrency, **not** production capacity. No scalability
  limit is claimed.
- Candidates for optimisation (Module 28): dashboards (aggregations), homepage feed.
- Worker behaviour: background jobs ran in-process (no Redis); outbox dispatch, expiry and
  reconciliation are idempotent and covered by DB tests rather than load tests.

## Module 28 optimisation

### Changes

- **Organizer dashboard** (`StudioService.dashboard`): the events, sales and revenue
  sections now run concurrently instead of one after another; the two ticket
  counters come from one grouped aggregation; the 30-day captured total is
  derived from the daily buckets (one payment aggregation instead of two); the
  inventory/check-in lookups are skipped when there are no upcoming events.
- **Super admin dashboard / platform overview** (`AnalyticsService.platformSnapshot`):
  one grouped query per collection instead of one query per number (users via
  `$facet`, organizations and events via conditional sums, bookings count + ticket
  sum together, captured total from the daily series); the moderation queue size
  and pending verifications reuse those results. 20 queries per request → 10.
- **Indexes** (applied by `db-indexes apply`): `bookings.org_confirmed`
  `{organizationId, confirmedAt}`, `bookings.confirmed_recent` `{confirmedAt}`,
  `payments.org_status_captured` `{organizationId, status, capturedAt}`,
  `payments.needs_review` (partial, `needsReview: true`).
  `server/tests/db/query-plans.test.ts` asserts with `explain()` that the dashboard
  queries use them (IXSCAN, no COLLSCAN).
- **No caching was added** to these endpoints: they include payment and refund
  figures, which must not be served stale.
- `PERF_ONLY` lets the load script run selected scenarios.

### Before / after (same machine and dataset, 20 connections, 10 s)

| Scenario                  | Before req/s | Before p50 / p97.5 ms | After req/s | After p50 / p97.5 ms |
| ------------------------- | -----------: | --------------------: | ----------: | -------------------: |
| GET organizer dashboard   |           44 |             424 / 588 |          48 |            390 / 583 |
| GET super admin dashboard |           43 |             437 / 718 |          53 |            367 / 773 |
| GET homepage feed         |          126 |             153 / 220 |         130 |            149 / 219 |

Interpretation: on this tiny dataset the dashboards are bound by the number of
round trips through the 20-connection pool on a shared CPU, so fewer queries help
throughput modestly (admin +23 % req/s, organizer +9 %); tail latency varies by
±10–15 % between runs on this workstation (the admin p97.5 rose within that noise).
The new indexes matter as data grows (they replace scans of all of an
organization's bookings/payments) and are verified by query plans, not by this
benchmark. The homepage feed was already parallel and indexed; it was left
unchanged (no stale-data caching).

### Client bundle

Routes are lazy-loaded; React, React Router and data libraries are split into
long-lived vendor chunks. Production build (`pnpm --filter @eventra/client build`):
the home page's initial JavaScript + CSS is about **232 KB gzip** (React 75 KB,
app entry 32 KB, router 30 KB, data 31 KB, CSS 11 KB, the rest small shared
chunks). The QR scanner library (jsQR, 141 KB raw) loads only on the scanner page.
