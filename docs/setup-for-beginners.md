# Setup guide for beginners (no coding experience needed)

This walkthrough gets the keychain website running on **your computer** and connects it to a **free Supabase** account. You do **not** need to paste any secret keys into chat, email, or Slack — keep them only in a local file on your machine.

**Time:** roughly 20–40 minutes the first time.  
**What you will have at the end:** the site opens in your browser; you can create an account (once Supabase is configured).

---

## What you are installing (plain English)

| Piece | What it is |
| --- | --- | --- |
| **This project (GitHub)** | The website code |
| **Node.js** | Runs the website on your computer |
| **Supabase (free)** | Online database + login system (email/password) |
| **`.env.local` file** | A private note on your computer that holds your Supabase keys — never share it |

You do **not** need Cloudflare or Stripe yet to try the site locally.

---

## Step 1 — Install the basics on your computer

1. Install **Git** (if you do not have it): https://git-scm.com/downloads  
2. Install **Node.js 20 or newer** (LTS is fine): https://nodejs.org/  
3. Optional but helpful: a code editor such as **Cursor** or **VS Code**.

Check in a terminal (Mac: Terminal; Windows: PowerShell or Git Bash):

```bash
node -v
npm -v
git --version
```

You should see version numbers, not “command not found.”

---

## Step 2 — Download this project

In a terminal, go to a folder where you keep projects, then:

```bash
git clone https://github.com/ChaosTheoryBot/keychain-store.git
cd keychain-store
git checkout main
```

---

## Step 3 — Create a free Supabase project

1. Open https://supabase.com and sign up (GitHub login is fine).  
2. Click **New project**.  
3. Choose an organization (create one if asked).  
4. Name the project something like `keychain-store`.  
5. Set a **database password** — save it in a password manager. You rarely need it for this guide, but do not lose it.  
6. Pick a region close to you.  
7. Wait until the project finishes creating (green / ready).

**Cost:** the free tier is enough to start. See `docs/costs.md` if you want later limits explained.

---

## Step 4 — Apply the database setup (migrations)

The project includes SQL files that create tables, security rules, and storage buckets.

1. In Supabase, open **SQL Editor**.  
2. Click **New query**.  
3. On your computer, open this file in a text editor:  
   `supabase/migrations/20261206120000_phase1_foundation.sql`  
4. Copy **all** of its contents and paste into the SQL Editor.  
5. Click **Run**. Wait until it succeeds.  
6. New query again. Open and run:  
   `supabase/migrations/20261206200000_phase2_studio.sql`  
7. Confirm **Storage** shows private buckets such as `customer-uploads` and `ai-outputs` (names may appear after the first migration).

If something errors, stop and note the message — do not invent workarounds that disable security (RLS).

---

## Step 5 — Turn on Auth redirect URLs

1. In Supabase: **Authentication → URL configuration** (wording may vary slightly).  
2. Set **Site URL** to: `http://localhost:3000` (later, for production: `https://customkeyworks.com`)  
3. Add to **Redirect URLs**:  
   - `http://localhost:3000/auth/callback`  
   - (later) `https://customkeyworks.com/auth/callback`  
4. Save.

This lets “confirm email” and “reset password” links return to your local site.

---

## Step 6 — Copy your public Supabase keys into a local file

1. In Supabase: **Project Settings → API**.  
2. You will see:  
   - **Project URL**  
   - **anon public** key  
3. On your computer, copy the example env file:

```bash
cp .env.example web/.env.local
```

4. Open `web/.env.local` in a text editor. Fill in **only** these for now:

```bash
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=paste-your-project-url-here
NEXT_PUBLIC_SUPABASE_ANON_KEY=paste-your-anon-key-here
```

For local development, keep `NEXT_PUBLIC_SITE_URL` as `http://localhost:3000`. When the live site is on Cloudflare, change it to `https://customkeyworks.com` (and add that URL + `https://customkeyworks.com/auth/callback` in Supabase Auth settings).

5. Optional: set `OWNER_EMAILS` to the email you will sign up with (comma-separated if several). That helps mark you as the shop owner in the database. You can also set the owner role later in Supabase **Table Editor → profiles**.

**Never:**

- Paste the **service_role** key into chat or commit it to GitHub  
- Commit `web/.env.local` (it is gitignored on purpose)  
- Share screenshots that show full secret keys

The **service_role** key is only for a future manufacturing worker on a private server. Leave `SUPABASE_SERVICE_ROLE_KEY=` empty for local browsing and login.

---

## Step 7 — Install website packages and start the site

```bash
cd web
npm install
npm run dev
```

When it says the server is ready, open a browser to:

**http://localhost:3000**

You should see the homepage (“Your Ideas. Made Real.”).

---

## Step 8 — Create your account

1. Click **Sign up** (or open http://localhost:3000/signup).  
2. Use a real email you can check.  
3. Confirm the email if Supabase sends one (check spam).  
4. Sign in. Visit **Account**.  
5. If you set yourself as owner, **Admin** should open; otherwise it stays customer-only.

**Design Studio** (`/studio`) needs you to be signed in. Without an OpenAI key it will refuse real AI calls unless you deliberately enable the labeled **dev-only mock** (see below) — that is intentional so you do not get surprise bills.

---

## Step 9 — Optional: try the Design Studio with a safe mock (no OpenAI bill)

Only for local experiments. In `web/.env.local` add:

```bash
ALLOW_DEV_ONLY_MOCKS=true
```

Leave `OPENAI_API_KEY` empty. Restart `npm run dev`. The mock is **blocked in production** builds by design.

When you are ready for real images later, create an OpenAI account, add a billing limit, put the key only in `web/.env.local` or Cloudflare secrets — **never in chat**.

---

## Where Cloudflare deploy fits (later)

The live website is meant to run on **Cloudflare Workers** (OpenNext), not as a simple static folder.

When you are ready to go online:

1. Create a Cloudflare account.  
2. Install Wrangler / connect GitHub per Cloudflare’s Next.js (OpenNext) docs.  
3. Add the **same** public env vars as secrets/vars on the Worker (`NEXT_PUBLIC_SUPABASE_URL`, anon key, site URL).  
4. Point your custom domain at Cloudflare (free SSL).  
5. Budget **Workers Paid (~$5/month)** before launch — the free 10 ms CPU limit is usually too small for this app. Set a spending limit.

Full decision notes: `docs/architecture.md` and `docs/costs.md`.  
**Do not** claim the site is “deployed” until you have actually run a successful deploy with your own account.

---

## Where Stripe test mode fits (later)

Payments are a later phase. When ready:

1. Create a Stripe account.  
2. Use **test mode** keys only at first.  
3. Put keys in env / Cloudflare secrets — not in the repo.  
4. Configure the webhook endpoint and verify signatures before fulfilling orders.

You can develop the storefront and studio without Stripe.

---

## Quick “is it working?” checklist

- [ ] Homepage loads at http://localhost:3000  
- [ ] Privacy and Terms pages open  
- [ ] Signup / login works with your Supabase project  
- [ ] Account page shows your email  
- [ ] `web/.env.local` exists only on your machine and is not on GitHub  

---

## If something goes wrong

| Symptom | Likely fix |
| --- | --- |
| Auth says “not configured” | `web/.env.local` missing URL or anon key; restart `npm run dev` |
| Login redirect fails | Supabase Auth redirect URL must include `http://localhost:3000/auth/callback` |
| SQL errors on migrate | Run Phase 1 SQL before Phase 2; use a fresh project if unsure |
| `npm` / `node` not found | Reinstall Node LTS and reopen the terminal |
| Studio / AI errors | Expected without OpenAI key unless `ALLOW_DEV_ONLY_MOCKS=true` locally |

---

## What not to do

- Do not disable Row Level Security to “make it work.”  
- Do not put secrets in GitHub issues, Discord, or chat.  
- Do not turn on paid Cloudflare or OpenAI features without reading `docs/costs.md` first.  
- Do not treat Privacy/Terms pages as final legal documents — they still need lawyer review before real customers pay.
