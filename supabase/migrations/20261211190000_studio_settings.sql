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
