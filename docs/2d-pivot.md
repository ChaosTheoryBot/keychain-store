# 2D design + ordering pivot (2026-12)

Shock direction: the site is a **2D design and ordering tool**. Manufacturing uses MakerWorld image-to-keychain manually. Website 3D/geometry/3MF is archived (reversible).

## Customer flow

1. `/studio` — AI design (GPT + professional styles) **or** plain logo upload (no AI)
2. Confirm → saves to **My Designs** (`/designs`) and notifies owner inbox
3. `/configure` (Order) — quantity · NFC (+$3 + URL) · shipping · pay / custom quote
4. Stripe Checkout when keys are set (fail-safe without keys); 100+ = quote request only

## Pricing

| Qty | Unit |
| --- | --- |
| 1–4 | $14.99 |
| 5–9 | $12.99 |
| 10–24 | $9.99 |
| 25–49 | $7.99 |
| 50–99 | $6.49 |
| 100+ | Custom quote (owner Orders) |
| NFC | +$3 each (any qty) |

## Owner

- `/admin/orders` — list with design download, NFC URL, address, status, **New** badge
- `/admin/orders/labels` — printable from/to shipping labels
- Status: paid → in_production → shipped (etc.)

## Archive

See `archive/ARCHIVE.md` and `web/src/archive/`. Open 3D PRs #29–#34 were closed as superseded.

## Needs from Shock

- Stripe test keys (`STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, webhook secret)
- Owner ship-from address secrets: `OWNER_SHIP_FROM_NAME`, `OWNER_SHIP_FROM_LINE1`, `OWNER_SHIP_FROM_CITY`, `OWNER_SHIP_FROM_STATE`, `OWNER_SHIP_FROM_POSTAL`
- Email provider for new-order mail (currently inbox + **New** badge; no transactional mail yet)
- Cloudflare for customkeyworks.com
