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
