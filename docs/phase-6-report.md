# Phase 6 — Launch preparation report

**Status:** code + tests + docs ready for owner action. **Not production-ready** until the owner completes `docs/launch-checklist.md` (credentials, deploy, physical verification). No deploy was performed; no credentials were invented.

## Delivered

| Area | What shipped |
| --- | --- |
| Security | Local Postgres RLS isolation suite; admin signed-URL path checks; live Stripe key guard; secret-pattern scan; DEV_ONLY mock production blocks re-verified; admin page no longer throws when Supabase unset |
| Bugfix | Checkout/configure Zod `.uuid()` rejected seeded product id `1111…` — switched DB-facing IDs to Postgres-compatible `uuidLike` |
| E2E | Playwright desktop + mobile layouts; UI journey studio→configure→mocked Checkout→order; Vitest journey with Stripe/OpenAI mocks in **test code only** |
| Performance | Mobile 3D preview: no HDR Environment, lower DPR, shadows off on narrow screens; mesh segment reduction; bundle report script |
| Cloudflare / launch | `wrangler.jsonc` env/domain notes; `docs/launch-checklist.md`; costs update; architecture §9 |

## Checks run

| Check | Result |
| --- | --- |
| `npm run test` (vitest) | 80 passed |
| `npm run test:e2e` (Playwright) | 10 passed (desktop + mobile) |
| `npm run test:rls` | Passed against local Postgres |
| `npm run lint` / `typecheck` / `build` | Pass |
| Bundle (`.next/static`) | ~1.55 MiB JS total; Three.js ~920 KiB in a lazy chunk |
| Lighthouse (local `next start`, lab) | Home performance **96**, a11y **96**; Studio performance **91** |
| Secret scan (source + built static/server) | No live-looking secrets |
| Deploy | **Not run** (by design) |

## Honest readiness

See readiness table in the PR / Phase 6 handoff. Summary: automation and docs are **verified**; Supabase/Stripe/Cloudflare/domain/worker/mailbox/legal/Bambu/NFC remain **needs owner action**.

## Remaining owner configuration

Follow `docs/launch-checklist.md` end-to-end. Highest blockers before any “live” claim: migrations + keys, Workers Paid + domain DNS, Stripe test webhook proof, Fly worker, physical 3MF + NFC tests, legal review.
