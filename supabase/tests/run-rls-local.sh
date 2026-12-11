#!/usr/bin/env bash
# Apply auth stub + migrations to a local Postgres DB and run RLS isolation checks.
# Does not use cloud Supabase credentials. Default DSN targets the local test DB.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DSN="${KEYCHAIN_RLS_DSN:-postgresql://keychain_test:keychain_test@127.0.0.1:5432/keychain_rls}"

echo "==> Resetting database schema"
psql "$DSN" -v ON_ERROR_STOP=1 <<'SQL'
drop schema if exists public cascade;
drop schema if exists auth cascade;
drop schema if exists storage cascade;
create schema public;
grant all on schema public to public;
create extension if not exists pgcrypto;
SQL

echo "==> Auth/storage stubs"
psql "$DSN" -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/local-auth-stub.sql"

echo "==> Applying migrations"
for f in \
  "$ROOT/supabase/migrations/20261206120000_phase1_foundation.sql" \
  "$ROOT/supabase/migrations/20261206200000_phase2_studio.sql" \
  "$ROOT/supabase/migrations/20261207000000_phase4_ecommerce.sql" \
  "$ROOT/supabase/migrations/20261207120000_phase5_production.sql"
do
  echo "    $(basename "$f")"
  psql "$DSN" -v ON_ERROR_STOP=1 -f "$f"
done

echo "==> Grants for role-based RLS simulation"
psql "$DSN" -v ON_ERROR_STOP=1 <<'SQL'
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema storage to authenticated;
grant select on all tables in schema storage to anon;
grant all on all tables in schema public to service_role;
grant all on all tables in schema storage to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
-- Authenticated clients must NOT claim jobs; only service_role.
revoke execute on function public.claim_manufacturing_job(text) from public, anon, authenticated;
grant execute on function public.claim_manufacturing_job(text) to service_role;
revoke execute on function public.complete_manufacturing_job(uuid, public.manufacturing_job_status, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.complete_manufacturing_job(uuid, public.manufacturing_job_status, jsonb, jsonb, text) to service_role;
revoke execute on function public.requeue_manufacturing_job(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.requeue_manufacturing_job(uuid, integer, text) to service_role;
SQL

echo "==> Running RLS isolation assertions"
psql "$DSN" -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/rls_isolation.sql"

echo "OK: local RLS isolation suite passed"
