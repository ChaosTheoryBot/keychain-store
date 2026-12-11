# Owner SQL updates (run in Supabase)

## Keychain shapes + ring positions (2026-12-11)

Enables four shape cards and three ring-position cards on configure. **No pricing change.**

```sql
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
```

Order `configuration` JSON already stores `shape` and `holePlacement`; the manufacturing worker maps:

| UI | Engine |
| --- | --- |
| `custom_contour` | `silhouette` |
| `circle` / `square` / `rectangle` | same |
| `left_side` / `top_center` / `right_side` | ring side `left` / `top` / `right` |

## Optional upgrades — names + Embedded NFC (2026-12-11)

Flat NFC surcharge **$3.99**, name personalization quantity bands, min order **$24.99** (enforced in app).

```sql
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
    'name_personalization_allowed', true
  ),
  updated_at = now()
where product_id = '11111111-1111-1111-1111-111111111111'
  and is_default = true;
```

Order `configuration_snapshot` stores `namePersonalization`, `nfc` (content type + destinations), and per-unit `units[]` (name, NFC destination, shape, size, colors, ring position).

## Embedded NFC cavity admin defaults (2026-12-11)

Optional product metadata for cavity diameter / depth / exterior wall (manufacturing also reads `configuration.nfcCavity`).

```sql
update public.products
set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
  'nfc_cavity', jsonb_build_object(
    'diameter_mm', 25.5,
    'depth_mm', 0.5,
    'exterior_wall_mm', 0.8
  )
),
updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';
```
