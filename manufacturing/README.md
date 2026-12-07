# Manufacturing & image-prep (Python)

Independent of the Next.js storefront. Never runs inside Cloudflare Workers.

## Packages

| Package | Role | Phase |
| --- | --- | --- |
| `keychain_image_prep` | Background removal, palette reduction, edge/detail warnings, filament-oriented color helpers (Pillow) | **Phase 2** |
| `keychain_manufacturing` | Geometry / STL / 3MF / mesh validation | Phase 3 (placeholder) |

`keychain_image_prep` is a **clearly separate** module from geometry. The Design Studio also ships a Workers-compatible TypeScript mirror under `web/src/lib/image-pipeline/` for the request path; this Python package is the offline / worker-side authority.

## Hosting (cheap / practical)

See `docs/architecture.md` and `docs/costs.md`. Preferred early option: **Fly.io** shared-cpu Machine (~$2–4/mo always-on). Railway Hobby is a fine alternative. Free tiers that sleep are a poor fit for queue latency.

## Secrets

Uses Supabase **service role** key (server only) when claiming jobs. Never commit credentials. Without credentials, do not invent them.

## Local image-prep tests

```bash
cd manufacturing
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
pytest
```
