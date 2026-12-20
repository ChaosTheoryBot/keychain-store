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
