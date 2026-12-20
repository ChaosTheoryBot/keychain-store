-- Owner: loop holes a little bigger so a key ring fits more easily (6 mm).
-- Idempotent updates for already-seeded environments.
-- Do not apply this file to production from the implementation PR.

update public.products
set
  metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
    'hole_diameter_mm', 6
  ),
  updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';

update public.product_configurations
set
  constraints = coalesce(constraints, '{}'::jsonb) || jsonb_build_object(
    'min_hole_diameter_mm', 4,
    'max_hole_diameter_mm', 8
  ),
  options = coalesce(options, '{}'::jsonb) || jsonb_build_object(
    'hole_diameter_mm', 6
  ),
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;
