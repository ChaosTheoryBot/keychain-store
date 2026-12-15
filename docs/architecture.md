# Architecture — Phase 1 Foundation

**Status:** researched and decided for Phase 1. No production deploy claimed; credentials not yet provided.

## 1. Cloudflare hosting decision

### Options evaluated (Dec 2026)

| Path | SSR / cookies / Route Handlers | Maturity | Fit for this app |
| --- | --- | --- | --- |
| **Static export → Cloudflare Pages** | No. Static HTML/assets only. | Stable | **Reject.** Auth SSR cookies, protected routes, Stripe webhooks, and AI API routes need a server. |
| **`@cloudflare/next-on-pages`** | Edge runtime only | Legacy | **Reject.** Superseded; incomplete App Router/Node support. |
| **`@opennextjs/cloudflare` → Workers** | Full Node.js-compatible Next.js on Workers (App Router, RSC, Route Handlers, Middleware, SSR, ISR, Server Actions) | Mature (1.x); uses real `next build` | **Choose for Phase 1.** |
| **vinext → Workers** | Most App Router features via Vite reimplementation | **Beta**; known gaps (Cache Components, build-time image/font pipeline) | Defer. Cloudflare recommends it for *new* apps, but vinext itself says OpenNext is the safer proven path. Revisit after Phase 4+. |

### Decision

**Host the Next.js storefront on Cloudflare Workers via `@opennextjs/cloudflare` (OpenNext).**

Reasons:

1. We need SSR cookie sessions (`@supabase/ssr`), server-verified admin guards, and future webhooks/API routes — static Pages cannot do this.
2. OpenNext adapts official `next build` output rather than reimplementing Next.js (vinext), so TypeScript/lint/build tooling stays standard.
3. Workers Static Assets serve hashed JS/CSS without burning the Worker request quota.

### Resource limits (document; do not silently enable paid)

| Limit | Workers Free | Workers Paid (~$5/mo) |
| --- | --- | --- |
| Requests | 100,000 / day | Unlimited (usage-billed) |
| CPU time / request | **10 ms** | Default 30s (up to 5 min) |
| Memory | 128 MB | 128 MB |
| Subrequests / request | 50 | 10,000 |
| Worker size | 64 MiB | 64 MiB |
| Static asset files | 20,000 | 100,000 |

**Implication:** OpenNext SSR commonly uses ~15–20 ms CPU even for cached pages. The free 10 ms CPU budget is likely insufficient for real auth/SSR traffic. Prefer developing against Free for smoke tests; **budget Workers Paid ($5/mo) before launch**. Configure a Workers spending limit. Never enable paid Cloudflare Images / R2 / Durable Objects without an explicit cost decision.

### Config in this repo

- `web/wrangler.jsonc` — Worker name, `nodejs_compat`, assets binding
- `web/open-next.config.ts` — OpenNext Cloudflare adapter
- Scripts: `npm run build` (Next), `npm run build:worker` (OpenNext), `npm run preview` (local Worker)

Deploy commands are documented in the Phase 1 report; **no deploy is performed without owner credentials**.

---

## 2. System architecture

```
┌─────────────────────────────────────────────────────────────┐
│  Cloudflare Workers (OpenNext) — Next.js storefront (web/)  │
│  Marketing · Auth SSR · Account · Admin · future APIs       │
└───────────────┬─────────────────────────────┬───────────────┘
                │                             │
                ▼                             ▼
┌───────────────────────────┐   ┌─────────────────────────────┐
│  Supabase                 │   │  Stripe (Phase 4)           │
│  Auth · Postgres · RLS    │   │  Checkout + signed webhooks │
│  Private Storage buckets  │   └─────────────────────────────┘
│  Job queue table          │
└─────────────┬─────────────┘
              │ poll / claim jobs (service role)
              ▼
┌─────────────────────────────────────────────────────────────┐
│  Python manufacturing worker (manufacturing/) — SEPARATE    │
│  Host: Fly.io shared-cpu (~$2–5/mo) preferred; Railway      │
│  Hobby as alternative. Never runs inside the Worker.        │
│  Geometry · mesh validation · STL/3MF · status updates      │
└─────────────────────────────────────────────────────────────┘
```

### Storefront (`web/`)

- Next.js 16 + strict TypeScript + Tailwind
- Central brand config: `web/src/config/brand.ts` (placeholder name + accent)
- Supabase browser + server clients; middleware refreshes session cookies
- Owner admin: `profiles.role = 'owner'` checked **server-side** (never client-only)

### Supabase

- Source of truth for users, designs, orders, inventory, jobs, audit
- RLS on every user-facing table; service role only for worker + privileged server paths
- Private storage buckets; signed URLs only
- Flexible `products` / `product_configurations` JSONB for future SKUs (magnets, charms, etc.)

### Manufacturing worker (`manufacturing/`)

- Independent Python package; **no import coupling** to the Next app
- Phase 1: placeholder package + README only (geometry lands in Phase 3)
- Talks to Supabase with the **service role** key (server-only secret)
- Pulls `manufacturing_jobs` with status `queued`, claims atomically, writes production files

### Job queue design

Use **Postgres as the queue** (no Redis required on free tier):

1. After payment verification (Phase 4), insert `manufacturing_jobs` row: `status = 'queued'`, `order_item_id`, payload snapshot, `attempts = 0`.
2. Worker `SELECT … FOR UPDATE SKIP LOCKED` (or RPC `claim_manufacturing_job`) → set `status = 'processing'`, `locked_at`, `locked_by`.
3. On success → `validated` / `ready_for_manual_approval` + rows in `production_files`.
4. On failure → increment `attempts`, store `last_error`; if under max retries → `queued` with backoff; else `failed` (paid order is never deleted).
5. Dashboard (Phase 5) surfaces failures; owner can retry.

Durable, visible, retryable. Long 3D work never runs in the customer HTTP request.

---

## 3. Auth model (Phase 1)

| Flow | Implementation |
| --- | --- |
| Signup / login / logout / password reset | Supabase Auth UI routes + server actions |
| Persistent sessions | `@supabase/ssr` cookie store + middleware refresh |
| Protected routes | `/account`, `/admin` — redirect if no session |
| Admin | Server component / layout checks `profiles.role === 'owner'` |

Without Supabase env vars, auth UI renders but actions return a clear “not configured” error — **no invented credentials**.

---

## 4. Security boundaries

- Secrets only in env / Cloudflare secrets / Supabase dashboard — never committed
- Customer uploads private by default
- Dev-only mocks (future AI/Stripe) must be labeled `DEV_ONLY` and impossible to enable via production env alone
- Privacy Policy + Terms pages shipped as **drafts needing legal review**

---

## 5. Phase boundary

**Phase 1 delivers:** docs, monorepo, schema+RLS, auth shell, storefront design, Cloudflare build target, tests.

**Not in Phase 1:** AI studio, manufacturing geometry, Stripe, production dashboard, real deploy.

---

## 6. Phase 2 — Design Studio

### AI image generation

- Interface: `web/src/lib/ai/types.ts` → `ImageGenerator`
- Production: `OpenAIImageGenerator` (server-side only; `OPENAI_API_KEY`)
- Dev: `DevOnlyMockImageGenerator` — labeled `DEV_ONLY` / `dev_only_mock`
  - Constructed only when `ALLOW_DEV_ONLY_MOCKS=true` **and** no API key **and** `NODE_ENV !== "production"`
  - Construction and `generate()` both throw if `NODE_ENV === "production"`

### Image prep

| Path | Location | Notes |
| --- | --- | --- |
| Request-path (Workers-compatible) | `web/src/lib/image-pipeline/` | Pure TS: bg removal, quantize, filament map, warnings |
| Python authority | `manufacturing/src/keychain_image_prep/` | Separate from geometry; Pillow; pytest |

Raw AI images never go straight to 3D — always through the manufacturable prep stage (max colors default 4, configurable).

### Cost controls

- Auth required (no unlimited anonymous generation)
- Per-user daily generation limit, min interval, daily spend cap
- `request_hash` dedupe for in-flight duplicates
- Provider retries with backoff
- Usage from `ai_generations` (RLS: own rows)

### Storage

Private buckets `customer-uploads` / `ai-outputs`; signed URLs only (`createSignedUrl`).

### 3D preview

R3F lightweight procedural keychain — labeled **Preview only — not final manufacturing geometry**. Rotate/zoom, front/back, color change, hole, size estimate.

---

## 7. Phase 4 — Ecommerce

### Pricing

- Authoritative amounts in Postgres `pricing_tiers` (and optional `pricing_discounts`)
- Pure engine: `web/src/lib/pricing/engine.ts` — frontend only displays API quotes
- Quote API: `POST /api/pricing/quote`
- Surcharges: NFC + complexity (color threshold); shipping separate

### Checkout & webhooks

```
Configure UI → POST /api/checkout/session → Stripe hosted Checkout
       → customer pays → Stripe webhook (signed)
       → fulfillPaidCheckout (idempotent) → orders.status=paid
       → insert manufacturing_jobs (queued) → Phase 5 worker
```

- Guest checkout (`orders.user_id` null) + optional account
- `orders.public_token` for guest status links
- Success page (`/checkout/success`) is **UI only** — never fulfills
- `stripe_webhook_events` + `payments.idempotency_key` prevent double processing
- Fulfill on `checkout.session.completed` and `async_payment_succeeded` only when `payment_status` is paid; handle expired / async failure / refunds
- Requires `SUPABASE_SERVICE_ROLE_KEY` for privileged writes

### Stripe safety

- Empty keys → clear 503 “not configured”
- No production mocks that look like real charges
- Test mode (`sk_test_`) until owner supplies live keys deliberately
- `sk_live_` refused outside `NODE_ENV=production` unless `ALLOW_STRIPE_LIVE=true`

### Shipping (prepare only)

- Interfaces in `web/src/lib/shipping/` — `ShippingLabelProvider`
- Default `UnconfiguredShippingProvider` throws until carrier credentials exist
- Phase 5 records shipping status / tracking manually on the admin order page

---

## 8. Phase 5 — Production automation

### Durable job consumer

Postgres remains the queue (`manufacturing_jobs` + `claim_manufacturing_job` /
`complete_manufacturing_job` / `requeue_manufacturing_job` RPCs).

```
Stripe webhook → jobs status=queued
       → Python worker (Fly.io preferred) claims FOR UPDATE SKIP LOCKED
       → download private artwork → keychain_manufacturing.run_job
       → upload STL/3MF/preview to private buckets
       → status Needs Review | Validated | Ready for Manual Approval | Failed
```

- Package: `manufacturing/src/keychain_worker/`
- Hosting: **Fly.io shared-cpu** (~$2–4/mo) with `Dockerfile`, `fly.toml`,
  `scripts/run-worker.sh`, local `scripts/run-worker-local.sh`
- Retries: exponential backoff via `available_at`; exhausted → visible `failed`
- **Never** deletes a paid order; **never** sets `approved_for_printing` or
  `print_ready=true` from the worker
- Long geometry work **never** runs inside Next.js / Cloudflare HTTP requests

### Owner admin dashboard

- Routes under `/admin` (layout re-checks `profiles.role = owner` server-side)
- Overview: orders by stage, pending designs, job statuses, printing queue,
  failed jobs, print batches, NFC programming/testing, messages
- Order detail: signed downloads (STL / 3MF / artwork), approve / print / QC /
  ship buttons with enforced transitions + `audit_logs`
- Filament inventory + pricing tier/discount editors
- APIs under `/api/admin/*` use `requireAdminApi` (401/403)

### Status honesty

QC labels match spec §19. “Approved for Printing” is owner-only after review.
NFC flags are tracking only — do not advertise NFC ready until physically tested.

---

## 9. Phase 6 — Launch preparation (no deploy)

### Security

- Local Postgres RLS suite: `supabase/tests/run-rls-local.sh` (auth/storage stubs; no cloud keys)
- Admin APIs: `requireAdminApi`; signed downloads path-traversal rejected; private buckets only
- Stripe webhook signature required; live keys blocked outside production unless `ALLOW_STRIPE_LIVE=true`
- `ALLOW_DEV_ONLY_MOCKS` / DEV_ONLY studio session refused when `NODE_ENV=production`
- Secret-pattern scan in `web/src/__tests__/security-launch.test.ts`

### E2E / journey

- Vitest journey with Stripe + OpenAI mocked **in test code only**: `customer-journey.test.ts`
- Playwright desktop + mobile: `web/e2e/` (`npm run test:e2e`)

### Performance

- Three.js preview is `next/dynamic` (`ssr: false`); mobile preview drops HDR Environment + ContactShadows, lowers DPR
- Bundle report: `npm run analyze:bundle` after `npm run build`

### Cloudflare / domain

- `web/wrangler.jsonc` documents secrets, custom domain `customkeyworks.com`, Workers Paid expectation
- Owner steps: `docs/launch-checklist.md` — **not production-ready until owner completes it**
