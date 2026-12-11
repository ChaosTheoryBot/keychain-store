-- Immediate unblock (run in Supabase SQL editor) if the owner is blocked by
-- "Daily generation limit of 10 reached" before PR #? merges.
-- Counted rows = ai_generations with status in (pending, processing, succeeded)
-- for the current UTC day (see web/src/lib/studio/usage.ts loadUsageFromDb).

-- Option A — reset YOUR account by email (replace the email):
update public.ai_generations
set
  status = 'cancelled',
  error_message = coalesce(nullif(error_message, ''), 'Usage counter reset by owner'),
  completed_at = coalesce(completed_at, now())
where user_id = (
  select id from public.profiles
  where lower(email) = lower('REPLACE_WITH_OWNER_EMAIL@example.com')
)
  and created_at >= (date_trunc('day', timezone('utc', now())) at time zone 'utc')
  and status in ('pending', 'processing', 'succeeded');

-- Option B — if you already know your profiles.id:
-- update public.ai_generations
-- set status = 'cancelled',
--     error_message = 'Usage counter reset by owner',
--     completed_at = coalesce(completed_at, now())
-- where user_id = '00000000-0000-0000-0000-000000000000'::uuid
--   and created_at >= (date_trunc('day', timezone('utc', now())) at time zone 'utc')
--   and status in ('pending', 'processing', 'succeeded');

-- Verify remaining counted rows for today:
-- select status, count(*)
-- from public.ai_generations
-- where user_id = (select id from public.profiles where lower(email) = lower('REPLACE_WITH_OWNER_EMAIL@example.com'))
--   and created_at >= (date_trunc('day', timezone('utc', now())) at time zone 'utc')
-- group by status;
