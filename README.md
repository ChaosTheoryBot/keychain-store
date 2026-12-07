# Keychain Store

Custom AI × 3D-printed keychain ecommerce platform.

## Monorepo

| Path | Purpose |
|------|---------|
| `web/` | Next.js 16 (strict TS) + Tailwind storefront → Cloudflare Workers via OpenNext |
| `manufacturing/` | Python: `keychain_image_prep` (Phase 2) + geometry placeholder (Phase 3) |
| `supabase/` | SQL migrations, RLS notes |
| `docs/` | Architecture + cost breakdown + phase reports |

Brand name (**Custom Keyworks**), domain (`customkeyworks.com`), and accent live in **`web/src/config/brand.ts`** only.

## Quick start

```bash
cp .env.example web/.env.local   # fill Supabase / OpenAI keys when you have them
cd web && npm install
# Local Design Studio without keys (non-production only):
# ALLOW_DEV_ONLY_MOCKS=true
npm run dev
```

Open `/studio` for the Design Studio.

Checks:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run build:worker   # Cloudflare OpenNext production bundle

# Python image-prep
cd manufacturing && PYTHONPATH=src python3 -m pytest
```

## Docs

- [Architecture](docs/architecture.md) — Cloudflare decision, system design, Phase 2 studio
- [Costs](docs/costs.md) — hosting, DB, AI, Stripe, domain, email
- [Phase 1 report](docs/phase-1-report.md)
- [Phase 2 report](docs/phase-2-report.md)

## Process rules

Real integrations only with credentials. Without them, interfaces + clearly labeled `DEV_ONLY` mocks. Never invent keys or claim deployments. The DEV_ONLY image mock cannot run when `NODE_ENV=production`.
