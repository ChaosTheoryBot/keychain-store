# Phase 5 report — Production automation

**Date:** December 6, 2026 (America/Chicago)  
**Branch:** `cursor/phase5-production-automation-9d17`  
**Base:** `cursor/phase4-ecommerce-9076`  
**Status:** Job consumer + owner dashboard implemented in-repo. **No credentials invented. No production deploy. Never claims print-ready without validation.**

## What works

- **Durable consumer** (`manufacturing/src/keychain_worker/`): claim via
  `claim_manufacturing_job`, exponential backoff requeue, visible `failed`
  after max attempts; paid orders are never deleted
- Calls Phase 3 `keychain_manufacturing.run_job`; forces `print_ready=false`
- Uploads STL / 3MF / preview to private `production-files` /
  `manufacturing-previews` buckets; records `production_files`
- QC statuses: Processing → Needs Review / Validated / Ready for Manual
  Approval / Failed (owner-only Approved for Printing)
- **Hosting**: Dockerfile, `fly.toml` (Fly.io shared-cpu preferred),
  `scripts/run-worker.sh`, local `scripts/run-worker-local.sh`
- **Admin** (`/admin`, server-verified owner): orders by stage, pending
  designs, model generation, printing queue, batches, NFC tracking, QC,
  shipping, failed jobs, customer messages
- **Order detail**: signed downloads (STL, 3MF, artwork), Approve for
  printing / Mark as printing / Mark completed / Mark shipped with enforced
  transitions + audit logs; job retry / regenerate / reject
- **Filament** and **pricing** admin editors
- Migration `supabase/migrations/20261207120000_phase5_production.sql`

## Remaining configuration (owner)

1. Apply Phase 5 migration after Phase 4
2. Set `SUPABASE_SERVICE_ROLE_KEY` (+ `SUPABASE_URL`) for the worker
3. Deploy worker on Fly.io (or run locally) — do not invent Fly/Supabase secrets
4. Confirm filament stock vs real AMS; tune nozzles after first prints
5. Physically test NFC before advertising readiness
6. Optional: carrier label provider credentials (interfaces already exist)

## Limitations

- Carrier label purchase still unconfigured (`UnconfiguredShippingProvider`)
- Plate packing is recorded in admin; combined plate export is run via Phase 3
  CLI/`run_plate_batch` on the worker host (not auto-triggered on batch create)
- Bambu Studio live import remains unverified (same as Phase 3)
- Customer message replies are stored; outbound email provider not wired
- Without Supabase/env, admin pages redirect / APIs return clear errors

## Checks

- `npm run lint` / `typecheck` / `test` / `build` / `build:worker` (web)
- `ruff check src tests` + `pytest -q` (manufacturing, including worker tests)
