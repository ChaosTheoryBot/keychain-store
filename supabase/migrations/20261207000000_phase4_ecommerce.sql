-- Phase 4 ecommerce: guest order access tokens, Stripe webhook idempotency,
-- admin pricing discounts, expanded product configuration catalog options.
-- Apply after Phase 1–3 migrations. Do not invent project credentials.

-- ---------------------------------------------------------------------------
-- Orders: guest status access + Stripe payment intent linkage
-- ---------------------------------------------------------------------------

alter table public.orders
  add column if not exists public_token text,
  add column if not exists stripe_payment_intent_id text;

-- Backfill tokens for any existing rows (none expected in fresh installs).
update public.orders
set public_token = encode(gen_random_bytes(24), 'hex')
where public_token is null;

alter table public.orders
  alter column public_token set default encode(gen_random_bytes(24), 'hex');

alter table public.orders
  alter column public_token set not null;

create unique index if not exists orders_public_token_idx
  on public.orders (public_token);

create index if not exists orders_stripe_pi_idx
  on public.orders (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

-- Guest lookup by email is allowed only with public_token via service role /
-- server routes; RLS stays user_id scoped for authenticated clients.

-- ---------------------------------------------------------------------------
-- Stripe webhook event ledger (idempotency)
-- ---------------------------------------------------------------------------

create table if not exists public.stripe_webhook_events (
  id text primary key,
  type text not null,
  processed_at timestamptz not null default now(),
  order_id uuid references public.orders (id) on delete set null,
  payload_digest text,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists stripe_webhook_events_processed_idx
  on public.stripe_webhook_events (processed_at desc);

alter table public.stripe_webhook_events enable row level security;

create policy stripe_webhook_events_owner_read on public.stripe_webhook_events
  for select using (public.is_owner());

-- Writes only via service role (bypasses RLS). No insert policy for anon/auth.

-- ---------------------------------------------------------------------------
-- Admin-editable discounts (applied server-side in pricing engine)
-- ---------------------------------------------------------------------------

create table if not exists public.pricing_discounts (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.products (id) on delete cascade,
  code text,
  name text not null,
  percent_off numeric(5, 2) check (percent_off is null or (percent_off > 0 and percent_off <= 100)),
  amount_off_cents integer check (amount_off_cents is null or amount_off_cents > 0),
  is_active boolean not null default true,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pricing_discounts_one_type check (
    (percent_off is not null and amount_off_cents is null)
    or (percent_off is null and amount_off_cents is not null)
  )
);

create index if not exists pricing_discounts_product_active_idx
  on public.pricing_discounts (product_id, is_active)
  where is_active;

create trigger pricing_discounts_updated_at before update on public.pricing_discounts
  for each row execute function public.set_updated_at();

alter table public.pricing_discounts enable row level security;

create policy pricing_discounts_public_read on public.pricing_discounts
  for select using (is_active or public.is_owner());
create policy pricing_discounts_owner_write on public.pricing_discounts
  for all using (public.is_owner()) with check (public.is_owner());

-- ---------------------------------------------------------------------------
-- Expand default product configuration options/constraints for configure UI
-- ---------------------------------------------------------------------------

update public.product_configurations
set
  options = options || jsonb_build_object(
    'shapes', jsonb_build_array('rounded_rect', 'circle', 'tag'),
    'fonts', jsonb_build_array('Outfit', 'DM Sans', 'Georgia'),
    'hole_placements', jsonb_build_array('top_center', 'top_left', 'top_right'),
    'default_shape', 'rounded_rect',
    'default_font', 'Outfit',
    'default_hole_placement', 'top_center',
    'default_size_mm', jsonb_build_object('width', 40, 'height', 40, 'thickness', 4),
    'hole_diameter_mm', 5,
    'hole_wall_mm', 3
  ),
  constraints = constraints || jsonb_build_object(
    'allowed_shapes', jsonb_build_array('silhouette', 'rounded_rect', 'circle', 'tag'),
    'allowed_fonts', jsonb_build_array('Outfit', 'DM Sans', 'Georgia'),
    'allowed_hole_placements', jsonb_build_object(
      'silhouette', jsonb_build_array('top_center', 'top_left', 'top_right'),
      'rounded_rect', jsonb_build_array('top_center', 'top_left', 'top_right'),
      'circle', jsonb_build_array('top_center'),
      'tag', jsonb_build_array('top_center', 'top_left')
    ),
    'min_quantity', 1,
    'max_quantity', 100,
    'nfc_allowed', true,
    'nfc_mount_types', jsonb_build_array('surface', 'recessed'),
    'max_text_length', 48,
    'max_notes_length', 500,
    'complexity_color_threshold', 999
  )
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;

-- Multicolor (≤4 AMS) carries NO surcharge. Keep column for admin flexibility;
-- default stays 0 (owner decision 2026-12-11). Do not seed a color-count fee.
