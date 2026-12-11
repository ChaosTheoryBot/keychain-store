# Supabase

## Fresh project (owner / beginners)

Paste **`all-migrations.sql`** once into the Supabase **SQL Editor**.  
It is the ordered concatenation of every file in `migrations/`.

Step-by-step clicks: [`docs/setup-for-beginners.md`](../docs/setup-for-beginners.md).

## Individual migrations

Apply in filename order only if you are not using the combined file:

1. `20261206120000_phase1_foundation.sql`
2. `20261206200000_phase2_studio.sql`
3. `20261207000000_phase4_ecommerce.sql`
4. `20261207120000_phase5_production.sql`

(There is no separate Phase 3 SQL — manufacturing is the Python package.)

## Verification

`all-migrations.sql` was checked against a fresh Postgres with Supabase-compatible `auth` / `storage` stubs: apply succeeded, and public tables / indexes / functions matched applying the four files one-by-one.
