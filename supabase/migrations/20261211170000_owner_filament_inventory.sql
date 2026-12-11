-- Owner filament inventory (2026-12-11):
--   Exactly 8 colors: black, white, navy, blue, red, yellow, purple, gray.
--   Customers pick from these only; ≤4 distinct per keychain (AMS).
-- Idempotent for already-seeded environments.

-- Retire legacy demo SKUs (Overture Matte / green / orange, etc.).
update public.filament_inventory
set is_available = false, updated_at = now()
where color_name not in (
  'Black', 'White', 'Navy', 'Blue', 'Red', 'Yellow', 'Purple', 'Gray'
);

-- Ensure each owner color exists (insert missing names only).
insert into public.filament_inventory (
  brand, material, color_name, color_hex, stock_grams, estimated_cost_per_kg_cents, is_available
)
select v.brand, v.material, v.color_name, v.color_hex, v.stock_grams, v.estimated_cost_per_kg_cents, true
from (
  values
    ('Owner', 'PLA', 'Black', '#1A1A1A', 1000::numeric, 2200),
    ('Owner', 'PLA', 'White', '#F5F5F0', 1000::numeric, 2200),
    ('Owner', 'PLA', 'Navy', '#1B2A4A', 800::numeric, 2200),
    ('Owner', 'PLA', 'Blue', '#2563EB', 800::numeric, 2200),
    ('Owner', 'PLA', 'Red', '#DC2626', 800::numeric, 2200),
    ('Owner', 'PLA', 'Yellow', '#EAB308', 800::numeric, 2200),
    ('Owner', 'PLA', 'Purple', '#7C3AED', 800::numeric, 2200),
    ('Owner', 'PLA', 'Gray', '#6B7280', 800::numeric, 2200)
) as v(brand, material, color_name, color_hex, stock_grams, estimated_cost_per_kg_cents)
where not exists (
  select 1 from public.filament_inventory fi where fi.color_name = v.color_name
);

-- Refresh hex/brand/availability for the eight owner colors.
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#1A1A1A', is_available = true, updated_at = now() where color_name = 'Black';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#F5F5F0', is_available = true, updated_at = now() where color_name = 'White';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#1B2A4A', is_available = true, updated_at = now() where color_name = 'Navy';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#2563EB', is_available = true, updated_at = now() where color_name = 'Blue';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#DC2626', is_available = true, updated_at = now() where color_name = 'Red';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#EAB308', is_available = true, updated_at = now() where color_name = 'Yellow';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#7C3AED', is_available = true, updated_at = now() where color_name = 'Purple';
update public.filament_inventory set brand = 'Owner', material = 'PLA', color_hex = '#6B7280', is_available = true, updated_at = now() where color_name = 'Gray';
