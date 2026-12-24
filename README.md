# The 4CD Pitch Competition — Multi-Tenant Web App

A unified, multi-tenant **Next.js 15 (App Router)** web application that combines the public marketing site for [www.4cdpitch.com](https://www.4cdpitch.com) with the complete pitch competition workflow: persistent student accounts with mandatory **SMS OTP phone verification**, applications with **automatic 15-slide PDF validation**, **2-screener blind screening**, **isolated live-final judge scoring**, **People's Choice audience voting**, and **organizer / platform administration**.

---

## Architecture

- **Framework:** Next.js 15 (App Router, React 19, TypeScript, Tailwind CSS v4 + CSS custom property brand tokens)
- **Database:** PostgreSQL + Drizzle ORM (`drizzle-orm/node-postgres` — local Homebrew Postgres in dev, **Neon Postgres** pooled `DATABASE_URL` on Vercel)
- **Auth:** [Better Auth](https://www.better-auth.com/) in Postgres (Email + Password + Magic Link invites for screeners, judges, and co-admins; works with any email address)
- **Phone OTP Verification:** Dedicated `phone_verifications` table with HMAC-SHA256 6-digit OTPs, 10-min expiry, 5-attempt cap, 60-sec resend cooldown. Sends via **Twilio SMS** in production; logs to stdout + `communication_logs` (with a dev-mode banner outside production) when Twilio env vars are unset.
- **File Storage (Pitch Decks):** a **private Vercel Blob** store on every deployment, including previews; `.local-uploads/` (gitignored) in local dev without a store. Browsers send decks straight to the store, and a deck is attached only after the server has checked the stored file. Both are read only through the authenticated `/api/uploads/[...key]` route. Validates `%PDF-` magic bytes, ≤ 20 MB, and **≤ `cycle.maxSlides` (15) pages** via `pdf-lib`.
- **Transactional Email:** **Resend** (`RESEND_API_KEY`) in production; logs to stdout when unset. Every email is also recorded in `communication_logs` (viewable in `/[tenant]/admin` → **Settings & Logs**) with reset, sign-in, verification and invite links removed. In local dev, copy those links from the server console.
- **Static Assets Preserved:** `public/assets/`, `public/flyers/`, `public/slides/` (rewritten at `/slides`), and `public/print/`.

---

## Multi-Tenancy

Every school/organization gets an isolated handle (`/[tenant]`):

- `/4cd` — The 4CD Pitch Competition (also served directly at `/` on `www.4cdpitch.com`, `4cdpitch.com`, and `localhost:3000` via `DEFAULT_TENANT_SLUG=4cd`)
- `/4cd/dashboard` — Persistent applicant dashboard & finalist action center (shorthand `/dashboard` redirects here)
- `/4cd/apply` — Application form (server-enforced SMS OTP gate + PDF slide check; shorthand `/apply` redirects here)
- `/4cd/screen` — Round 1 blind screening queue with inline PDF viewer (50-pt rubric)
- `/4cd/judge` — Round 2 live final judging scorecard (strictly isolated from Round 1)
- `/4cd/vote` — Public mobile People's Choice ballot (anti-duplicate signed cookie)
- `/4cd/admin` — Organizer console (cycle controls, applications + verified phone numbers + CSV export, screening roster/auto-assign/leaderboard, deliberation + live People's Choice tally + QR code, publish results to homepage, settings & message logs)
- `/sample-college` — Demo second school tenant (burgundy/gold palette) included in `db:seed:demo`
- `/platform` — Super-admin console to onboard additional schools with custom handles, domains, and themes
- `/account` — Cross-cycle & cross-tenant persistent account page

---

## Local Development

### Prerequisites
- Node.js 20+ and `pnpm`
- Local PostgreSQL 14+ running (e.g., `brew services start postgresql@14`)

### Setup

```bash
pnpm install
cp .env.example .env.local
# Edit .env.local with your DATABASE_URL and generated BETTER_AUTH_SECRET

createdb pitch4cd
pnpm db:migrate
pnpm db:seed        # Production-safe: 4CD tenant + 2024/2025/2026 archives + 2027 cycle
pnpm db:seed:demo   # Local dev only: demo accounts, sample PDF decks, /sample-college tenant
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### Demo Accounts (from `pnpm db:seed:demo`)

Password for all demo accounts: **`PitchDemo2027!`**

| Role | Email | Notes |
|---|---|---|
| Super-Admin & Organizer | `admin@4cdpitch.com` | Access to `/4cd/admin` and `/platform` |
| Screener 1 | `screener1@4cdpitch.com` | Blind Round 1 screening queue |
| Screener 2 | `screener2@4cdpitch.com` | Blind Round 1 screening queue |
| Judge 1 | `judge1@4cdpitch.com` | Isolated Round 2 live final scorecard |
| Judge 2 | `judge2@4cdpitch.com` | Isolated Round 2 live final scorecard |
| Student (Phone Verified) | `student@4cdpitch.com` | Has 3 sample 2027 applications |
| Student (Unverified Phone) | `newstudent@4cdpitch.com` | Tests mandatory SMS OTP gate |

---

## Verification Scripts

```bash
pnpm test        # Unit tests, plus route and session tests against a throwaway local Postgres
pnpm typecheck   # tsc --noEmit
pnpm lint        # ESLint
pnpm build       # Production Next.js build
```

The database tests start their own temporary Postgres with `initdb` and `pg_ctl` (both must be on `PATH`) and delete it afterwards. They never read `DATABASE_URL` or any `.env` file, and email and network calls are stubbed.

---

## Deploying to Vercel

1. **Create / Link Project** in Vercel (import `rbucks/dvpc` or run `vercel link` / `vercel --prod`).
2. **Provision Storage via Vercel Marketplace / Dashboard:**
   - **Neon Postgres** → sets `DATABASE_URL` (use the pooled connection string)
   - **Vercel Blob**, with access set to **Private** → sets `BLOB_STORE_ID`. Deck uploads fail without a private store. See "Private storage for pitch decks" in [RUNBOOK.md](RUNBOOK.md).
3. **Configure Environment Variables** in Vercel Project Settings (Production & Preview):
   - `DATABASE_URL` (from Neon)
   - `BLOB_STORE_ID` (added by Vercel when you connect the private Blob store). `BLOB_READ_WRITE_TOKEN` is needed only if you connect the store with a token instead.
   - `BETTER_AUTH_SECRET` (generate with `openssl rand -hex 32`)
   - `OTP_SECRET` (generate with `openssl rand -hex 32`)
   - `BETTER_AUTH_URL` (`https://www.4cdpitch.com`)
   - `NEXT_PUBLIC_APP_URL` (`https://www.4cdpitch.com`)
   - `DEFAULT_TENANT_SLUG` (`4cd`)
   - `RESEND_API_KEY` and `RESEND_FROM_EMAIL` (for transactional emails & magic links)
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` (for live SMS OTP codes)
   - `SEED_ADMIN_EMAIL` (e.g., `rbuckley@dvc.edu` — sign up with this email, **click the verification link**, then re-run `pnpm db:seed` to grant super-admin + 4CD admin; the seed refuses an unverified account)
4. **Run Migrations & Production Seed** against Neon Postgres:
   ```bash
   DATABASE_URL="<neon-pooled-url>" pnpm db:migrate
   DATABASE_URL="<neon-pooled-url>" pnpm db:seed
   ```
   *(Do **not** run `pnpm db:seed:demo` against production.)*
5. **Custom Domain Cutover (`www.4cdpitch.com`):**
   - Add `www.4cdpitch.com` and `4cdpitch.com` in Vercel → Project → Settings → Domains.
   - Update DNS records per Vercel's instructions (replacing the old GitHub Pages CNAME).
   - Once DNS resolves, remove the legacy `CNAME` file if desired.
