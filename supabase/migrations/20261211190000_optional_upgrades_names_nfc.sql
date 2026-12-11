-- Optional upgrades: individual names + Embedded NFC @ $3.99
-- Min order subtotal $24.99 enforced in app pricing (not a DB check).
-- Idempotent for already-seeded environments.

-- Flat NFC surcharge $3.99 on every quantity tier
update public.pricing_tiers
set nfc_surcharge_cents = 399
where product_id = '11111111-1111-1111-1111-111111111111';

update public.products
set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
  'nfc_upgrade_cents', 399,
  'nfc_upgrade_label', 'Embedded NFC — Tap to Connect',
  'min_order_subtotal_cents', 2499,
  'name_personalization', true,
  'name_surcharge_tiers', jsonb_build_array(
    jsonb_build_object('min_qty', 1, 'max_qty', 9, 'per_unit_cents', 200),
    jsonb_build_object('min_qty', 10, 'max_qty', 24, 'per_unit_cents', 150),
    jsonb_build_object('min_qty', 25, 'max_qty', 49, 'per_unit_cents', 125),
    jsonb_build_object('min_qty', 50, 'max_qty', 99, 'per_unit_cents', 100),
    jsonb_build_object('min_qty', 100, 'max_qty', null, 'per_unit_cents', 75)
  )
),
updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';

update public.product_configurations
set constraints = coalesce(constraints, '{}'::jsonb)
  || jsonb_build_object(
    'nfc_allowed', true,
    'nfc_mount_types', jsonb_build_array('embedded', 'surface', 'recessed'),
    'nfc_content_types', jsonb_build_array(
      'website',
      'digital_business_card',
      'social_profile',
      'custom_url',
      'blank'
    ),
    'name_personalization_allowed', true,
    'max_text_length', 48
  ),
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;
