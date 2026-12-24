# Annual Runbook — Rolling the 4CD Pitch Competition to a New Cycle

Most annual updates now happen directly inside the **Organizer Console (`/4cd/admin`)** rather than by editing HTML files. The homepage (`/` and `/4cd`), timelines, prizes, rubrics, People's Choice voting, and winners archive all update straight from Postgres.

---

## 1. Roll to a New Competition Year (`/4cd/admin`)

1. Sign in as an organizer at `/login` and open **`/4cd/admin`**.
2. In **Overview & Cycle**, use **Create Cycle** to create the new year (e.g., `2028`), configure its dates (preserving the 4CD timing rules below), and activate it when ready.
3. **Timing constraints to keep consistent:**
   - **Application deadline:** Monday at 11:59pm PT (screening begins the next morning).
   - **Finalists announced:** Friday, **exactly two weeks before the live final** so teams receive a full two weeks of mentoring.
   - **Live final:** Friday morning at Diablo Room, DVC Pleasant Hill campus.
4. Set the lifecycle phase as the season progresses:
   - `upcoming` → before applications open
   - `open` → applicants can sign up, verify phone via SMS OTP, upload a PDF deck (≤ 15 slides), and submit
   - `screening` → application form locks automatically; invite screeners & run **Auto-Assign 2 Screeners**
   - `mentoring` → promote Top 10 + ordered Alternates in **Screening & Roster** and notify them by email
   - `final` → judges score live at `/4cd/judge` (strictly isolated from Round 1 scores); toggle **Open Live Voting** to activate `/4cd/vote` and project the stage QR code
   - `completed` → assign 1st / 2nd / 3rd / People's Choice winners in **Deliberation & Results** and click **Publish Results to Homepage**

---

## 2. Managing Screeners, Judges & Stand-Ins

- Invite panelists in **`/4cd/admin` → Screening & Roster** (including last-minute stand-in judges flagged as **Stand-in**).
- Invites send a magic link email via Resend (or log to **Settings & Logs** when running locally).
- Screeners who have a conflict of interest can click **Recuse** on any assignment; re-run **Auto-Assign 2 Screeners** to fill the open slot automatically.

---

## 3. Optional Print Pieces, Flyers & Slide Deck

Legacy static print/display assets are preserved under `public/`:

- **Slide deck:** `/slides` (`public/slides/index.html`) — 11-slide 16:9 deck (arrow keys to advance, `F` fullscreen).
- **Printable flyers:** `public/flyers/flyer-full.html`, `public/flyers/flyer-quarter.html`, and `public/flyers/screen-slide.html` (linked from the homepage FAQ).
- **Event-day print PDFs (program, certificates, judge name tents):** `public/print/` — run `public/print/render.sh` after updating team/judge lists if you need printed handouts for the Diablo Room.

---

## 4. Onboarding Additional Schools (Multi-Tenant)

Super-admins can open **`/platform`** to create new school tenants with:
- A unique handle (e.g., `/laney-college`)
- Optional custom domain (e.g., `pitch.laney.edu`)
- Custom primary/secondary brand colors
- Independent cycles, applicants, screeners, judges, voting ballots, and message logs

---

## 5. Production Database Migrations

Whenever schema changes are pushed to `src/db/schema.ts`:

```bash
pnpm db:generate
DATABASE_URL="<neon-pooled-url>" pnpm db:migrate
```

*(Keep `DATABASE_URL` in Vercel Project Settings pointing at your Neon pooled URL and verify `pnpm test && pnpm typecheck && pnpm lint && pnpm build` pass before deploying.)*
