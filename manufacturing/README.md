# Manufacturing worker (Python)

Independent of the Next.js storefront. Phase 1 ships a **placeholder package** only.

## Role

- Poll / claim `manufacturing_jobs` from Supabase (`claim_manufacturing_job`)
- Generate STL / 3MF (+ material separation), validate meshes
- Write `production_files` and update job status
- Never run inside Cloudflare Workers

## Hosting (cheap / practical)

See `docs/architecture.md` and `docs/costs.md`. Preferred early option: **Fly.io** shared-cpu Machine (~$2–4/mo always-on). Railway Hobby is a fine alternative. Free tiers that sleep are a poor fit for queue latency.

## Secrets

Uses Supabase **service role** key (server only). Never commit credentials. Without credentials, do not invent them — local dry-run stubs only (Phase 3).

## Phase 1 status

```
manufacturing/
  src/keychain_manufacturing/
    __init__.py   # package marker
  pyproject.toml
  README.md
```

Geometry (Shapely, Trimesh, Pillow/OpenCV) arrives in Phase 3.
