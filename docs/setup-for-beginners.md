# Setup guide for beginners (no coding experience needed)

This walkthrough gets **Custom Keyworks** running on **your computer** and connects it to a **free Supabase** account. You do **not** need to paste any secret keys into chat, email, or Slack — keep them only in a local file on your machine.

**Time:** roughly 20–40 minutes the first time.  
**What you will have at the end:** the site opens in your browser; you can create an account and open Admin as the shop owner.

---

## What you are installing (plain English)

| Piece | What it is |
| --- | --- |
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
git pull
```

---

## Step 3 — Create a free Supabase project

Exact clicks:

1. Open https://supabase.com and sign up (GitHub login is fine).  
2. Click **New project**.  
3. Choose an organization (create one if asked).  
4. **Name** the project something like `custom-keyworks`.  
5. Set a **Database Password** — save it in a password manager. You rarely need it for this guide, but do not lose it.  
6. Pick a **Region** close to you.  
7. Click **Create new project**.  
8. Wait until the project finishes creating (dashboard shows the project as ready).

**Cost:** the free tier is enough to start. See `docs/costs.md` if you want later limits explained.

---

## Step 4 — Apply the database setup (one paste)

The file **`supabase/all-migrations.sql`** is every database migration in order (Phases 1, 2, 4, and 5). Paste it **once** into a **fresh** Supabase project.

Exact clicks:

1. In the left sidebar, click **SQL Editor**.  
2. Click **New query** (or **+ New query**).  
3. On your computer, open this file from the project folder:  
   **`supabase/all-migrations.sql`**  
   (In Cursor/VS Code: open the file from the file tree. On Mac you can also open it in TextEdit.)  
4. Select **all** of the file contents (**Cmd+A** / **Ctrl+A**) and copy (**Cmd+C** / **Ctrl+C**).  
5. Click inside the Supabase SQL Editor and paste (**Cmd+V** / **Ctrl+V**).  
6. Click **Run** (bottom-right of the editor, or **Ctrl/Cmd+Enter**).  
7. Wait until it finishes. You should see a success result with **no red errors**.

Then confirm storage buckets exist:

8. Left sidebar → **Storage**.  
9. You should see private buckets such as **`customer-uploads`**, **`ai-outputs`**, **`production-files`**, and **`manufacturing-previews`**.

If something errors, **stop**. Do not invent workarounds that disable security (RLS). Prefer a brand-new Supabase project and paste `all-migrations.sql` again rather than half-applying files.

> Tip: You can still run the individual files under `supabase/migrations/` one-by-one in filename order if you prefer. The combined file is the same SQL in the same order.

---

## Step 5 — Auth URL configuration (localhost + customkeyworks.com)

Exact clicks:

1. Left sidebar → **Authentication**.  
2. Open **URL Configuration** (under Authentication settings / Configuration — look for **URL Configuration**).  
3. Set **Site URL** to:  
   `http://localhost:3000`  
   (When the live site is on Cloudflare later, change Site URL to `https://customkeyworks.com`.)  
4. Under **Redirect URLs**, add **each** of these (one per line / one “Add URL” each, depending on the UI):  
   - `http://localhost:3000/auth/callback`  
   - `https://customkeyworks.com/auth/callback`  
   - `https://www.customkeyworks.com/auth/callback` *(optional, only if you will use www)*  
5. Click **Save**.

This lets “confirm email” and “reset password” links return to your local site now, and to **customkeyworks.com** after you deploy.

---

## Step 6 — Which keys go in `web/.env.local`

Exact clicks for the keys:

1. Left sidebar → **Project Settings** (gear icon).  
2. Click **API**.  
3. You will see:  
   - **Project URL** → this is `NEXT_PUBLIC_SUPABASE_URL`  
   - **anon public** (or **Publishable**) key → this is `NEXT_PUBLIC_SUPABASE_ANON_KEY`  
4. On your computer, from the project root:

```bash
cp .env.example web/.env.local
```

5. Open **`web/.env.local`** in a text editor. For local browsing + login, fill **only**:

```bash
NEXT_PUBLIC_SITE_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=paste-your-project-url-here
NEXT_PUBLIC_SUPABASE_ANON_KEY=paste-your-anon-key-here
OWNER_EMAILS=you@your-email.com
```

Replace `you@your-email.com` with the **same email you will use to Sign up** on the website. That marks you as the shop **owner** (admin) when the account is created.

### What each name means

| Name in `.env.local` | Where you copy it from | Needed to start? |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Type `http://localhost:3000` yourself | Yes (local) |
| `NEXT_PUBLIC_SUPABASE_URL` | Project Settings → API → Project URL | Yes |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Project Settings → API → anon / public key | Yes |
| `OWNER_EMAILS` | Your own signup email (comma-separated if several) | Strongly recommended |
| `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API → **service_role** (secret) | **No** for login/browsing. Only for the manufacturing worker / some server jobs later. Keep it off your laptop until you need the worker. |
| Stripe / OpenAI keys | Leave empty for now | No |

**Never:**

- Paste the **service_role** key into chat or commit it to GitHub  
- Commit `web/.env.local` (it is gitignored on purpose)  
- Share screenshots that show full secret keys  

---

## Step 7 — Install website packages and start the site

```bash
cd web
npm install
npm run dev
```

When it says the server is ready, open a browser to:

**http://localhost:3000**

You should see the Custom Keyworks homepage (“Your Ideas. Made Real.”).

---

## Step 8 — Create your account (and become admin / owner)

1. On the site, click **Sign up** (or open http://localhost:3000/signup).  
2. Use the **same email** you put in `OWNER_EMAILS`.  
3. Confirm the email if Supabase sends one (check spam).  
   - If email confirmation is annoying while testing: Supabase → **Authentication** → **Providers** → **Email** → you can temporarily disable “Confirm email” on a free project. Re-enable before real customers.  
4. Sign in. Visit **Account**.  
5. Open **Admin** in the nav (or http://localhost:3000/admin). If you see the production dashboard, you are the owner.

### If Admin is missing — promote yourself in Supabase

Exact clicks:

1. Supabase left sidebar → **Table Editor**.  
2. Open the **`profiles`** table.  
3. Find the row with your email.  
4. Edit the **`role`** column from `customer` to **`owner`**.  
5. Save.  
6. Refresh the website and open **/admin** again.

(Optional SQL instead of clicking: SQL Editor → New query → run  
`update public.profiles set role = 'owner' where email = 'you@your-email.com';`  
using your real email. Do not paste that email into chat if you do not want to.)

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
4. Point **customkeyworks.com** DNS at Cloudflare (free SSL).  
5. Set `NEXT_PUBLIC_SITE_URL=https://customkeyworks.com` and keep the Auth redirect URLs from Step 5.  
6. Budget **Workers Paid (~$5/month)** before launch — the free 10 ms CPU limit is usually too small for this app. Set a spending limit.

Full decision notes: `docs/architecture.md` and `docs/costs.md`.  
**Do not** claim the site is “deployed” until you have actually run a successful deploy with your own account.

---

## Where Stripe test mode fits (later)

Payments need Stripe after the storefront/auth work. When ready:

1. Create a Stripe account.  
2. Use **test mode** keys only at first.  
3. Put keys only in env / Cloudflare secrets — not in the repo, never in chat.  
4. Configure the webhook endpoint and verify signatures before fulfilling orders.

You can develop the storefront and studio without Stripe.

---

## Quick “is it working?” checklist

- [ ] Homepage loads at http://localhost:3000  
- [ ] Privacy and Terms pages open  
- [ ] `supabase/all-migrations.sql` ran once with no errors  
- [ ] Storage shows the private buckets  
- [ ] Signup / login works with your Supabase project  
- [ ] Account page shows your email  
- [ ] **/admin** opens for your owner account  
- [ ] `web/.env.local` exists only on your machine and is not on GitHub  

---

## If something goes wrong

| Symptom | Likely fix |
| --- | --- |
| Auth says “not configured” | `web/.env.local` missing URL or anon key; restart `npm run dev` |
| Login redirect fails | Supabase Auth → URL Configuration must include `http://localhost:3000/auth/callback` |
| SQL errors on migrate | Use a **fresh** project and paste `supabase/all-migrations.sql` once |
| Admin missing | Set `OWNER_EMAILS` before signup, or set `profiles.role` to `owner` in Table Editor |
| `npm` / `node` not found | Reinstall Node LTS and reopen the terminal |
| Studio / AI errors | Expected without OpenAI key unless `ALLOW_DEV_ONLY_MOCKS=true` locally |

---

## What not to do

- Do not disable Row Level Security to “make it work.”  
- Do not put secrets in GitHub issues, Discord, or chat.  
- Do not turn on paid Cloudflare or OpenAI features without reading `docs/costs.md` first.  
- Do not treat Privacy/Terms pages as final legal documents — they still need lawyer review before real customers pay.
