# Manufacturing & image-prep (Python)

Independent of the Next.js storefront. Never runs inside Cloudflare Workers.

## Packages

| Package | Role | Phase |
| --- | --- | --- |
| `keychain_image_prep` | Background removal, palette reduction, edge/detail warnings, filament-oriented color helpers (Pillow) | **Phase 2** |
| `keychain_manufacturing` | Geometry generation, validation, STL/3MF export, CLI, JSON job-runner | **Phase 3** |

`keychain_image_prep` is a **clearly separate** module from geometry. The Design Studio also ships a Workers-compatible TypeScript mirror under `web/src/lib/image-pipeline/` for the request path; this Python package is the offline / worker-side authority.

## Role (geometry engine)

- Accept approved artwork + product settings (JSON job)
- Quantize / validate artwork (Pillow, OpenCV, NumPy)
- Generate **subject-shaped silhouette** body (or legacy plaque), keyring ring-boss/hole, raised/recessed artwork, optional NFC recess, text
- Default product geometry: **60×60 mm** max bound (scaled to fit), **4 mm** thick, **5 mm** ring hole, **3 mm** boss wall (OD ≥ 11 mm)
- Export per-color STL + 3MF, material map, manufacturing preview
- Validate meshes (thin features, disconnected pieces, P1S size) and emit QC statuses (never auto-approve printing)
- Support plate batching of multiple keychains

## Install

```bash
cd manufacturing
python -m venv .venv && source .venv/bin/activate
python -m pip install -e ".[dev]"
```

## CLI

```bash
keychain-mfg run path/to/job.json -o /tmp/mfg-out
keychain-mfg batch path/to/jobs.json -o /tmp/mfg-plate
keychain-mfg validate-job path/to/job.json
```

Or:

```bash
python -m keychain_manufacturing.cli run job.json -o /tmp/out
```

## Job runner (for queue workers)

```python
from keychain_manufacturing import run_job

result = run_job("job.json", "/tmp/out")
# result["status"] ∈ Processing-related QC statuses
# result["print_ready"] is always False from this package
```

## Tests / lint

```bash
cd manufacturing
ruff check src tests
pytest -q
```

## Phase 5 durable worker

```bash
# Doctor (no secrets printed)
python -m keychain_worker doctor

# Local geometry only (no Supabase)
./scripts/run-worker-local.sh local path/to/job.json -o /tmp/out

# Poll queue (requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)
./scripts/run-worker.sh
# or: python -m keychain_worker run --once
```

Docker / Fly:

```bash
docker build -t keychain-mfg-worker .
# fly secrets set SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...
# fly deploy   # only with owner credentials
```

Install worker extras: `pip install -e ".[worker]"`.

## Hosting (cheap / practical)

See `docs/architecture.md` and `docs/costs.md`. Preferred early option: **Fly.io** shared-cpu Machine (~$2–4/mo always-on) using `Dockerfile` + `fly.toml`. Railway Hobby is a fine alternative. Free tiers that sleep are a poor fit for queue latency.

## Secrets

Uses Supabase **service role** key (server only) when claiming jobs. Never commit credentials. Without credentials, do not invent them.

## Docs

See [`../docs/manufacturing.md`](../docs/manufacturing.md) for Bambu Studio
import procedure, verified vs unverified 3MF behaviour, and configuration.

## Honest limits

- Output is **never** labeled print-ready by this package.
- Highest automatic status: **Ready for Manual Approval**.
- Bambu Studio live import is **not verified** in CI/this environment.
