# Manufacturing engine

Phase 3 geometry / validation / export package living in `manufacturing/`.
Independent of the Next.js storefront.

## Pipeline

1. **Job JSON** in (artwork path, dimensions, shape, hole, colors, NFC, text, nozzle, tolerances)
2. **Artwork intake** — palette quantization (configurable max colors), small-artifact cleanup, min feature / line thickness checks
3. **Geometry** — solid body (circle / rectangle / rounded rectangle / oval), keyring hole, raised or recessed artwork layers (separate watertight mesh per color), optional NFC recess or surface-mount note, customer text
4. **Export** — per-color STL, standard multi-object 3MF, Bambu-style 3MF attempt, materials JSON, PNG preview
5. **Validation** — watertight, manifold, dimensions, min feature (config + artwork), hole geometry, color count, floating/empty volume, overlap heuristics
6. **Status** — `Processing` (transient) → `Needs Review` | `Validated` | `Ready for Manual Approval` | `Failed`  
   Owner-only later: `Approved for Printing` (not assigned by this engine)

**This package never sets `print_ready=true` and never claims “guaranteed printable”.**

## Nozzle profiles

| Nozzle | Default min feature | Default layer height hint |
|--------|---------------------|---------------------------|
| 0.2 mm | 0.4 mm              | 0.08 mm                   |
| 0.4 mm | 0.8 mm              | 0.16 mm                   |

Tolerances are configurable per job. Filament inventory mapping prefers Overture Matte PLA SKUs seeded in `keychain_manufacturing.config`.

## NFC

- `surface` — no geometry cut; report notes that a sticker is surface-mounted
- `recessed` — rectangular pocket cut from the top face (`width` × `height` × `depth`)
- NFC programming/testing is **not** claimed until physically tested (spec §10)

## Bambu Studio 3MF — verified vs unverified

### Research (not a live Studio test)

Public documentation and open-source loader notes for the shared `bbs_3mf` path
(Bambu Studio / Orca / Creality) indicate:

- Per-object / per-part **extruder** (1-based) lives in `Metadata/model_settings.config`
- Filament colours for a full project live in `Metadata/project_settings.config` (large flat JSON; array lengths must match; often ignored unless Application metadata identifies as BambuStudio)
- A complete printer/process/filament **profile** cannot be safely invented

### What we generate

| Artifact | Contents | Verified here? |
|----------|----------|----------------|
| `*.stl` (per color) | Separate solid meshes | **Yes** — trimesh round-trip + pytest |
| `*.3mf` (standard) | Multi-object core 3MF | **Yes** — ZIP/XML structure + mesh reload via trimesh where supported |
| `*.bambu.3mf` | Multi-part objects + `Metadata/model_settings.config` extruder keys + filament colour **hint** JSON + import notes | **Partially** — XML shape matches documented loader fields; **live Bambu Studio import NOT verified** |
| Full `project_settings.config` | — | **Not emitted** (would be dishonest without a captured Studio profile) |

### Recommended import / assembly procedure (P1S + AMS)

Until a file is confirmed in Bambu Studio on the owner’s machine:

1. Open Bambu Studio with the P1S + AMS preset you actually print with.
2. Import either:
   - **Preferred for reliability:** all per-color STLs from `stl/`, or
   - The `*.bambu.3mf` / standard `*.3mf` and confirm objects appear.
3. Assign each object to the correct AMS slot / extruder (match `*.materials.json` and preview colours). Exact hex match to filament inventory when possible.
4. Merge / assemble on the plate if imported as separate objects; keep Z alignment (artwork on top of base).
5. Set nozzle (0.2 or 0.4) to match the job; check min feature warnings from the validation report.
6. Slice, inspect travel/flush, print a scrap if the design is new.
7. Only after owner review: mark **Approved for Printing** in the dashboard (Phase 5).

If `*.bambu.3mf` extruder metadata is ignored by a Studio version, fall back to manual AMS assignment from `materials.json` — geometry is still separated correctly.

## Plate batching

`keychain-mfg batch jobs.json -o out/` packs successful items row-wise onto a
256×256 mm plate (P1S). Overflow job IDs are listed. Batch export is prep-only;
each item keeps its own validation status.

## Queue worker contract

```text
JSON job in  →  run_job(job, output_dir)  →  files + validation_report.json
```

Supabase claim/update wiring remains Phase 5; this package stays import-free of the storefront.

## Remaining configuration (owner)

1. Confirm filament inventory SKUs / stock against real AMS spools
2. Capture a known-good Bambu Studio `project_settings.config` if full project export is desired later
3. Physically verify one recessed and one surface NFC keychain
4. Tune `min_feature_mm` / `small_artifact_px` after first real prints
5. Point the Phase 5 worker at `keychain_manufacturing.run_job`
