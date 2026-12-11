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
