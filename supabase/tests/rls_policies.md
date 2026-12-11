# RLS policy tests

## Automated local suite (no cloud credentials)

```bash
# Requires local Postgres (script defaults to keychain_rls DB)
npm run test:rls
# or: bash supabase/tests/run-rls-local.sh
```

Uses `local-auth-stub.sql` + Phase 1–5 migrations + `rls_isolation.sql` to assert
cross-customer isolation, owner privileges, anon catalog reads, storage path rules,
and that `claim_manufacturing_job` is service_role-only.

## Manual checks on a real Supabase project

These are practical checks after applying
`supabase/migrations/20261206120000_phase1_foundation.sql` (plus later phases).
They are not executed in CI without credentials (per process rules: never invent keys).

## Setup

1. Create two Auth users: `customer@example.com`, `owner@example.com`.
2. Set `owner` role: `update profiles set role = 'owner' where email = 'owner@example.com';`
3. Use the anon key + user JWTs (or Supabase SQL with `set request.jwt.claim.sub`).

## Cases

| # | Actor | Action | Expected |
|---|-------|--------|----------|
| 1 | Customer A | `select * from designs` | Only rows where `user_id = A` |
| 2 | Customer A | Insert design for user B | **Denied** |
| 3 | Customer A | `select` Customer B `uploaded_assets` | **Empty / denied** |
| 4 | Customer A | `select` own `orders` | Own rows only |
| 5 | Customer A | `update manufacturing_jobs` | **Denied** |
| 6 | Customer A | `select filament_inventory` | Available filaments only |
| 7 | Customer A | `update filament_inventory` | **Denied** |
| 8 | Customer A | Read `production-files` storage object | **Denied** |
| 9 | Owner | `select` any designs / orders / jobs | Allowed |
| 10 | Owner | Update order status | Allowed |
| 11 | Anon | `select` active `products` / `pricing_tiers` | Allowed |
| 12 | Anon | `select profiles` | **Denied** (no uid match) |
| 13 | Customer A | Upload to `customer-uploads/{A}/…` | Allowed |
| 14 | Customer A | Upload to `customer-uploads/{B}/…` | **Denied** |
| 15 | Customer A | Change own `profiles.role` to `owner` | **Denied** (with check) |

## Optional pgTAP sketch

When `supabase test` / pgTAP is configured on the project:

```sql
-- Example: customer cannot escalate role
begin;
  select tests.authenticate_as('customer-a-uuid');
  update public.profiles set role = 'owner' where id = auth.uid();
  -- expect exception or role unchanged
rollback;
```

Unit tests for role/guard helpers live in `web/src/__tests__/` and run without Supabase.

## Phase 4 additions

Apply `supabase/migrations/20261207000000_phase4_ecommerce.sql` first.

| # | Actor | Action | Expected |
|---|-------|--------|----------|
| 16 | Customer A | `select` own orders + items | Own rows only |
| 17 | Customer A | `select` Customer B order by id | **Empty / denied** |
| 18 | Anon | `select` orders without token path | **Denied** (use server route + `public_token`) |
| 19 | Anon | `insert` into `stripe_webhook_events` | **Denied** (service role only) |
| 20 | Anon | `select` active `pricing_tiers` / `pricing_discounts` | Allowed |
| 21 | Customer A | `update` order status to `paid` | **Denied** (owner / service role) |
| 22 | Service role (webhook) | Mark paid + insert `manufacturing_jobs` | Allowed |
| 23 | Customer A | `select` other users' `customer_messages` | **Denied** |
| 24 | Owner | Admin APIs + dashboard reads (orders/jobs/files) | Allowed |
| 25 | Customer A | `POST /api/admin/*` | **Denied** (403 via server authz) |
| 26 | Service role (worker) | `claim_manufacturing_job` / complete / requeue | Allowed |
| 27 | Authenticated non-service | `claim_manufacturing_job` | **Denied** (no grant) |

Authz unit tests: `web/src/__tests__/order-status.test.ts` (`canAccessOrder`, isolation helpers).
