# Cost breakdown — Custom Keyworks platform

**Assumption:** prefer free tiers; document paid requirements. No paid service is enabled silently. Figures are approximate (USD, Dec 2026 research) and must be re-checked before launch. **No production spend has been incurred by agents** (no deploy, no purchased domain/keys).

## Summary (early production estimate)

| Category | Free / deferred | Likely early paid | Notes |
| --- | --- | --- | --- |
| Cloudflare Workers (storefront) | Smoke only | **~$5/mo** Workers Paid | Free 10 ms CPU is too tight for OpenNext SSR |
| Supabase (DB/Auth/Storage) | Free tier OK initially | $0 → ~$25/mo Pro if limits hit | See DB section |
| Python manufacturing worker | Not practical always-on free | **~$2–7/mo** | Fly.io shared-cpu preferred |
| Domain `customkeyworks.com` | — | **~$10–15/yr** | Cloudflare Registrar or similar |
| Mailbox `hello@customkeyworks.com` | Email Routing $0 | ~$0–7/mo if Google Workspace | Routing alone often enough at start |
| Email (transactional) | Resend/Postmark free tier | ~$0–20/mo | Auth email via Supabase SMTP or provider |
| Stripe | Test mode free | **2.9% + $0.30 / card** (US) | Live keys only when ready |
| OpenAI Image API | Dev mocks only | Usage-based (budget hard) | Hard rate limits required |
| Legal review (Privacy/Terms) | — | One-time professional fee | Owner decision; drafts exist in-app |
| Filament / NFC stickers / shipping | COGS | Variable | Not SaaS; track per order |
| Cloudflare Images / R2 | Avoid initially | Optional later | Prefer Supabase Storage first |

**Ballpark early live month (low volume, infra only):** ~$7–45 + Stripe fees + AI usage + COGS.  
**Year-1 fixed-ish:** domain ~$15 + Workers ~$60 + worker host ~$24–84 + optional mailbox/legal.

---

## 1. Hosting — Cloudflare

| Item | Cost | Limit / note |
| --- | --- | --- |
| Workers Free | $0 | 100k req/day, **10 ms CPU**, 128 MB — insufficient for steady SSR |
| Workers Paid | **$5/mo** + usage | 30s default CPU; set a spending limit |
| Custom domain + SSL | $0 with CF | Free SSL |
| Pages (static-only) | $0 | **Not used** for the app server path |
| KV (OpenNext cache, optional) | Free tier then usage | Enable only if ISR/cache needs it |
| R2 / Images | Paid after free allowances | Prefer Supabase Storage Phase 1–4 |

**Safeguard:** Workers spending limit in dashboard; do not turn on Images/R2 until needed.

---

## 2. Database & storage — Supabase

| Item | Free tier (approx.) | Paid trigger |
| --- | --- | --- |
| Postgres | 500 MB DB | Pro ~$25/mo for more + backups |
| Auth | Generous MAU on free | Scale with Pro |
| Storage | 1 GB | Expand on Pro; keep buckets private |
| Egress | Limited | Watch signed URL downloads of STLs/images |
| Edge Functions | Not required Phase 1 | Prefer Next Route Handlers + Python worker |

Start on Free; migrate to Pro when storage, backups, or concurrent load demand it.

---

## 3. AI calls — OpenAI Image API (Phase 2+)

| Concern | Control |
| --- | --- |
| Per-image generation cost | Track in `ai_generations`; show remaining quota |
| Abuse / anonymous spend | **No unlimited anonymous generation**; auth + rate limits |
| Retries / duplicates | Deduplicate identical pending requests; cap retries |
| Prod vs mock | Without `OPENAI_API_KEY`, production **refuses** mocks; local needs `ALLOW_DEV_ONLY_MOCKS=true` |

Budget a soft monthly AI spend cap (studio config + OpenAI dashboard hard limit). Never enable without key + limits.

---

## 4. Image processing

| Approach | Cost |
| --- | --- |
| Pillow / OpenCV / NumPy on manufacturing worker | Included in worker compute |
| Cloudflare Images | Avoid until justified |
| Browser-side processing | Limited; not a substitute for manufacturability pipeline |

---

## 5. 3D generation (manufacturing worker)

| Host | Approx. cost | Notes |
| --- | --- | --- |
| **Fly.io shared-cpu-1x 256–512 MB** | **~$2–4/mo** always-on | Preferred: Docker, no sleep if `min_machines_running=1`, deploy `--ha=false` |
| Railway Hobby | $5/mo includes $5 usage | Fine alternative; free credit too small for always-on |
| Render free web | $0 but **sleeps** | Bad for queue latency; paid worker from ~$7/mo |
| Oracle Always Free VM | $0 | Possible but reclaim risk / ops overhead |

Worker is **separate** from Cloudflare. Mesh work is CPU-heavy and does not belong on Workers.

---

## 6. Stripe fees

| Mode | Cost |
| --- | --- |
| Test mode | $0 |
| Live card (US typical) | **2.9% + $0.30** per successful charge |
| Chargebacks / tax tools | Extra; configure later |

Never store card data. Webhook signature verification required before fulfillment (Phase 4).

---

## 7. Domain

| Item | Cost |
| --- | --- |
| Domain registration | ~$10–15/year |
| DNS on Cloudflare | $0 |
| SSL | $0 |

---

## 8. Email

| Use | Option | Cost |
| --- | --- | --- |
| Auth (confirm / reset) | Supabase built-in email (rate-limited) or custom SMTP | Free → low |
| Order receipts | Stripe receipts + optional Resend/Postmark | Free tier then paid |
| Marketing email | Out of scope until launch | — |

Outbound SMTP ports are blocked on some free hosts — use an email API for app mail.

---

## 9. Cost safeguards (product)

1. Per-user AI generation limits + global rate limits  
2. No anonymous unlimited generation  
3. Idempotent Stripe webhook handling (no double manufacture)  
4. Manufacturing retries capped; failed jobs visible, not silent loops  
5. Cloudflare + OpenAI spending caps when accounts exist  
6. Env flags: production refuses `DEV_ONLY` mocks  

---

## 10. What agents do *not* spend

No Cloudflare deploy, no Supabase project creation on the owner’s behalf, no Stripe/OpenAI keys, no domain purchase, no mailbox provisioning. Owner supplies credentials when ready; until then the app builds and runs with labeled unconfigured / DEV_ONLY mock paths only. See `docs/launch-checklist.md`.

## 11. Phase 6 readiness cost note

Launch prep (tests, docs, bundle checks) adds **$0** infra. Going live still requires the paid rows above. Treat “Workers Free” as development smoke only — not a launch plan.
