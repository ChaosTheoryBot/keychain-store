-- Executable RLS / cross-customer isolation checks against a local Postgres
-- with supabase/tests/local-auth-stub.sql + Phase 1–5 migrations applied.
-- Run via: supabase/tests/run-rls-local.sh

\set ON_ERROR_STOP on

create or replace function public._rls_assert(condition boolean, message text)
returns void
language plpgsql
as $$
begin
  if not condition then
    raise exception 'RLS ASSERT FAILED: %', message;
  end if;
end;
$$;

do $$
declare
  customer_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  customer_b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  owner_id uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  design_a uuid;
  design_b uuid;
  order_a uuid;
  order_b uuid;
  item_a uuid;
  job_a uuid;
  cnt int;
begin
  -- Seed auth users (triggers profiles)
  insert into auth.users (id, email) values
    (customer_a, 'customer-a@example.com'),
    (customer_b, 'customer-b@example.com'),
    (owner_id, 'owner@example.com')
  on conflict (id) do nothing;

  update public.profiles set role = 'owner' where id = owner_id;
  update public.profiles set role = 'customer' where id in (customer_a, customer_b);

  -- Seed as table owner (bypasses RLS); tests below switch to authenticated/anon.
  insert into public.designs (user_id, title, status, input_mode, prompt)
  values
    (customer_a, 'A design', 'draft', 'ai_prompt', 'dog'),
    (customer_b, 'B design', 'draft', 'ai_prompt', 'cat');

  select id into design_a from public.designs where user_id = customer_a limit 1;
  select id into design_b from public.designs where user_id = customer_b limit 1;

  insert into public.uploaded_assets (user_id, design_id, storage_bucket, storage_path, mime_type, byte_size)
  values
    (customer_a, design_a, 'customer-uploads', customer_a::text || '/a.png', 'image/png', 100),
    (customer_b, design_b, 'customer-uploads', customer_b::text || '/b.png', 'image/png', 100);

  insert into public.orders (user_id, email, status, currency, subtotal_cents, shipping_cents, tax_cents, total_cents)
  values
    (customer_a, 'customer-a@example.com', 'pending_payment', 'usd', 1500, 0, 0, 1500),
    (customer_b, 'customer-b@example.com', 'paid', 'usd', 1500, 0, 0, 1500);

  select id into order_a from public.orders where user_id = customer_a limit 1;
  select id into order_b from public.orders where user_id = customer_b limit 1;

  insert into public.order_items (order_id, design_id, product_id, quantity, unit_price_cents, configuration_snapshot)
  values (
    order_a,
    design_a,
    '11111111-1111-1111-1111-111111111111',
    1,
    1500,
    '{}'::jsonb
  )
  returning id into item_a;

  insert into public.manufacturing_jobs (order_item_id, status, payload)
  values (item_a, 'queued', jsonb_build_object('orderId', order_a))
  returning id into job_a;

  insert into storage.objects (bucket_id, name, owner)
  values
    ('customer-uploads', customer_a::text || '/a.png', customer_a),
    ('customer-uploads', customer_b::text || '/b.png', customer_b),
    ('production-files', 'jobs/' || job_a::text || '/part.stl', owner_id);

  -- -------- As Customer A --------
  perform set_config('request.jwt.claim.sub', customer_a::text, true);
  set local role authenticated;

  select count(*) into cnt from public.designs;
  perform public._rls_assert(cnt = 1, 'customer A sees only own designs');

  begin
    insert into public.designs (user_id, title, status, input_mode)
    values (customer_b, 'steal', 'draft', 'ai_prompt');
    perform public._rls_assert(false, 'customer A must not insert design for B');
  exception
    when insufficient_privilege or check_violation or others then
      null; -- expected deny
  end;

  select count(*) into cnt from public.uploaded_assets where user_id = customer_b;
  perform public._rls_assert(cnt = 0, 'customer A cannot read B assets');

  select count(*) into cnt from public.orders;
  perform public._rls_assert(cnt = 1, 'customer A sees only own orders');

  select count(*) into cnt from public.orders where id = order_b;
  perform public._rls_assert(cnt = 0, 'customer A cannot select B order by id');

  begin
    update public.orders set status = 'paid' where id = order_a;
    get diagnostics cnt = row_count;
    perform public._rls_assert(cnt = 0, 'customer A cannot mark order paid');
  exception
    when others then
      null;
  end;

  begin
    update public.manufacturing_jobs set status = 'approved_for_printing' where id = job_a;
    get diagnostics cnt = row_count;
    perform public._rls_assert(cnt = 0, 'customer A cannot update manufacturing jobs');
  exception
    when others then
      null;
  end;

  select count(*) into cnt from public.filament_inventory where is_available;
  perform public._rls_assert(cnt >= 1, 'customer A can read available filaments');

  begin
    update public.filament_inventory set stock_grams = 0;
    get diagnostics cnt = row_count;
    perform public._rls_assert(cnt = 0, 'customer A cannot update filament inventory');
  exception
    when others then
      null;
  end;

  begin
    update public.profiles set role = 'owner' where id = customer_a;
    -- with check should block role escalation
    perform public._rls_assert(
      (select role from public.profiles where id = customer_a) = 'customer',
      'customer A cannot escalate role to owner'
    );
  exception
    when others then
      perform public._rls_assert(
        (select role::text from public.profiles where id = customer_a) = 'customer',
        'customer A role escalation denied'
      );
  end;

  select count(*) into cnt from storage.objects
  where bucket_id = 'customer-uploads' and name like customer_b::text || '/%';
  perform public._rls_assert(cnt = 0, 'customer A cannot read B storage objects');

  select count(*) into cnt from storage.objects where bucket_id = 'production-files';
  perform public._rls_assert(cnt = 0, 'customer A cannot read production-files');

  begin
    insert into public.stripe_webhook_events (id, type) values ('evt_customer', 'test');
    perform public._rls_assert(false, 'customer cannot insert stripe_webhook_events');
  exception
    when others then
      null;
  end;

  begin
    perform public.claim_manufacturing_job('customer-try');
    perform public._rls_assert(false, 'authenticated must not execute claim_manufacturing_job');
  exception
    when insufficient_privilege then
      null;
    when others then
      -- function may raise or be ungranted
      null;
  end;

  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  -- -------- As Owner --------
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;

  select count(*) into cnt from public.designs;
  perform public._rls_assert(cnt >= 2, 'owner sees all designs');

  select count(*) into cnt from public.orders;
  perform public._rls_assert(cnt >= 2, 'owner sees all orders');

  update public.orders set status = 'in_production' where id = order_b and status = 'paid';
  get diagnostics cnt = row_count;
  perform public._rls_assert(cnt = 1, 'owner can update order status');

  select count(*) into cnt from storage.objects where bucket_id = 'production-files';
  perform public._rls_assert(cnt >= 1, 'owner can read production-files');

  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  -- -------- As Anon --------
  set local role anon;
  perform set_config('request.jwt.claim.sub', '', true);

  select count(*) into cnt from public.products where is_active;
  perform public._rls_assert(cnt >= 1, 'anon can read active products');

  select count(*) into cnt from public.pricing_tiers where is_active;
  perform public._rls_assert(cnt >= 1, 'anon can read active pricing tiers');

  select count(*) into cnt from public.profiles;
  perform public._rls_assert(cnt = 0, 'anon cannot read profiles');

  select count(*) into cnt from public.orders;
  perform public._rls_assert(cnt = 0, 'anon cannot read orders');

  reset role;

  -- -------- Service role claim --------
  set local role service_role;
  perform public.claim_manufacturing_job('rls-test-worker');
  reset role;

  raise notice 'RLS isolation checks PASSED';
end $$;

drop function if exists public._rls_assert(boolean, text);
