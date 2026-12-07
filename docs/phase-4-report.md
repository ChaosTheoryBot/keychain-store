# Phase 4 report — Ecommerce

**Date:** December 6, 2026 (America/Chicago)  
**Branch:** `cursor/phase4-ecommerce-9076`  
**Status:** Ecommerce vertical implemented in-repo. **No Stripe keys invented. No production deploy.**

## What works

- **Configure page** (`/configure`): text, font, palette, size, shape, hole placement (shape-aware), quantity, NFC + HTTPS URL validation, notes, live server quotes
- **Pricing engine**: server-side, reads `pricing_tiers` (+ optional `pricing_discounts`); tiers 1 / 2–4 / 5–9 / 10–24 / 25+; NFC + complexity surcharges; never hardcoded in the frontend
- **Unsupported combos blocked** before quote/checkout (e.g. circle + top-left hole)
- **Order snapshot**: `order_items.configuration_snapshot` stores the exact approved configuration + priced quote
- **Stripe Checkout** (hosted): guest or signed-in email, shipping address collection, test-mode keys when provided
- **Webhook** `/api/webhooks/stripe`: signature verification, idempotent event ledger + payment row, marks order `paid`, queues `manufacturing_jobs` (consumer = Phase 5)
- **Success page** never fulfills — confirmation UI only
- **Order status** `/orders/[id]?token=…` for guests; account order history + reorder + account deletion
- **Shipping**: TypeScript provider interfaces only (`UnconfiguredShippingProvider`)
- Receipts: Stripe customer emails (platform), not custom SMTP

## Remaining configuration (owner)

1. Apply migration `supabase/migrations/20261207000000_phase4_ecommerce.sql`
2. Set Stripe **test** keys in `web/.env.local` / Cloudflare secrets:
   - `STRIPE_SECRET_KEY=sk_test_…`
   - `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_…`
   - `STRIPE_WEBHOOK_SECRET=whsec_…`
3. Point Stripe webhook to `{SITE_URL}/api/webhooks/stripe` for `checkout.session.completed`
4. Ensure `SUPABASE_SERVICE_ROLE_KEY` is set (order create + webhook + account delete)
5. Keep live keys (`sk_live_`) unused until launch readiness

## Limitations

- No real carrier labels/tracking yet (interfaces only)
- Shipping amount is `$0` at checkout until rate shopping (Phase 5)
- Manufacturing job **consumer** is Phase 5 — rows are queued only
- NFC programming/testing still physical / dashboard (Phase 5)
- Without Stripe/Supabase env, checkout and quotes return clear “not configured” errors
- Admin discount UI is DB/SQL only (no Phase 5 admin screens)

## Checks

Run from repo root / `web/`:

- `npm run lint`
- `npm run typecheck`
- `npm run test`
- `npm run build`
- `npm run build:worker`
