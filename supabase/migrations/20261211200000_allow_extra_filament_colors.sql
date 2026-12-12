-- Admin toggle: allow art + backing beyond default AMS 4 via manual swaps / extra slots.
-- When false (default), over-budget art colours are CIELAB-merged (never dropped).
-- Idempotent.

alter table public.studio_settings
  add column if not exists allow_extra_filament_colors boolean not null default false;

comment on column public.studio_settings.allow_extra_filament_colors is
  'When true, customers may keep every artwork colour plus contrasting backing (5+ filaments via AMS/manual swaps). When false, closest CIELAB pairs merge to fit the default AMS budget.';
