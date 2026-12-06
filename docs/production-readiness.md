# Production-readiness checklist

Legend: ✅ done and verified · ⚙️ implemented, needs credentials/config · ⏳ manual step · ❌ not done.

## Application

- ✅ Authentication, sessions, RBAC, tenant isolation (tests: auth, rbac, hardening IDOR sweep)
- ✅ Atomic inventory, no overselling (concurrency tests, load test)
- ✅ Payment verification, webhooks, reconciliation (tests with Razorpay test algorithm) — ⚙️ live keys
- ✅ Refund consistency (tests) — ⚙️ live refunds
- ✅ Idempotent background work (outbox, sweeps)
- ✅ Ticket security and concurrent check-in
- ✅ Error handling (production hides internals)
- ✅ Automated tests: unit, DB integration, concurrency, E2E, coverage gates
- ⚙️ Email (Resend), media (Cloudinary), Google sign-in, AI (Anthropic): configured by env
- ✅ Security audit — no open Critical/High (see `security-audit.md`)
- ✅ Dependency audit clean (2026-12-06)

## Operations (Module 27)

See `deployment.md` for CI/CD, Docker, environment, monitoring, backups.

## Before enabling live payments

1. Razorpay live keys and webhook secret in the host's secret store only.
2. Production webhook URL configured and a test event received (signature verified).
3. One real low-value purchase and refund in production, reconciled against the Razorpay dashboard.
4. Finance owner sign-off.
