-- Customer quantity + NFC pricing (Shock 2026-12-20):
--   · Qty tiers: 1 $14.99 · 2–4 $9.99 · 5–9 $7.99 · 10–19 $5.99
--     · 20–49 $4.99 · 50–99 $4.49 · 100–249 $3.99
--   · 250+ of one identical design = custom quote (no Stripe checkout)
--   · NFC flat $2.00 (200¢) per keychain, not bulk-discounted
-- Checkout prices from the centralized catalog; this keeps DB/admin in sync.
-- Idempotent for already-seeded environments.

update public.products
set
  base_price_cents = 1499,
  metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
    'pivot', '2d_makerworld',
    'nfc_surcharge_cents', 200,
    'custom_quote_min_qty', 250,
    'multicolor_surcharge', false
  ),
  updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';

update public.pricing_tiers
set is_active = false, updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111';

insert into public.pricing_tiers (
  product_id, name, min_qty, max_qty, unit_price_cents,
  nfc_surcharge_cents, complexity_surcharge_cents, sort_order, is_active
)
values
  ('11111111-1111-1111-1111-111111111111', '1', 1, 1, 1499, 200, 0, 1, true),
  ('11111111-1111-1111-1111-111111111111', '2–4', 2, 4, 999, 200, 0, 2, true),
  ('11111111-1111-1111-1111-111111111111', '5–9', 5, 9, 799, 200, 0, 3, true),
  ('11111111-1111-1111-1111-111111111111', '10–19', 10, 19, 599, 200, 0, 4, true),
  ('11111111-1111-1111-1111-111111111111', '20–49', 20, 49, 499, 200, 0, 5, true),
  ('11111111-1111-1111-1111-111111111111', '50–99', 50, 99, 449, 200, 0, 6, true),
  ('11111111-1111-1111-1111-111111111111', '100–249', 100, 249, 399, 200, 0, 7, true)
on conflict do nothing;

update public.pricing_tiers
set
  name = '1',
  min_qty = 1,
  max_qty = 1,
  unit_price_cents = 1499,
  nfc_surcharge_cents = 200,
  complexity_surcharge_cents = 0,
  sort_order = 1,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and min_qty = 1
  and max_qty = 1;

update public.pricing_tiers
set
  name = '2–4',
  unit_price_cents = 999,
  nfc_surcharge_cents = 200,
  complexity_surcharge_cents = 0,
  sort_order = 2,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and min_qty = 2
  and max_qty = 4;

update public.pricing_tiers
set
  name = '5–9',
  min_qty = 5,
  max_qty = 9,
  unit_price_cents = 799,
  nfc_surcharge_cents = 200,
  complexity_surcharge_cents = 0,
  sort_order = 3,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and min_qty = 5
  and max_qty = 9;

update public.pricing_tiers
set
  name = '10–19',
  min_qty = 10,
  max_qty = 19,
  unit_price_cents = 599,
  nfc_surcharge_cents = 200,
  complexity_surcharge_cents = 0,
  sort_order = 4,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and min_qty = 10
  and (max_qty = 19 or max_qty = 24);

update public.pricing_tiers
set
  name = '20–49',
  min_qty = 20,
  max_qty = 49,
  unit_price_cents = 499,
  nfc_surcharge_cents = 200,
  complexity_surcharge_cents = 0,
  sort_order = 5,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and (min_qty = 20 or min_qty = 25)
  and max_qty = 49;

update public.pricing_tiers
set
  name = '50–99',
  min_qty = 50,
  max_qty = 99,
  unit_price_cents = 449,
  nfc_surcharge_cents = 200,
  complexity_surcharge_cents = 0,
  sort_order = 6,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and min_qty = 50
  and max_qty = 99;

update public.pricing_tiers
set
  name = '100–249',
  min_qty = 100,
  max_qty = 249,
  unit_price_cents = 399,
  nfc_surcharge_cents = 200,
  complexity_surcharge_cents = 0,
  sort_order = 7,
  is_active = true,
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and min_qty = 100
  and max_qty = 249;

update public.product_configurations
set
  constraints = coalesce(constraints, '{}'::jsonb) || jsonb_build_object(
    'max_quantity', 500,
    'custom_quote_min_qty', 250,
    'nfc_allowed', true,
    'nfc_mount_types', jsonb_build_array('surface'),
    'pivot', '2d_makerworld',
    'allowed_shapes', jsonb_build_array('contour', 'shape', 'flat_2d')
  ),
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;
