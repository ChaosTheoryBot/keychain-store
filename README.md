# Keychain Store

Custom AI × 3D-printed keychain ecommerce platform.

## Monorepo

| Path | Purpose |
|------|---------|
| `web/` | Next.js 16 (strict TS) + Tailwind storefront → Cloudflare Workers via OpenNext |
| `manufacturing/` | Python: image-prep, geometry engine, Phase 5 `keychain_worker` job consumer |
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

Open `/studio` for the Design Studio, `/configure` for product options + pricing, then Stripe Checkout when test keys are set. Owner production tools live at `/admin` (server-verified `profiles.role = owner`).

Manufacturing worker (separate process — never inside HTTP):

```bash
cd manufacturing
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev,worker]"
./scripts/run-worker-local.sh doctor
# With Supabase service role configured:
# ./scripts/run-worker.sh
```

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
