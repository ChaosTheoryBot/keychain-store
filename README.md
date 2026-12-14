# Keychain Store

Custom AI × **2D design + ordering** for personalized keychains (MakerWorld manufacturing handoff).

> **2D pivot (2026-12):** Customer UI is flat design + checkout. 3D Contour/Shape/3MF geometry is archived under `archive/` / `web/src/archive/` (reversible). See [docs/2d-pivot.md](docs/2d-pivot.md).

## Monorepo

| Path | Purpose |
|------|---------|
| `web/` | Next.js 16 (strict TS) + Tailwind storefront → Cloudflare Workers via OpenNext |
| `manufacturing/` | Archived Python geometry/3MF worker (not called from live checkout) |
| `archive/` | ARCHIVE notes + pointers for restoring 3D |
| `supabase/` | SQL migrations, RLS notes |
| `docs/` | Architecture + cost breakdown + phase reports |

Brand name (**Custom Keyworks**), domain (`customkeyworks.com`), and accent live in **`web/src/config/brand.ts`** only.

## Quick start

```bash
cp .env.example web/.env.local   # fill Supabase / OpenAI / Stripe test keys when you have them
cd web && npm install
# Local Design Studio without keys (non-production only):
# ALLOW_DEV_ONLY_MOCKS=true
npm run dev
```

Open `/studio` for Design Studio (AI or plain logo), `/designs` for My Designs, `/configure` for quantity/NFC/shipping/pay. Owner Orders live at `/admin/orders` (server-verified `profiles.role = owner`).

The Python manufacturing worker is archived for the 2D pivot (not invoked from checkout fulfillment). See `archive/ARCHIVE.md`.

Checks:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run build:worker   # Cloudflare OpenNext production bundle

# Python image-prep + geometry + worker unit tests
cd manufacturing && PYTHONPATH=src python3 -m pytest
```

## Docs

- [Architecture](docs/architecture.md) — Cloudflare decision, system design, studio, ecommerce, production automation
- [Costs](docs/costs.md) — hosting, DB, AI, Stripe, domain, email
- [Setup for beginners](docs/setup-for-beginners.md)
- [Phase 1 report](docs/phase-1-report.md)
- [Phase 2 report](docs/phase-2-report.md)
- [Phase 4 report](docs/phase-4-report.md) — pricing, Stripe Checkout, webhooks, orders
- [Phase 5 report](docs/phase-5-report.md) — job consumer, admin dashboard, QC statuses

## Process rules

Real integrations only with credentials. Without them, interfaces + clearly labeled `DEV_ONLY` mocks. Never invent keys or claim deployments. The DEV_ONLY image mock cannot run when `NODE_ENV=production`.
