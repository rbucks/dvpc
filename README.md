# The 4CD Pitch Competition — Multi-Tenant Web App

A unified, multi-tenant **Next.js 15 (App Router)** web application that combines the public marketing site for [www.4cdpitch.com](https://www.4cdpitch.com) with the complete pitch competition workflow: persistent student accounts with mandatory **SMS OTP phone verification**, applications with **automatic 15-slide PDF validation**, **2-screener blind screening**, **isolated live-final judge scoring**, **People's Choice audience voting**, and **organizer / platform administration**.

---

## Architecture

- **Framework:** Next.js 15 (App Router, React 19, TypeScript, Tailwind CSS v4 + CSS custom property brand tokens)
- **Database:** PostgreSQL + Drizzle ORM (`drizzle-orm/node-postgres` — local Homebrew Postgres in dev, **Neon Postgres** pooled `DATABASE_URL` on Vercel)
- **Auth:** [Better Auth](https://www.better-auth.com/) in Postgres (Email + Password + Magic Link invites for screeners, judges, and co-admins; works with any email address)
- **Phone OTP Verification:** Dedicated `phone_verifications` table with HMAC-SHA256 6-digit OTPs, 10-min expiry, 5-attempt cap, 60-sec resend cooldown. Sends via **Twilio SMS** in production; without the Twilio env vars, local dev prints the code to stdout and a deployment tells the applicant that the code could not be sent. `communication_logs` records each text without its wording.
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
pnpm db:seed        # Production-safe: 4CD tenant + 2024/2025/2026 archives + 2027 cycle (closed)
pnpm db:seed:demo   # Local dev only: demo accounts, sample PDF decks, /sample-college tenant; opens 2027
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### Demo Accounts (from `pnpm db:seed:demo`)

The command prints one new password for all demo accounts, once, each time it runs. Set `DEMO_PASSWORD` in `.env.local` to choose it yourself. The command works only on a database on your own computer (`localhost`, `127.0.0.1` or `::1`).

| Role | Email | Notes |
|---|---|---|
| Super-Admin & Organizer | `admin@example.com` | Access to `/4cd/admin` and `/platform` |
| Screener 1 | `screener1@example.com` | Blind Round 1 screening queue |
| Screener 2 | `screener2@example.com` | Blind Round 1 screening queue |
| Judge 1 | `judge1@example.com` | Isolated Round 2 live final scorecard |
| Judge 2 | `judge2@example.com` | Isolated Round 2 live final scorecard |
| Student (Phone Verified) | `student@example.com` | Has 3 sample 2027 applications |
| Student (Unverified Phone) | `newstudent@example.com` | Tests mandatory SMS OTP gate |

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

Follow **[section 1 of RUNBOOK.md](RUNBOOK.md#1-first-launch-in-this-order)** from top to bottom. It is the only list of launch steps: services, settings, database, first admin, and the checks to make before opening applications.

Two rules that are easy to miss:

- **Migrate the database before you deploy** code that needs it. The other way round, the site fails until the migration has run.
- **Every deployment, previews included, needs its own settings, and a preview never uses the production database.** Without `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` the app refuses to run, and the Vercel runtime log names what is missing. Nothing is needed for `pnpm dev` beyond the local setup above.

`pnpm db:seed:demo` is for your own computer and refuses any other database. One of its accounts is a super-admin.
