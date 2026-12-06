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
