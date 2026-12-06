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

- ✅ Dockerfile, Render blueprint, Vercel config, CI (`ci.yml`) and gated deploy (`deploy.yml`) written
- ✅ Production bundle started locally with `NODE_ENV=production`: env validation, index check, health/ready, security headers, CORS
- ⏳ Docker image build — runs in CI only (Docker unavailable on the development machine)
- ⏳ Hosting accounts, DNS, TLS, secrets, monitoring alerts, backup restore drill — see `deployment.md`
- ❌ **Not deployed**: no live URL exists

## Quality (Module 28)

- ✅ Dashboard query consolidation + supporting indexes (query plans asserted by tests; see `performance-report.md`)
- ✅ SEO: per-page titles/descriptions/canonical, Open Graph, Schema.org Event and Organization JSON-LD, `noindex` on private/auth/token pages, sitemap (`/api/v1/seo/sitemap.xml`), generated `robots.txt`
- ✅ Accessibility: automated axe (WCAG 2.0–2.2 A/AA rules) on 17 pages at phone and desktop widths, 0 violations after fixes; reflow at 4 widths (see `accessibility.md`)
- ⏳ Manual screen-reader pass (NVDA/VoiceOver) before launch
- ⏳ Submit the sitemap in Google Search Console after deployment

## Before enabling live payments

1. Razorpay live keys and webhook secret in the host's secret store only.
2. Production webhook URL configured and a test event received (signature verified).
3. One real low-value purchase and refund in production, reconciled against the Razorpay dashboard.
4. Finance owner sign-off.
