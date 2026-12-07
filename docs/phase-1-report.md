# Phase 1 report — Foundation

**Date:** December 6, 2026 (America/Chicago)  
**Branch:** `cursor/phase1-foundation-7af5`  
**Status:** Foundation implemented in-repo. **No production deploy performed.** No secrets invented.

## What works

- Architecture decision: **OpenNext → Cloudflare Workers** (not static Pages; vinext deferred as beta)
- Cost breakdown documented
- Monorepo: `web/` (Next 16 + strict TS + Tailwind), `manufacturing/` placeholder Python package
- Central brand config (`web/src/config/brand.ts`) — **Custom Keyworks** (`customkeyworks.com`), accent teal
- Supabase migration with full normalized schema (section 18), indexes, RLS, private buckets, pricing tiers, filament seed, `claim_manufacturing_job`
- Auth UI: signup, login, logout, password reset; SSR cookie refresh middleware; `/account` + `/admin` with server-side owner guard
- Premium homepage with exact hero / how-it-works copy; Privacy + Terms drafts flagged for legal review
- Unit tests (brand + auth guards), lint, typecheck, Next production build, OpenNext worker build target

## Remaining configuration

### Environment variables

See root / `web/.env.example`:

| Variable | Required for |
|----------|----------------|
| `NEXT_PUBLIC_SITE_URL` | Auth redirect URLs |
| `NEXT_PUBLIC_SUPABASE_URL` | Auth + data |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Auth + data |
| `SUPABASE_SERVICE_ROLE_KEY` | Worker / privileged server (later) |
| `OWNER_EMAILS` | Bootstrap owner role on signup |
| Stripe / OpenAI keys | Phase 4 / 2 — leave empty |

### Supabase setup steps

1. Create a Supabase project (owner account).
2. Apply `supabase/migrations/20261206120000_phase1_foundation.sql` in the SQL editor (or CLI).
3. Confirm storage buckets exist and are **private**.
4. Set Auth redirect URLs to `{SITE_URL}/auth/callback`.
5. Optionally `alter database` / set `app.owner_emails`, or manually `update profiles set role = 'owner' …`.
6. Copy URL + anon key into `web/.env.local`.
7. Run RLS checklist in `supabase/tests/rls_policies.md`.

### Cloudflare setup steps

1. Install Wrangler; authenticate with the **owner** Cloudflare account (not done in this agent run).
2. From `web/`: `npm run build:worker`.
3. `npx wrangler deploy` when ready — set Workers **Paid** if SSR exceeds free 10 ms CPU; set a spending limit.
4. Bind custom domain + SSL in Cloudflare dashboard.
5. Add the same env vars as Worker secrets / vars.

### Manufacturing worker host

Provision Fly.io (preferred) or Railway when Phase 3 starts. Not required for Phase 1.

## Known limitations

- Auth and data paths need a real Supabase project; without env vars, forms show a clear “not configured” error
- RLS tests are a manual/pgTAP checklist — not executed here (no credentials)
- Homepage uses abstract visuals only (no fabricated product photos)
- Admin dashboard is a guarded stub until Phase 5
- Design studio, manufacturing geometry, Stripe, job runner: later phases
- Workers Free CPU budget is likely too low for production SSR — budget ~$5/mo Paid
- vinext not adopted yet (beta); revisit later
- Privacy/Terms are drafts requiring legal review
- `npm run deploy` in `web/` intentionally refuses to run

## Verification commands (local)

```bash
cd web
npm run lint
npm run typecheck
npm run test
npm run build
npm run build:worker
```
