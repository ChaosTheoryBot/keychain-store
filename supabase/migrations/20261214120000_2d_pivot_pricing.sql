-- 2D design + ordering pivot (Shock 2026-12):
--   · Qty tiers: 1–4 $14.99 · 5–9 $12.99 · 10–24 $9.99 · 25–49 $7.99 · 50–99 $6.49
--   · 100+ = custom quote (no tier / no Stripe checkout)
--   · NFC flat $3.00 (300¢) per keychain
-- Idempotent for already-seeded environments.

update public.products
set
  base_price_cents = 1499,
  metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
    'pivot', '2d_makerworld',
    'nfc_surcharge_cents', 300,
    'custom_quote_min_qty', 100,
    'multicolor_surcharge', false
  ),
  updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';

-- Deactivate old tiers, then upsert the 2D set.
update public.pricing_tiers
set is_active = false, updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111';

insert into public.pricing_tiers (
  product_id, name, min_qty, max_qty, unit_price_cents,
  nfc_surcharge_cents, complexity_surcharge_cents, sort_order, is_active
)
values
  ('11111111-1111-1111-1111-111111111111', '1–4', 1, 4, 1499, 300, 0, 1, true),
  ('11111111-1111-1111-1111-111111111111', '5–9', 5, 9, 1299, 300, 0, 2, true),
  ('11111111-1111-1111-1111-111111111111', '10–24', 10, 24, 999, 300, 0, 3, true),
  ('11111111-1111-1111-1111-111111111111', '25–49', 25, 49, 799, 300, 0, 4, true),
  ('11111111-1111-1111-1111-111111111111', '50–99', 50, 99, 649, 300, 0, 5, true)
on conflict do nothing;

-- If unique constraints differ, ensure active rows match by name/qty.
update public.pricing_tiers
set
  unit_price_cents = 1499,
  nfc_surcharge_cents = 300,
  complexity_surcharge_cents = 0,
  max_qty = 4,
  min_qty = 1,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and name in ('Single', '1–4', '1-4')
  and min_qty = 1;

update public.pricing_tiers
set
  unit_price_cents = 1299,
  nfc_surcharge_cents = 300,
  complexity_surcharge_cents = 0,
  min_qty = 5,
  max_qty = 9,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and (name in ('Small pack', '5–9', '5-9') or (min_qty = 5 and max_qty = 9));

update public.pricing_tiers
set
  unit_price_cents = 999,
  nfc_surcharge_cents = 300,
  complexity_surcharge_cents = 0,
  min_qty = 10,
  max_qty = 24,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and (name in ('Medium pack', '10–24', '10-24') or (min_qty = 10 and max_qty = 24));

update public.pricing_tiers
set
  unit_price_cents = 799,
  nfc_surcharge_cents = 300,
  complexity_surcharge_cents = 0,
  min_qty = 25,
  max_qty = 49,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and (name in ('Large pack', '25–49', '25-49') or (min_qty = 25 and max_qty = 49));

update public.pricing_tiers
set
  unit_price_cents = 649,
  nfc_surcharge_cents = 300,
  complexity_surcharge_cents = 0,
  min_qty = 50,
  max_qty = 99,
  is_active = true,
  name = '50–99',
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and (name in ('Bulk', '50–99', '50-99') or min_qty >= 50);

-- Soft-cap checkout quantity below custom-quote threshold.
update public.product_configurations
set
  constraints = coalesce(constraints, '{}'::jsonb) || jsonb_build_object(
    'max_quantity', 99,
    'custom_quote_min_qty', 100,
    'nfc_allowed', true,
    'nfc_mount_types', jsonb_build_array('surface'),
    'pivot', '2d_makerworld',
    'allowed_shapes', jsonb_build_array('contour', 'shape', 'flat_2d')
  ),
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;
