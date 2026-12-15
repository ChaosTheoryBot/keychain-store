-- Owner-only fake/test orders on the admin Orders board.
-- Idempotent / safe to re-run in Supabase SQL editor.

alter table public.orders
  add column if not exists is_test boolean not null default false;

create index if not exists orders_is_test_idx
  on public.orders (is_test)
  where is_test = true;

comment on column public.orders.is_test is
  'When true, order was created by the owner test-order tool. Never touches Stripe or real customers.';
