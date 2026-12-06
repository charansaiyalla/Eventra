# AI integration (Module 25)

## Architecture

```
features (description, marketing, insights, support)
        │  only through
        ▼
AiService ── limits per user/org · usage records · error mapping
        │  AiProvider interface (provider-neutral)
        ▼
AnthropicProvider ── official @anthropic-ai/sdk, structured outputs (Zod)
```

- `server/src/modules/ai/ai-provider.ts`: the `AiProvider` interface and the
  Claude implementation (`client.messages.parse` + `zodOutputFormat`, so the
  response is constrained to a schema and parsed by the SDK). Request timeout
  `AI_TIMEOUT_MS`; the SDK retries 429/5xx/connection errors twice with backoff
  (generation has no side effects, so retries are safe). Errors map to
  `AI_TIMEOUT`, `AI_RATE_LIMITED`, `AI_UNAVAILABLE`, `AI_REFUSED` (`stop_reason:
refusal`), `AI_INVALID_OUTPUT` (unparseable or `max_tokens`), `AI_NOT_CONFIGURED`
  (no key / rejected key). Effort is set to `medium` for copywriting and summaries.
- `ai.service.ts`: the only gateway. Enforces `AI_USER_DAILY_LIMIT` and
  `AI_ORG_DAILY_LIMIT` (UTC day, `429 AI_LIMIT_REACHED`), records every request
  in `ai_usage`, and converts provider failures into safe API errors.
- Swapping providers = one new `AiProvider` implementation. Tests use
  `FakeAiProvider` (tests only); the real SDK is also exercised against a local
  stub HTTP server (`tests/unit/ai.test.ts`) — no network in tests.

## Configuration

| Variable                                           | Default           | Notes                                      |
| -------------------------------------------------- | ----------------- | ------------------------------------------ |
| `AI_PROVIDER`                                      | `none`            | `anthropic` enables AI                     |
| `AI_API_KEY`                                       | —                 | Anthropic API key (server only)            |
| `AI_MODEL`                                         | `claude-opus-5-5` | any Claude model id                        |
| `AI_BASE_URL`                                      | —                 | optional gateway/proxy                     |
| `AI_TIMEOUT_MS`                                    | `45000`           | per request                                |
| `AI_USER_DAILY_LIMIT` / `AI_ORG_DAILY_LIMIT`       | `40` / `300`      |                                            |
| `AI_INPUT_USD_PER_MTOK` / `AI_OUTPUT_USD_PER_MTOK` | `4` / `20`        | cost estimates only                        |
| `SUPPORT_EMAIL`                                    | —                 | shown when the support assistant escalates |

Without a key every AI endpoint answers `503 AI_NOT_CONFIGURED`, and the rest of
Eventra is unaffected: recommendations and the knowledge-base support answers
don't need AI at all.

## Safety

- **Prompt injection:** user text only ever appears JSON-encoded inside
  `<untrusted_input>` in the user turn; the system prompt declares it data and
  forbids following instructions in it; delimiter look-alikes are neutralised;
  control characters stripped; lengths capped. The model has **no tools**: it
  can't read records, call APIs or act.
- **Output validation:** schema validation by the SDK, then clamping (lengths,
  counts, tag format) and a claim scan (`unsupportedClaims`) that lists prices,
  discounts, dates, times, links, emails, phone numbers and urgency phrases not
  present in the supplied facts as **warnings** shown to the organizer.
- **Data minimisation:** no passwords, tokens, payment data or customer
  personal data is sent for organizer features (insights are aggregates only).
  The support assistant receives only the signed-in user's own booking summary
  (reference, event title, statuses), read by ownership-scoped queries.
- **Usage records** store user, organization, feature, provider, model, tokens,
  estimated cost (µUSD), latency and status — **never prompts or responses**;
  TTL 400 days.

## Features

| Feature           | Endpoint                                                                     | Permission                  | Notes                                                                                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event description | `POST /organizations/:id/ai/event-description`                               | `event.update`              | summary, description, highlights, selling points, tags, social post; editor "Write with AI" copies fields into the form only on explicit Use/Replace; nothing is saved until the event is saved                |
| Marketing copy    | `POST /organizations/:id/ai/marketing`                                       | `marketing.manage`          | 7 kinds, 1–3 variations, uses the org's own event facts; Copy or "Save as campaign draft" (still needs preview + confirmed send)                                                                               |
| Sales insights    | `POST /organizations/:id/ai/insights`                                        | `analytics.read`            | real metrics from analytics/finance/coupons/check-in (each by its own permission) + AI interpretation citing metric keys; no AI call below 10 unique visitors and 3 bookings; cached 6 h (`ai_insights`)       |
| Recommendations   | `GET /recommendations`                                                       | optional auth               | deterministic and explainable, no AI provider: public on-sale upcoming events scored by the caller's own saved/booked categories, profile city, date and popularity; excludes the caller's saved/booked events |
| Support assistant | `POST /support/assistant`                                                    | optional auth               | grounded in `support-knowledge.ts`; signed-out → knowledge base only; links limited to an allowlist; escalation text; AI failure → knowledge-base fallback                                                     |
| Usage             | `GET /organizations/:id/ai/usage`, `GET /ai/usage/me`, `GET /admin/ai-usage` | member / self / super admin |                                                                                                                                                                                                                |

## Not done / limits

- Refusal fallbacks to another model are not configured (structured-output
  calls fail with `AI_REFUSED` and the UI asks the user to rephrase).
- Recommendations don't use browsing history (no consent model for it).
- The support knowledge base is curated in code; there is no admin editor.
- Cost figures are estimates from configured list prices.
