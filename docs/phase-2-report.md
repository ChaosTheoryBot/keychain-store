# Phase 2 report — Design Studio

**Date:** December 6, 2026 (America/Chicago)  
**Branch:** `cursor/phase2-design-studio-c446`  
**Base:** `cursor/phase1-foundation-7af5` (stacked on PR #1)  
**Status:** Design Studio implemented in-repo. **No production deploy. No invented credentials.**

## What works

- `/studio` mobile-first Design Studio: prompt, upload, style picker (Cartoon / Minimal / Bold outline / Flat illustration / Silhouette), regenerate, design history, approval
- Server-side OpenAI Image API behind `ImageGenerator`; labeled **DEV_ONLY** mock when no key + `ALLOW_DEV_ONLY_MOCKS=true` (blocked in production)
- Upload validation (type magic-bytes, size, dimensions, EXIF orientation)
- Image pipeline: background removal, color reduction, edge cleanup, filament inventory mapping, warnings for too many colors / fine detail; configurable max colors (default 4)
- Python `keychain_image_prep` package (separate from geometry) with pytest
- Per-user generation limits, rate interval, usage tracking, spend cap, duplicate in-flight prevention, provider retries
- Private storage uploads + signed URLs when Supabase is configured; RLS-respecting design/asset/generation access
- R3F lightweight 3D preview labeled as preview (rotate/zoom, front/back, colors, hole, size)
- Automated tests for upload validation, rate limits, usage/authz, image pipeline, AI provider factory

## Remaining configuration

1. Apply Phase 1 + Phase 2 migrations on a real Supabase project
2. Set `NEXT_PUBLIC_SUPABASE_*`, Auth redirect URLs
3. Set `OPENAI_API_KEY` for real generation (leave empty + `ALLOW_DEV_ONLY_MOCKS=true` for local mock only)
4. Tune `STUDIO_*` limit env vars if needed
5. Cloudflare Workers Paid likely still required before launch (Phase 1 note)

## Known limitations

- Without Supabase + OpenAI, studio uses DEV_ONLY local session + mock images (never in production mode)
- TS image pipeline is Workers-compatible; Python package is authoritative for offline/worker prep — not invoked from Workers HTTP path
- 3D preview is procedural, not manufacturing mesh (clearly labeled)
- WebP decode depends on runtime `ImageDecoder`; PNG/JPEG are primary
- OpenAI model/response formats may need adjustment once a real key is available
- Checkout / manufacturing geometry / owner production dashboard remain later phases

## Verification

```bash
cd web && npm run lint && npm run typecheck && npm run test && npm run build
cd ../manufacturing && pip install -e ".[dev]" && pytest
```
