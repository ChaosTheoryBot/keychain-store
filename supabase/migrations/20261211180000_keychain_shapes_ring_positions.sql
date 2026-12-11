-- Owner: four keychain shapes + three ring positions (no price change).
-- Apply in Supabase SQL editor if migrations are not auto-run.

update public.product_configurations
set constraints = jsonb_set(
  jsonb_set(
    coalesce(constraints, '{}'::jsonb),
    '{allowed_shapes}',
    '["custom_contour","circle","square","rectangle","silhouette","rounded_rect","tag"]'::jsonb
  ),
  '{allowed_hole_placements}',
  '{
    "custom_contour":["left_side","top_center","right_side"],
    "silhouette":["left_side","top_center","right_side"],
    "circle":["left_side","top_center","right_side"],
    "square":["left_side","top_center","right_side"],
    "rectangle":["left_side","top_center","right_side"],
    "rounded_rect":["left_side","top_center","right_side"],
    "tag":["left_side","top_center","right_side"]
  }'::jsonb
)
where product_id = '11111111-1111-1111-1111-111111111111';
