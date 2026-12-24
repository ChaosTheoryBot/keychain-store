-- Custom Keyworks — combined migrations for a single Supabase SQL Editor paste
-- Generated from supabase/migrations/*.sql in filename order.
-- Do NOT invent credentials. Apply once on a fresh project (or only if these
-- migrations have not already been applied).
-- Source files (in order):
--   - 20261206120000_phase1_foundation.sql
--   - 20261206200000_phase2_studio.sql
--   - 20261207000000_phase4_ecommerce.sql
--   - 20261207120000_phase5_production.sql


--============================================================================
-- BEGIN 20261206120000_phase1_foundation.sql
--============================================================================

-- Phase 1 foundation schema: normalized ecommerce + manufacturing tables,
-- indexes, RLS, private storage buckets, pricing tiers, filament seed.
-- Apply with Supabase CLI or SQL editor. Do not invent project credentials.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type public.user_role as enum ('customer', 'owner');

create type public.design_status as enum (
  'draft',
  'generating',
  'needs_review',
  'approved',
  'archived'
);

create type public.ai_generation_status as enum (
  'pending',
  'processing',
  'succeeded',
  'failed',
  'cancelled'
);

create type public.order_status as enum (
  'pending_payment',
  'paid',
  'in_production',
  'shipped',
  'completed',
  'cancelled',
  'refunded'
);

create type public.payment_status as enum (
  'pending',
  'requires_action',
  'succeeded',
  'failed',
  'refunded'
);

create type public.manufacturing_job_status as enum (
  'queued',
  'processing',
  'needs_review',
  'validated',
  'ready_for_manual_approval',
  'approved_for_printing',
  'failed',
  'cancelled'
);

create type public.print_batch_status as enum (
  'draft',
  'ready',
  'printing',
  'completed',
  'cancelled'
);

create type public.shipping_status as enum (
  'pending',
  'label_created',
  'shipped',
  'delivered',
  'returned',
  'failed'
);

create type public.nfc_mount_type as enum ('surface', 'recessed', 'none');

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  role public.user_role not null default 'customer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index profiles_role_idx on public.profiles (role);

-- ---------------------------------------------------------------------------
-- Products (flexible schema for keychains + future SKUs)
-- ---------------------------------------------------------------------------

create table public.products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  product_type text not null default 'keychain',
  is_active boolean not null default true,
  base_price_cents integer not null check (base_price_cents >= 0),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index products_type_active_idx on public.products (product_type, is_active);

create table public.product_configurations (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  name text not null,
  -- Flexible options: dimensions, shapes, hole placement, NFC flags, etc.
  options jsonb not null default '{}'::jsonb,
  constraints jsonb not null default '{}'::jsonb,
  price_delta_cents integer not null default 0,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index product_configurations_product_idx
  on public.product_configurations (product_id);

-- ---------------------------------------------------------------------------
-- Pricing tiers (authoritative; frontend reads, does not hardcode)
-- ---------------------------------------------------------------------------

create table public.pricing_tiers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.products (id) on delete cascade,
  name text not null,
  min_qty integer not null check (min_qty >= 1),
  max_qty integer check (max_qty is null or max_qty >= min_qty),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  nfc_surcharge_cents integer not null default 0 check (nfc_surcharge_cents >= 0),
  complexity_surcharge_cents integer not null default 0 check (complexity_surcharge_cents >= 0),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index pricing_tiers_product_qty_idx
  on public.pricing_tiers (product_id, min_qty, max_qty)
  where is_active;

-- ---------------------------------------------------------------------------
-- Filament inventory
-- ---------------------------------------------------------------------------

create table public.filament_inventory (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  material text not null default 'PLA',
  color_name text not null,
  color_hex text not null check (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  stock_grams numeric(10, 2) not null default 0 check (stock_grams >= 0),
  estimated_cost_per_kg_cents integer check (estimated_cost_per_kg_cents is null or estimated_cost_per_kg_cents >= 0),
  compatible_nozzles_mm numeric(3, 1)[] not null default array[0.2, 0.4]::numeric(3, 1)[],
  profile_hint text,
  is_available boolean not null default true,
  ams_slot_preference integer check (ams_slot_preference is null or (ams_slot_preference between 1 and 4)),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index filament_available_idx
  on public.filament_inventory (is_available, color_name);

-- ---------------------------------------------------------------------------
-- Designs & assets
-- ---------------------------------------------------------------------------

create table public.designs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  title text,
  status public.design_status not null default 'draft',
  input_mode text not null,
  prompt text,
  configuration jsonb not null default '{}'::jsonb,
  approved_asset_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index designs_user_idx on public.designs (user_id, created_at desc);
create index designs_status_idx on public.designs (status);

create table public.uploaded_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  design_id uuid references public.designs (id) on delete set null,
  storage_bucket text not null,
  storage_path text not null,
  mime_type text,
  byte_size bigint check (byte_size is null or byte_size >= 0),
  width_px integer,
  height_px integer,
  checksum_sha256 text,
  is_private boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (storage_bucket, storage_path)
);

create index uploaded_assets_user_idx on public.uploaded_assets (user_id);
create index uploaded_assets_design_idx on public.uploaded_assets (design_id);

alter table public.designs
  add constraint designs_approved_asset_fk
  foreign key (approved_asset_id) references public.uploaded_assets (id)
  on delete set null;

create table public.ai_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  design_id uuid references public.designs (id) on delete cascade,
  prompt text,
  model text,
  status public.ai_generation_status not null default 'pending',
  request_hash text,
  result_asset_id uuid references public.uploaded_assets (id) on delete set null,
  error_message text,
  token_usage jsonb not null default '{}'::jsonb,
  cost_cents_estimate integer,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index ai_generations_user_idx on public.ai_generations (user_id, created_at desc);
create index ai_generations_design_idx on public.ai_generations (design_id);
create unique index ai_generations_pending_dedupe_idx
  on public.ai_generations (user_id, request_hash)
  where status in ('pending', 'processing') and request_hash is not null;

-- ---------------------------------------------------------------------------
-- Orders, items, payments
-- ---------------------------------------------------------------------------

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  email text not null,
  status public.order_status not null default 'pending_payment',
  currency text not null default 'usd',
  subtotal_cents integer not null default 0 check (subtotal_cents >= 0),
  shipping_cents integer not null default 0 check (shipping_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  total_cents integer not null default 0 check (total_cents >= 0),
  shipping_address jsonb not null default '{}'::jsonb,
  notes text,
  stripe_checkout_session_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index orders_user_idx on public.orders (user_id, created_at desc);
create index orders_status_idx on public.orders (status);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  design_id uuid references public.designs (id) on delete set null,
  product_id uuid references public.products (id) on delete set null,
  product_configuration_id uuid references public.product_configurations (id) on delete set null,
  quantity integer not null check (quantity >= 1),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  configuration_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index order_items_order_idx on public.order_items (order_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  provider text not null default 'stripe',
  provider_payment_id text,
  status public.payment_status not null default 'pending',
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null default 'usd',
  raw_event jsonb not null default '{}'::jsonb,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index payments_order_idx on public.payments (order_id);

-- ---------------------------------------------------------------------------
-- NFC, manufacturing, production files, batches, shipping, audit
-- ---------------------------------------------------------------------------

create table public.nfc_configs (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null unique references public.order_items (id) on delete cascade,
  enabled boolean not null default false,
  target_url text,
  mount_type public.nfc_mount_type not null default 'none',
  programmed boolean not null default false,
  tested boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint nfc_url_required_when_enabled check (
    (not enabled) or (target_url is not null and length(trim(target_url)) > 0)
  )
);

create table public.manufacturing_jobs (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references public.order_items (id) on delete cascade,
  status public.manufacturing_job_status not null default 'queued',
  payload jsonb not null default '{}'::jsonb,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts >= 1),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index manufacturing_jobs_queue_idx
  on public.manufacturing_jobs (status, available_at)
  where status = 'queued';

create index manufacturing_jobs_order_item_idx
  on public.manufacturing_jobs (order_item_id);

create table public.production_files (
  id uuid primary key default gen_random_uuid(),
  manufacturing_job_id uuid not null references public.manufacturing_jobs (id) on delete cascade,
  file_kind text not null,
  storage_bucket text not null,
  storage_path text not null,
  metadata jsonb not null default '{}'::jsonb,
  is_validated boolean not null default false,
  created_at timestamptz not null default now(),
  unique (storage_bucket, storage_path)
);

create index production_files_job_idx on public.production_files (manufacturing_job_id);

create table public.print_batches (
  id uuid primary key default gen_random_uuid(),
  name text,
  status public.print_batch_status not null default 'draft',
  nozzle_mm numeric(3, 1),
  notes text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.print_batch_jobs (
  print_batch_id uuid not null references public.print_batches (id) on delete cascade,
  manufacturing_job_id uuid not null references public.manufacturing_jobs (id) on delete cascade,
  sort_order integer not null default 0,
  primary key (print_batch_id, manufacturing_job_id)
);

create table public.shipping_records (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  status public.shipping_status not null default 'pending',
  carrier text,
  tracking_number text,
  label_url text,
  shipped_at timestamptz,
  delivered_at timestamptz,
  address_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index shipping_records_order_idx on public.shipping_records (order_id);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);
create index audit_logs_created_idx on public.audit_logs (created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();
create trigger product_configurations_updated_at before update on public.product_configurations
  for each row execute function public.set_updated_at();
create trigger filament_inventory_updated_at before update on public.filament_inventory
  for each row execute function public.set_updated_at();
create trigger designs_updated_at before update on public.designs
  for each row execute function public.set_updated_at();
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();
create trigger payments_updated_at before update on public.payments
  for each row execute function public.set_updated_at();
create trigger nfc_configs_updated_at before update on public.nfc_configs
  for each row execute function public.set_updated_at();
create trigger manufacturing_jobs_updated_at before update on public.manufacturing_jobs
  for each row execute function public.set_updated_at();
create trigger print_batches_updated_at before update on public.print_batches
  for each row execute function public.set_updated_at();
create trigger shipping_records_updated_at before update on public.shipping_records
  for each row execute function public.set_updated_at();

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'owner'
  );
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owner_emails text := coalesce(current_setting('app.owner_emails', true), '');
  assigned_role public.user_role := 'customer';
begin
  if new.email is not null
     and owner_emails <> ''
     and position(lower(new.email) in lower(owner_emails)) > 0 then
    assigned_role := 'owner';
  end if;

  insert into public.profiles (id, email, role)
  values (new.id, new.email, assigned_role)
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now();
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Atomic job claim for the Python worker (service role)
create or replace function public.claim_manufacturing_job(worker_id text)
returns public.manufacturing_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  job public.manufacturing_jobs;
begin
  select * into job
  from public.manufacturing_jobs
  where status = 'queued'
    and available_at <= now()
  order by created_at
  for update skip locked
  limit 1;

  if not found then
    return null;
  end if;

  update public.manufacturing_jobs
  set status = 'processing',
      locked_at = now(),
      locked_by = worker_id,
      attempts = attempts + 1,
      updated_at = now()
  where id = job.id
  returning * into job;

  return job;
end;
$$;

revoke all on function public.claim_manufacturing_job(text) from public;
-- Grant to service_role only in production via dashboard / additional migration if needed.

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.product_configurations enable row level security;
alter table public.pricing_tiers enable row level security;
alter table public.filament_inventory enable row level security;
alter table public.designs enable row level security;
alter table public.uploaded_assets enable row level security;
alter table public.ai_generations enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.nfc_configs enable row level security;
alter table public.manufacturing_jobs enable row level security;
alter table public.production_files enable row level security;
alter table public.print_batches enable row level security;
alter table public.print_batch_jobs enable row level security;
alter table public.shipping_records enable row level security;
alter table public.audit_logs enable row level security;

-- Profiles
create policy profiles_select_own_or_owner on public.profiles
  for select using (auth.uid() = id or public.is_owner());
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id)
  with check (
    auth.uid() = id
    and role = (select p.role from public.profiles p where p.id = auth.uid())
  );
create policy profiles_owner_update on public.profiles
  for update using (public.is_owner());

-- Catalog (public read of active)
create policy products_public_read on public.products
  for select using (is_active or public.is_owner());
create policy products_owner_write on public.products
  for all using (public.is_owner()) with check (public.is_owner());

create policy product_configurations_public_read on public.product_configurations
  for select using (
    is_active
    or public.is_owner()
  );
create policy product_configurations_owner_write on public.product_configurations
  for all using (public.is_owner()) with check (public.is_owner());

create policy pricing_tiers_public_read on public.pricing_tiers
  for select using (is_active or public.is_owner());
create policy pricing_tiers_owner_write on public.pricing_tiers
  for all using (public.is_owner()) with check (public.is_owner());

-- Filament: customers see available colors; owners manage stock
create policy filament_public_read on public.filament_inventory
  for select using (is_available or public.is_owner());
create policy filament_owner_write on public.filament_inventory
  for all using (public.is_owner()) with check (public.is_owner());

-- Designs / assets / AI — owner isolation
create policy designs_own on public.designs
  for all using (auth.uid() = user_id or public.is_owner())
  with check (auth.uid() = user_id or public.is_owner());

create policy uploaded_assets_own on public.uploaded_assets
  for all using (auth.uid() = user_id or public.is_owner())
  with check (auth.uid() = user_id or public.is_owner());

create policy ai_generations_own on public.ai_generations
  for all using (auth.uid() = user_id or public.is_owner())
  with check (auth.uid() = user_id or public.is_owner());

-- Orders
create policy orders_select_own on public.orders
  for select using (auth.uid() = user_id or public.is_owner());
create policy orders_insert_own on public.orders
  for insert with check (auth.uid() = user_id or user_id is null or public.is_owner());
create policy orders_update_owner on public.orders
  for update using (public.is_owner()) with check (public.is_owner());

create policy order_items_select on public.order_items
  for select using (
    public.is_owner()
    or exists (
      select 1 from public.orders o
      where o.id = order_id and o.user_id = auth.uid()
    )
  );
create policy order_items_insert on public.order_items
  for insert with check (
    public.is_owner()
    or exists (
      select 1 from public.orders o
      where o.id = order_id and o.user_id = auth.uid()
    )
  );

create policy payments_select on public.payments
  for select using (
    public.is_owner()
    or exists (
      select 1 from public.orders o
      where o.id = order_id and o.user_id = auth.uid()
    )
  );

create policy nfc_configs_select on public.nfc_configs
  for select using (
    public.is_owner()
    or exists (
      select 1
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where oi.id = order_item_id and o.user_id = auth.uid()
    )
  );
create policy nfc_configs_owner_write on public.nfc_configs
  for all using (public.is_owner()) with check (public.is_owner());

-- Manufacturing / production / batches / shipping / audit — owner (and service role bypasses RLS)
create policy manufacturing_jobs_owner on public.manufacturing_jobs
  for all using (public.is_owner()) with check (public.is_owner());
create policy manufacturing_jobs_customer_read on public.manufacturing_jobs
  for select using (
    exists (
      select 1
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where oi.id = order_item_id and o.user_id = auth.uid()
    )
  );

create policy production_files_owner on public.production_files
  for all using (public.is_owner()) with check (public.is_owner());

create policy print_batches_owner on public.print_batches
  for all using (public.is_owner()) with check (public.is_owner());
create policy print_batch_jobs_owner on public.print_batch_jobs
  for all using (public.is_owner()) with check (public.is_owner());

create policy shipping_records_select on public.shipping_records
  for select using (
    public.is_owner()
    or exists (
      select 1 from public.orders o
      where o.id = order_id and o.user_id = auth.uid()
    )
  );
create policy shipping_records_owner_write on public.shipping_records
  for all using (public.is_owner()) with check (public.is_owner());

create policy audit_logs_owner on public.audit_logs
  for select using (public.is_owner());
create policy audit_logs_insert_authenticated on public.audit_logs
  for insert with check (auth.uid() is not null);

-- ---------------------------------------------------------------------------
-- Private storage buckets
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('customer-uploads', 'customer-uploads', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  ('ai-outputs', 'ai-outputs', false, 10485760, array['image/png', 'image/jpeg', 'image/webp']),
  ('production-files', 'production-files', false, 52428800, array['model/stl', 'application/sla', 'application/octet-stream', 'model/3mf', 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml', 'image/png', 'image/jpeg']),
  ('manufacturing-previews', 'manufacturing-previews', false, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- Storage RLS: path convention `{user_id}/...` for customer buckets
create policy customer_uploads_select on storage.objects
  for select using (
    bucket_id = 'customer-uploads'
    and (
      public.is_owner()
      or (auth.uid())::text = (storage.foldername(name))[1]
    )
  );
create policy customer_uploads_insert on storage.objects
  for insert with check (
    bucket_id = 'customer-uploads'
    and (auth.uid())::text = (storage.foldername(name))[1]
  );
create policy customer_uploads_update on storage.objects
  for update using (
    bucket_id = 'customer-uploads'
    and (
      public.is_owner()
      or (auth.uid())::text = (storage.foldername(name))[1]
    )
  );
create policy customer_uploads_delete on storage.objects
  for delete using (
    bucket_id = 'customer-uploads'
    and (
      public.is_owner()
      or (auth.uid())::text = (storage.foldername(name))[1]
    )
  );

create policy ai_outputs_select on storage.objects
  for select using (
    bucket_id = 'ai-outputs'
    and (
      public.is_owner()
      or (auth.uid())::text = (storage.foldername(name))[1]
    )
  );
create policy ai_outputs_insert on storage.objects
  for insert with check (
    bucket_id = 'ai-outputs'
    and (
      public.is_owner()
      or (auth.uid())::text = (storage.foldername(name))[1]
    )
  );

create policy production_files_storage_owner on storage.objects
  for all using (
    bucket_id in ('production-files', 'manufacturing-previews')
    and public.is_owner()
  ) with check (
    bucket_id in ('production-files', 'manufacturing-previews')
    and public.is_owner()
  );

-- ---------------------------------------------------------------------------
-- Seed: product, pricing tiers, sample filaments (Overture Matte PLA palette)
-- ---------------------------------------------------------------------------

insert into public.products (id, slug, name, description, product_type, base_price_cents, metadata)
values (
  '11111111-1111-1111-1111-111111111111',
  'custom-keychain',
  'Custom Keychain',
  'Personalized multicolor 3D-printed keychain. Up to 4 AMS filament colors.',
  'keychain',
  1499,
  jsonb_build_object(
    'max_colors', 4,
    'nozzles_mm', jsonb_build_array(0.2, 0.4),
    'attachment', 'keyring_hole',
    'thickness_mm', 4,
    'hole_diameter_mm', 5,
    'hole_wall_mm', 3,
    'multicolor_surcharge', false
  )
);

insert into public.product_configurations (product_id, name, options, constraints, is_default)
values (
  '11111111-1111-1111-1111-111111111111',
  'Standard',
  jsonb_build_object(
    'width_mm', 60,
    'height_mm', 60,
    'thickness_mm', 3,
    'hole_diameter_mm', 4
  ),
  jsonb_build_object(
    'min_width_mm', 25,
    'max_width_mm', 60,
    'min_thickness_mm', 2,
    'max_thickness_mm', 6,
    'max_colors', 4
  ),
  true
);

insert into public.pricing_tiers (product_id, name, min_qty, max_qty, unit_price_cents, nfc_surcharge_cents, sort_order)
values
  ('11111111-1111-1111-1111-111111111111', 'Single', 1, 1, 1499, 500, 1),
  ('11111111-1111-1111-1111-111111111111', 'Small pack', 2, 4, 1399, 500, 2),
  ('11111111-1111-1111-1111-111111111111', 'Medium pack', 5, 9, 1299, 450, 3),
  ('11111111-1111-1111-1111-111111111111', 'Large pack', 10, 24, 1199, 400, 4),
  ('11111111-1111-1111-1111-111111111111', 'Bulk', 25, null, 1099, 350, 5);

insert into public.filament_inventory (brand, material, color_name, color_hex, stock_grams, estimated_cost_per_kg_cents, is_available)
values
  ('Owner', 'PLA', 'Black', '#1A1A1A', 1000, 2200, true),
  ('Owner', 'PLA', 'White', '#F5F5F0', 1000, 2200, true),
  ('Owner', 'PLA', 'Navy', '#1B2A4A', 800, 2200, true),
  ('Owner', 'PLA', 'Blue', '#2563EB', 800, 2200, true),
  ('Owner', 'PLA', 'Red', '#DC2626', 800, 2200, true),
  ('Owner', 'PLA', 'Yellow', '#EAB308', 800, 2200, true),
  ('Owner', 'PLA', 'Purple', '#7C3AED', 800, 2200, true),
  ('Owner', 'PLA', 'Gray', '#6B7280', 800, 2200, true);

-- END 20261206120000_phase1_foundation.sql

--============================================================================
-- BEGIN 20261206200000_phase2_studio.sql
--============================================================================

-- Phase 2 Design Studio: usage helpers + studio config defaults.
-- Relies on Phase 1 tables (designs, uploaded_assets, ai_generations, filament_inventory).

-- Optional per-product studio override already lives in product_configurations.constraints.max_colors.
-- Add an index to speed duplicate + usage lookups already partially covered in Phase 1.

create index if not exists ai_generations_user_day_idx
  on public.ai_generations (user_id, created_at desc);

-- Soft delete / history visibility for design generations is via ai_generations rows.
-- Ensure owners can read filament for mapping (already public_read when is_available).

comment on table public.ai_generations is
  'Phase 2: tracks prompt generations, request_hash dedupe, cost estimates for spend caps.';

comment on column public.ai_generations.request_hash is
  'SHA-256 of user+prompt+style+source for duplicate in-flight prevention.';

-- END 20261206200000_phase2_studio.sql

--============================================================================
-- BEGIN 20261207000000_phase4_ecommerce.sql
--============================================================================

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
    'default_size_mm', jsonb_build_object('width', 40, 'height', 40, 'thickness', 3)
  ),
  constraints = constraints || jsonb_build_object(
    'allowed_shapes', jsonb_build_array('rounded_rect', 'circle', 'tag'),
    'allowed_fonts', jsonb_build_array('Outfit', 'DM Sans', 'Georgia'),
    'allowed_hole_placements', jsonb_build_object(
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
    'complexity_color_threshold', 3
  )
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;

-- Seed complexity surcharge on tiers (admin-editable thereafter)
-- Multicolor carries NO surcharge (owner 2026-12-11); complexity stays 0.
update public.pricing_tiers
set complexity_surcharge_cents = 0
where product_id = '11111111-1111-1111-1111-111111111111';

-- END 20261207000000_phase4_ecommerce.sql

--============================================================================
-- BEGIN 20261207120000_phase5_production.sql
--============================================================================

-- Phase 5 production automation: job result metadata, customer messages,
-- service-role grants for the manufacturing worker, QC helper columns.
-- Apply after Phase 4. Do not invent project credentials.

-- ---------------------------------------------------------------------------
-- Manufacturing jobs: persist validation + result without deleting paid orders
-- ---------------------------------------------------------------------------

alter table public.manufacturing_jobs
  add column if not exists result jsonb not null default '{}'::jsonb,
  add column if not exists validation_report jsonb,
  add column if not exists completed_at timestamptz,
  add column if not exists owner_notes text;

comment on column public.manufacturing_jobs.result is
  'Worker result snapshot (files, status labels). Never deletes the parent order.';
comment on column public.manufacturing_jobs.validation_report is
  'Mesh/artwork validation report from the Python runner. print_ready must stay false.';

-- Allow owner to re-queue after backoff windows; index already covers queued.
create index if not exists manufacturing_jobs_status_idx
  on public.manufacturing_jobs (status, updated_at desc);

create index if not exists manufacturing_jobs_failed_idx
  on public.manufacturing_jobs (status, created_at desc)
  where status = 'failed';

-- ---------------------------------------------------------------------------
-- Print batches: optional plate packaging metadata from Phase 3 packer
-- ---------------------------------------------------------------------------

alter table public.print_batches
  add column if not exists plate_report jsonb not null default '{}'::jsonb,
  add column if not exists storage_bucket text,
  add column if not exists storage_path text;

-- ---------------------------------------------------------------------------
-- Customer messages (owner inbox)
-- ---------------------------------------------------------------------------

create table if not exists public.customer_messages (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete set null,
  user_id uuid references public.profiles (id) on delete set null,
  email text,
  subject text not null,
  body text not null,
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'closed')),
  owner_reply text,
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists customer_messages_status_idx
  on public.customer_messages (status, created_at desc);

create index if not exists customer_messages_order_idx
  on public.customer_messages (order_id);

create trigger customer_messages_updated_at before update on public.customer_messages
  for each row execute function public.set_updated_at();

alter table public.customer_messages enable row level security;

create policy customer_messages_owner on public.customer_messages
  for all using (public.is_owner()) with check (public.is_owner());

create policy customer_messages_insert_own on public.customer_messages
  for insert with check (
    auth.uid() is not null
    and (user_id is null or user_id = auth.uid())
  );

create policy customer_messages_select_own on public.customer_messages
  for select using (
    public.is_owner()
    or (auth.uid() is not null and user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- Service role may execute claim RPC (worker). Authenticated clients cannot.
-- ---------------------------------------------------------------------------

grant execute on function public.claim_manufacturing_job(text) to service_role;

-- Complete / fail helpers used by the worker (service role). Keeps transitions
-- atomic and never deletes orders.

create or replace function public.complete_manufacturing_job(
  p_job_id uuid,
  p_status public.manufacturing_job_status,
  p_result jsonb default '{}'::jsonb,
  p_validation_report jsonb default null,
  p_last_error text default null
)
returns public.manufacturing_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  job public.manufacturing_jobs;
begin
  if p_status not in (
    'needs_review',
    'validated',
    'ready_for_manual_approval',
    'failed'
  ) then
    raise exception 'Worker may only set QC statuses, not %', p_status;
  end if;

  update public.manufacturing_jobs
  set status = p_status,
      result = coalesce(p_result, '{}'::jsonb),
      validation_report = p_validation_report,
      last_error = p_last_error,
      locked_at = null,
      locked_by = null,
      completed_at = case
        when p_status = 'failed' then null
        else now()
      end,
      updated_at = now()
  where id = p_job_id
    and status = 'processing'
  returning * into job;

  if not found then
    raise exception 'Job % not in processing state', p_job_id;
  end if;

  return job;
end;
$$;

revoke all on function public.complete_manufacturing_job(uuid, public.manufacturing_job_status, jsonb, jsonb, text) from public;
grant execute on function public.complete_manufacturing_job(uuid, public.manufacturing_job_status, jsonb, jsonb, text) to service_role;

create or replace function public.requeue_manufacturing_job(
  p_job_id uuid,
  p_backoff_seconds integer,
  p_last_error text
)
returns public.manufacturing_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  job public.manufacturing_jobs;
  next_status public.manufacturing_job_status;
begin
  select * into job from public.manufacturing_jobs where id = p_job_id for update;
  if not found then
    raise exception 'Job % not found', p_job_id;
  end if;

  -- Never delete. Exhausted retries → visible failed state.
  if job.attempts >= job.max_attempts then
    next_status := 'failed';
  else
    next_status := 'queued';
  end if;

  update public.manufacturing_jobs
  set status = next_status,
      last_error = p_last_error,
      locked_at = null,
      locked_by = null,
      available_at = case
        when next_status = 'queued'
          then now() + make_interval(secs => greatest(p_backoff_seconds, 1))
        else available_at
      end,
      completed_at = null,
      updated_at = now()
  where id = p_job_id
  returning * into job;

  return job;
end;
$$;

revoke all on function public.requeue_manufacturing_job(uuid, integer, text) from public;
grant execute on function public.requeue_manufacturing_job(uuid, integer, text) to service_role;

-- END 20261207120000_phase5_production.sql

-- ========== 20261211160000_owner_print_pricing.sql ==========
-- Owner decisions (2026-12-11):
--   · Base price $14.99 (1499¢) per keychain
--   · No multicolor / color-count surcharge
--   · Max size 60×60 mm, thickness 4 mm, hole 5 mm with ≥3 mm wall
-- Idempotent updates for already-seeded environments.

update public.products
set
  base_price_cents = 1499,
  metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
    'max_colors', 4,
    'max_width_mm', 60,
    'max_height_mm', 60,
    'thickness_mm', 4,
    'hole_diameter_mm', 5,
    'hole_wall_mm', 3,
    'multicolor_surcharge', false
  ),
  updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';

update public.product_configurations
set
  options = jsonb_build_object(
    'width_mm', 60,
    'height_mm', 60,
    'thickness_mm', 4,
    'hole_diameter_mm', 5,
    'hole_wall_mm', 3,
    'border_mm', 3,
    'shape', 'silhouette'
  ),
  constraints = jsonb_build_object(
    'min_width_mm', 25,
    'max_width_mm', 60,
    'min_height_mm', 25,
    'max_height_mm', 60,
    'min_thickness_mm', 4,
    'max_thickness_mm', 4,
    'max_colors', 4,
    'min_hole_diameter_mm', 5,
    'max_hole_diameter_mm', 5,
    'min_hole_wall_mm', 3,
    'complexity_color_threshold', 999,
    'nfc_allowed', true,
    'nfc_mount_types', jsonb_build_array('surface', 'recessed'),
    'max_text_length', 48,
    'max_notes_length', 500,
    'allowed_shapes', jsonb_build_array('silhouette', 'rounded_rect', 'circle', 'tag'),
    'allowed_fonts', jsonb_build_array('Outfit', 'DM Sans', 'Georgia'),
    'allowed_hole_placements', jsonb_build_object(
      'silhouette', jsonb_build_array('top_center', 'top_left', 'top_right'),
      'rounded_rect', jsonb_build_array('top_center', 'top_left', 'top_right'),
      'circle', jsonb_build_array('top_center'),
      'tag', jsonb_build_array('top_center', 'top_left')
    )
  ),
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;

-- Single-unit base price; volume tiers stay quantity discounts (relative).
update public.pricing_tiers
set unit_price_cents = 1499
where product_id = '11111111-1111-1111-1111-111111111111'
  and name = 'Single'
  and min_qty = 1;

update public.pricing_tiers
set unit_price_cents = 1399
where product_id = '11111111-1111-1111-1111-111111111111'
  and name = 'Small pack';

update public.pricing_tiers
set unit_price_cents = 1299
where product_id = '11111111-1111-1111-1111-111111111111'
  and name = 'Medium pack';

update public.pricing_tiers
set unit_price_cents = 1199
where product_id = '11111111-1111-1111-1111-111111111111'
  and name = 'Large pack';

update public.pricing_tiers
set unit_price_cents = 1099
where product_id = '11111111-1111-1111-1111-111111111111'
  and name = 'Bulk';

-- Multicolor carries NO surcharge (AMS ≤4 included in base).
update public.pricing_tiers
set complexity_surcharge_cents = 0
where product_id = '11111111-1111-1111-1111-111111111111';

-- ========== 20261211170000_owner_filament_inventory.sql ==========
-- Owner filament inventory (2026-12-11):
--   Exactly 8 colors: black, white, navy, blue, red, yellow, purple, gray.
--   Customers pick from these only; ≤4 distinct per keychain (AMS).
-- Idempotent for already-seeded environments.

-- Retire legacy demo SKUs (Overture Matte / green / orange, etc.).
update public.filament_inventory
set is_available = false, updated_at = now()
where color_name not in (
  'Black', 'White', 'Navy', 'Blue', 'Red', 'Yellow', 'Purple', 'Gray'
);

-- Ensure each owner color exists (insert missing names only).
insert into public.filament_inventory (
  brand, material, color_name, color_hex, stock_grams, estimated_cost_per_kg_cents, is_available
)
select v.brand, v.material, v.color_name, v.color_hex, v.stock_grams, v.estimated_cost_per_kg_cents, true
from (
  values
    ('Owner', 'PLA', 'Black', '#1A1A1A', 1000::numeric, 2200),
    ('Owner', 'PLA', 'White', '#F5F5F0', 1000::numeric, 2200),
    ('Owner', 'PLA', 'Navy', '#1B2A4A', 800::numeric, 2200),
    ('Owner', 'PLA', 'Blue', '#2563EB', 800::numeric, 2200),
    ('Owner', 'PLA', 'Red', '#DC2626', 800::numeric, 2200),
    ('Owner', 'PLA', 'Yellow', '#EAB308', 800::numeric, 2200),
    ('Owner', 'PLA', 'Purple', '#7C3AED', 800::numeric, 2200),
    ('Owner', 'PLA', 'Gray', '#6B7280', 800::numeric, 2200)
) as v(brand, material, color_name, color_hex, stock_grams, estimated_cost_per_kg_cents)
where not exists (
  select 1 from public.filament_inventory fi where fi.color_name = v.color_name
);

-- Refresh hex/brand/availability for the eight owner colors.
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#1A1A1A', is_available = true, updated_at = now() where color_name = 'Black';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#F5F5F0', is_available = true, updated_at = now() where color_name = 'White';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#1B2A4A', is_available = true, updated_at = now() where color_name = 'Navy';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#2563EB', is_available = true, updated_at = now() where color_name = 'Blue';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#DC2626', is_available = true, updated_at = now() where color_name = 'Red';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#EAB308', is_available = true, updated_at = now() where color_name = 'Yellow';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#7C3AED', is_available = true, updated_at = now() where color_name = 'Purple';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#6B7280', is_available = true, updated_at = now() where color_name = 'Gray';

-- Studio generation limits (admin-configurable). Env STUDIO_GENERATIONS_PER_DAY
-- remains the default when this row is missing or generations_per_day is null.
-- Idempotent / safe to re-run in Supabase SQL editor.

create table if not exists public.studio_settings (
  id smallint primary key default 1 check (id = 1),
  generations_per_day integer not null default 10
    check (generations_per_day >= 1 and generations_per_day <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);

insert into public.studio_settings (id, generations_per_day)
values (1, 10)
on conflict (id) do nothing;

alter table public.studio_settings enable row level security;

drop policy if exists studio_settings_select_authenticated on public.studio_settings;
create policy studio_settings_select_authenticated on public.studio_settings
  for select to authenticated using (true);

drop policy if exists studio_settings_owner_write on public.studio_settings;
create policy studio_settings_owner_write on public.studio_settings
  for all using (public.is_owner()) with check (public.is_owner());

comment on table public.studio_settings is
  'Singleton studio limits. Owner edits via admin; customers only read.';

comment on column public.studio_settings.generations_per_day is
  'Max AI generations per authenticated customer per UTC day. Owners are exempt in app code.';

-- ========== 20261211200000_allow_extra_filament_colors.sql ==========
alter table public.studio_settings
  add column if not exists allow_extra_filament_colors boolean not null default false;

comment on column public.studio_settings.allow_extra_filament_colors is
  'When true, customers may keep every artwork colour plus contrasting backing (5+ filaments via AMS/manual swaps). When false, closest CIELAB pairs merge to fit the default AMS budget.';

-- ========== 20261214220000_orders_is_test.sql ==========
alter table public.orders
  add column if not exists is_test boolean not null default false;

create index if not exists orders_is_test_idx
  on public.orders (is_test)
  where is_test = true;

comment on column public.orders.is_test is
  'When true, order was created by the owner test-order tool. Never touches Stripe or real customers.';

drop policy if exists orders_delete_test_owner on public.orders;
create policy orders_delete_test_owner on public.orders
  for delete using (public.is_owner() and is_test = true);

-- ========== 20261219140000_overall_size_75mm.sql ==========
-- Design-engine spec: maximum overall keychain size is 75 mm, including the
-- keyring loop. Idempotent updates for already-seeded environments.
-- Do not apply this file to production from the implementation PR.

update public.products
set
  metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
    'max_width_mm', 75,
    'max_height_mm', 75
  ),
  updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';

update public.product_configurations
set
  constraints = coalesce(constraints, '{}'::jsonb) || jsonb_build_object(
    'max_width_mm', 75,
    'max_height_mm', 75
  ),
  options = coalesce(options, '{}'::jsonb) || jsonb_build_object(
    'width_mm', 75,
    'height_mm', 75
  ),
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;

-- ========== 20261224180000_ai_outputs_delete.sql ==========
-- Allow a signed-in customer to delete their own generated files, and the owner
-- to delete generated files, when an unused design is removed.
-- Ordered artwork stays because those design files are not deleted.

drop policy if exists ai_outputs_delete on storage.objects;
create policy ai_outputs_delete on storage.objects
  for delete using (
    bucket_id = 'ai-outputs'
    and (
      public.is_owner()
      or (auth.uid())::text = (storage.foldername(name))[1]
    )
  );
