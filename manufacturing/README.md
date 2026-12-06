# Manufacturing engine (Python)

Independent of the Next.js storefront. Phase 3 implements geometry generation,
validation, STL/3MF export, CLI, and a JSON job-runner for a queue worker.

## Role

- Accept approved artwork + product settings (JSON job)
- Quantize / validate artwork (Pillow, OpenCV, NumPy)
- Generate solid body, keyring hole, raised/recessed artwork, optional NFC recess, text
- Export per-color STL + 3MF, material map, manufacturing preview
- Validate meshes and emit QC statuses (never auto-approve printing)
- Support plate batching of multiple keychains

## Install

```bash
cd manufacturing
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

## Docs

See [`../docs/manufacturing.md`](../docs/manufacturing.md) for Bambu Studio
import procedure, verified vs unverified 3MF behaviour, and configuration.

## Honest limits

- Output is **never** labeled print-ready by this package.
- Highest automatic status: **Ready for Manual Approval**.
- Bambu Studio live import is **not verified** in CI/this environment.
