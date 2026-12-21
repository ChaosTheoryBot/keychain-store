-- Store prints with a 0.2 mm nozzle only, and adds Army Green to owner stock.
-- Idempotent for already-seeded environments.
-- Do not apply this file to production from the implementation PR.

alter table public.filament_inventory
  alter column compatible_nozzles_mm set default array[0.2]::numeric(3, 1)[];

update public.filament_inventory
set
  compatible_nozzles_mm = array[0.2]::numeric(3, 1)[],
  updated_at = now()
where compatible_nozzles_mm is distinct from array[0.2]::numeric(3, 1)[];

update public.products
set
  metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
    'nozzles_mm', jsonb_build_array(0.2)
  ),
  updated_at = now()
where id = '11111111-1111-1111-1111-111111111111';

insert into public.filament_inventory (
  brand, material, color_name, color_hex, stock_grams, estimated_cost_per_kg_cents,
  is_available, compatible_nozzles_mm
)
select
  'Owner', 'PLA', 'Army Green', '#4B5320', 800::numeric, 2200, true,
  array[0.2]::numeric(3, 1)[]
where not exists (
  select 1 from public.filament_inventory fi where fi.color_name = 'Army Green'
);

update public.filament_inventory
set
  brand = 'Owner',
  material = 'PLA',
  color_hex = '#4B5320',
  is_available = true,
  compatible_nozzles_mm = array[0.2]::numeric(3, 1)[],
  updated_at = now()
where color_name = 'Army Green';
