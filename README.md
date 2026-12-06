# Keychain Store

Custom AI × 3D-printed keychain ecommerce platform.

## Monorepo

| Path | Purpose |
|------|---------|
| `web/` | Next.js 16 (strict TS) + Tailwind storefront → Cloudflare Workers via OpenNext |
| `manufacturing/` | Independent Python package (placeholder in Phase 1) |
| `supabase/` | SQL migrations, RLS notes |
| `docs/` | Architecture + cost breakdown |

Brand name and accent live in **`web/src/config/brand.ts`** only.

## Quick start

```bash
cp .env.example web/.env.local   # fill Supabase keys when you have them
cd web && npm install
npm run dev
```

Checks:

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run build:worker   # Cloudflare OpenNext production bundle
```

## Docs

- [Architecture](docs/architecture.md) — Cloudflare decision, system design, job queue
- [Costs](docs/costs.md) — hosting, DB, AI, Stripe, domain, email
- [Phase 1 report](docs/phase-1-report.md) — what works, env vars, setup, limitations

## Process rules

Real integrations only with credentials. Without them, interfaces + clearly labeled `DEV_ONLY` mocks. Never invent keys or claim deployments.
