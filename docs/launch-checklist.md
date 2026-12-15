# Launch checklist — Custom Keyworks

**Honest scope:** this checklist is what the **owner** must do before claiming production readiness. Agents cannot deploy, invent credentials, or complete physical printer/NFC verification. Phases 1–5 code is on `main`; Phase 6 adds tests, security hardening, performance work, and this doc.

Domain: **customkeyworks.com** · Support mailbox: **hello@customkeyworks.com**

---

## A. Supabase

- [ ] Create Supabase project (free tier OK initially)
- [ ] Apply migrations **in order** (SQL editor or CLI):
  1. `supabase/migrations/20261206120000_phase1_foundation.sql`
  2. `supabase/migrations/20261206200000_phase2_studio.sql`
  3. `supabase/migrations/20261207000000_phase4_ecommerce.sql`
  4. `supabase/migrations/20261207120000_phase5_production.sql`
  - If a consolidated `supabase/all-migrations.sql` exists from another PR, prefer that single apply **only after** confirming it matches the four files above.
- [ ] Auth → URL Configuration: Site URL `https://customkeyworks.com` (use `http://localhost:3000` while developing locally); redirect URLs include `https://customkeyworks.com/**` and `http://localhost:3000/**`
- [ ] Copy Project URL + public key via **Connect → `.env.local`** (or Project Settings → API): `NEXT_PUBLIC_SUPABASE_URL` and either `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` (app accepts either; never commit real values)
- [ ] Copy **service_role** key → `SUPABASE_SERVICE_ROLE_KEY` (server + manufacturing worker only; never expose to the browser, never paste into chat, never commit)
- [ ] Confirm Storage buckets are **private**: `customer-uploads`, `ai-outputs`, `production-files`, `manufacturing-previews`
- [ ] Set owner: `OWNER_EMAILS=you@…` in env and/or `update profiles set role = 'owner' where email = '…'`
- [ ] Optional: re-run local RLS suite against cloud with two real users (see `supabase/tests/rls_policies.md`)

---

## B. Stripe (test, then live)

### Test mode first

- [ ] Create Stripe account; stay in **Test mode**
- [ ] Set `STRIPE_SECRET_KEY=sk_test_…` (required). Optional publishable: `STRIPE_PUBLISHABLE_KEY` (Cursor Apps) or `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (local Next)
- [ ] Webhook endpoint (until custom domain is live) → `https://custom-keyworks.apps.grok.bot/api/webhooks/stripe`  
  After DNS: `https://customkeyworks.com/api/webhooks/stripe`  
  Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`
- [ ] Copy signing secret → `STRIPE_WEBHOOK_SECRET=whsec_…`
- [ ] Place a real test Checkout order; confirm order → `paid` on Admin → Orders **only** after the webhook (not from `/checkout/success`). 2D pivot does not enqueue manufacturing jobs.
- [ ] Stripe Tax: set head office in Dashboard → Tax → Settings; add registrations where you collect; code already sends `automatic_tax.enabled` (no tax collected without an active registration)
- [ ] Confirm shipping amounts (`SHIPPING_US_CENTS` / `SHIPPING_CA_CENTS` or defaults) match real postage
- [ ] Enable Stripe customer emails / receipts in Dashboard
- [ ] Site must be **public** (not private Grok Build access) for Stripe business/website review; footer must show Pricing, Shipping, Returns & Refunds, Privacy, Terms, Contact; policy must state custom made / all sales final

### Live mode (launch day)

- [ ] Complete Stripe business verification / payouts
- [ ] Switch keys to `sk_live_` / `pk_live_` **only** in production hosting secrets
- [ ] Create a **live** webhook with the same path; new `whsec_…`
- [ ] Do **not** put live keys in local `.env` unless `ALLOW_STRIPE_LIVE=true` (blocked by default outside `NODE_ENV=production`)

---

## C. Cloudflare Workers (OpenNext)

- [ ] Cloudflare account + Workers **Paid** plan (~$5/mo) — Free 10 ms CPU is insufficient for OpenNext SSR
- [ ] Set a **Workers spending limit** in the dashboard
- [ ] Install Wrangler locally; authenticate with **your** token (agents must not invent tokens)
- [ ] From `web/`: `npm run build:worker` then `npx wrangler deploy` (repo `npm run deploy` refuses on purpose)
- [ ] Set secrets: `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `OPENAI_API_KEY`, optional `OWNER_EMAILS`
- [ ] Set public vars: `NEXT_PUBLIC_SITE_URL=https://customkeyworks.com`, Supabase URL + anon/publishable key, Stripe publishable key
- [ ] Confirm `ALLOW_DEV_ONLY_MOCKS` is **unset/false** in production
- [ ] Smoke: home, login, studio (with OpenAI key), configure, test Checkout, webhook

Config reference: `web/wrangler.jsonc`, `web/open-next.config.ts`, `docs/architecture.md` §1.

---

## D. Custom domain DNS (customkeyworks.com)

- [ ] Register/transfer domain if needed (~$10–15/yr)
- [ ] Point DNS at Cloudflare (nameservers or CNAME to Workers custom domain)
- [ ] Workers → Domains & Routes → attach `customkeyworks.com` and `www` (redirect www → apex or vice versa)
- [ ] Confirm HTTPS (Cloudflare Universal SSL)
- [ ] Update Supabase Auth redirect URLs and Stripe webhook URL to the production host
- [ ] Set `NEXT_PUBLIC_SITE_URL=https://customkeyworks.com`

---

## E. Manufacturing worker (Fly.io or equivalent)

- [ ] Provision Fly (preferred) or Railway/Render paid worker — **not** Cloudflare Workers
- [ ] Set `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) + `SUPABASE_SERVICE_ROLE_KEY`
- [ ] Deploy `manufacturing/` (`fly.toml`, Dockerfile) or run `manufacturing/scripts/run-worker.sh` on a always-on host
- [ ] Confirm a paid test order’s job moves `queued → processing →` QC status without deleting the order
- [ ] Confirm failed jobs remain visible (`failed` + `last_error`)

---

## F. OpenAI

- [ ] Create OpenAI project; set usage **budget/cap**
- [ ] Set `OPENAI_API_KEY` on the Workers environment (server only)
- [ ] Tune `STUDIO_*` rate limits if needed
- [ ] Verify production refuses `ALLOW_DEV_ONLY_MOCKS` (no silent mock)

---

## G. Mailbox hello@customkeyworks.com

- [ ] Create mailbox / Google Workspace / Cloudflare Email Routing for `hello@customkeyworks.com`
- [ ] Point Privacy/Terms contact + brand `supportEmail` at this address
- [ ] Optional: transactional email provider (Resend/Postmark) for non-Stripe mail; Auth can use Supabase SMTP

---

## H. Legal review

- [ ] Lawyer/owner review of `/privacy` and `/terms` drafts before advertising the shop as live
- [ ] Confirm claims match supported options only (no “print-ready guaranteed”, no NFC ready until physical test)
- [ ] Copyright / prohibited-content handling process documented for the owner

---

## I. Physical Bambu Studio verification (3MF)

- [ ] Download a validated job’s 3MF/STL from the admin dashboard (signed URL)
- [ ] Open in **Bambu Studio** on the P1S + AMS workflow you actually use
- [ ] Confirm material/color separation matches expectations **or** follow `docs/manufacturing.md` import/assembly procedure
- [ ] Print one article; QC against mesh validation notes
- [ ] **Do not** tell customers files are “fully print-ready” until this pass succeeds for your profiles

---

## J. NFC physical test

- [ ] Program a real thin NFC sticker with a test HTTPS URL
- [ ] Mount surface (and recessed if you offer it) on a printed sample
- [ ] Phone read test; track programming/testing in admin NFC fields
- [ ] Only then advertise NFC upgrade as available/reliable

---

## K. Final go-live gate

- [ ] All of A–J that apply are checked
- [ ] Stripe **live** webhook green on a $ real / small live charge you accept
- [ ] Admin dashboard usable with your owner account
- [ ] Monitoring: Cloudflare analytics + Supabase logs + Stripe dashboard
- [ ] Rollback plan: previous Worker version + disable Checkout (`STRIPE_SECRET_KEY` remove) if needed

**Until the owner completes the rows above, the platform is not production-ready.**
