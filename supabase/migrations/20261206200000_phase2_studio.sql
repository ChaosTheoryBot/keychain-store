-- Phase 2 Design Studio: usage helpers + studio config defaults.
-- Relies on Phase 1 tables (designs, uploaded_assets, ai_generations, filament_inventory).

-- Optional per-product studio override already lives in product_configurations.constraints.max_colors.
-- Add an index to speed duplicate + usage lookups already partially covered in Phase 1.

create index if not exists ai_generations_user_day_idx
  on public.ai_generations (user_id, created_at desc);

-- Soft delete / history visibility for design generations is via ai_generations rows.
-- Ensure owners can read filament for mapping (already public_read when is_available).

comment on table public.ai_generations is
  'Phase 2: tracks prompt generations, request_hash dedupe, cost estimates for spend caps.';

comment on column public.ai_generations.request_hash is
  'SHA-256 of user+prompt+style+source for duplicate in-flight prevention.';
