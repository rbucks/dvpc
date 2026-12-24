# Annual Runbook — Rolling the 4CD Pitch Competition to a New Cycle

Most annual updates happen directly inside the **Organizer Console (`/4cd/admin`)** rather than by editing HTML files. The homepage (`/` and `/4cd`), timelines, prizes, agenda, keynote, rubrics, Current Finalists showcase, People's Choice voting, and winners archive all update straight from Postgres.

---

## 1. Roll to a New Competition Year (`/4cd/admin`)

1. Sign in as an organizer at `/login` and open **`/4cd/admin`**.
2. In **Overview & Cycle**:
   - Use **Create New Competition Cycle** to create the new year (e.g., `2028`) with its venue, milestone dates (`opensAt`, `deadlineAt`, `finalistsAnnouncedAt`, `finalEventAt`), and optional **Activate immediately** toggle.
   - To switch to an existing cycle later, click **Activate Cycle** in the **All Cycles** list (atomically deactivates the prior active cycle).
   - Click **Edit Dates, Venue, Prizes & Agenda** to update milestone dates, venue, hero labels, slide/team/finalist limits, keynote speaker, prizes, timeline milestones, and event-day agenda.
3. **Timing constraints to keep consistent:**
   - **Application deadline:** Monday at 11:59pm PT (screening begins the next morning).
   - **Finalists announced:** Friday, **exactly two weeks before the live final** so teams receive a full two weeks of mentoring.
   - **Live final:** Friday morning at Diablo Room, DVC Pleasant Hill campus.
4. Set the lifecycle phase as the season progresses:
   - `upcoming` → before applications open (`/[tenant]/apply` shows a closed notice with open/close dates)
   - `open` → applicants can sign up, verify phone via SMS OTP, upload a validated PDF deck (≤ 15 slides), and submit; `opensAt` and `deadlineAt` are enforced automatically
   - `screening` → application form locks automatically (organizers can grant per-applicant extensions via **Applications → Inspect → Per-Applicant Deadline Override**); invite screeners & run **Auto-Assign 2 Screeners**
   - `mentoring` → promote Top 10 + ordered Alternates in **Screening & Roster** (sends decision emails for finalist, alternate, promoted alternate, and not selected), arrange **Finalist Pitch Order**, and use **Promote Alternate** if a finalist withdraws (a team that has withdrawn can only be brought back with **Restore**, and an application that was never submitted cannot be given any of these statuses; see section 2); anonymized screener coaching feedback becomes visible on applicant dashboards and the **Current Finalists** showcase appears on the homepage
   - `final` → Finalist Action Center locks read-only; judges score live at `/4cd/judge` (strictly isolated from Round 1 scores); toggle **Open Live Voting** to activate `/4cd/vote` and project the stage QR code (the ballot lists finalists only in `mentoring`, in `final`, or after results are published; voting stays closed in any other phase even if the toggle is on)
   - `completed` → assign 1st / 2nd / 3rd / People's Choice winners in **Deliberation & Results** and click **Publish Results to Homepage**. You pick the People's Choice winner yourself; the vote count is a guide and never fills it in. The confirmation lists all four winners and the current vote counts, and says when your choice replaces a saved one or a team you chose is no longer a finalist. Read it before you confirm. A team can win one place, plus People's Choice. If the active cycle changed while your screen was open, nothing is saved: reload the page and choose again. If a draft was saved before this rule, check that its People's Choice winner is the one you want. Founder names and prize badges populate automatically from `application_members` and `cycles.prizes`.

---

## 2. Managing Applications, Screeners, Judges & Stand-Ins

- **Inspect Applications & Extensions:** In **`/4cd/admin` → Applications**, click any row (or **Inspect**) to review full written answers, team members, initial/final PDF decks, YouTube links, screener scores & coaching feedback, confirmation/withdrawal status, and to grant or clear a **Deadline Override** (`deadlineOverrideUntil`).
- **Panel Roster:** Invite screeners, judges, stand-ins, and co-admins in **`/4cd/admin` → Screening & Roster**. Use **Copy Invite Link** for pending invites, **Deactivate / Reactivate** to pause panelist access, or **Remove** (confirmed) to delete a roster entry.
- **Removing or deactivating** someone ends that role straight away, including school-wide admin access, and their old invite link stops working. Anything they were still sending at that moment is refused. To bring the same person back, use **Reactivate**. If the wrong person accepted an invite, **Deactivate** or **Remove** their entry and invite the address again: the entry then belongs only to the invited address. A new judge or screener link works for whoever you send it to. After a new invite, someone who had accepted with a different address must open the new link. Do not use **Reactivate** for this, because it brings back the account that accepted. Reviews they already submitted are kept. Anyone can be removed, including yourself and the last admin; a platform super-admin can then restore access.
- An **admin invite works only for the address you invited**, once that person has verified it. If they sign up with a different address, the link refuses them and nothing changes: invite the address they use, then **Remove** the first invite. Judge and screener links still work for whoever opens them, so send them with care.
- The roster shows who sent each invite. **Copy Invite Link** on an admin invite appears only for the admin who sent it. To send someone else's invite again, invite the address yourself: the earlier link stops working and the invite becomes yours.
- **Removing or deactivating an admin also cancels the admin invites they sent** that nobody has accepted yet, in every cycle of the school. The message afterwards lists them; send again the ones you still want. Admins they invited who have already accepted keep their access, and so does anyone who already had a verified account when they were invited, because they become an admin at once. Look for the removed admin's name after "Invited by" on the roster, and remove those people too if needed.
- An **admin invite for the active cycle** also covers the whole school, so that person keeps access when you activate the next cycle. An invite for a past cycle covers only that cycle. An admin carried over this way is not listed on the new cycle's roster; to remove them, invite them as an admin of the current cycle and then **Remove** that entry.
- **Invitees must verify their email address** before any screener, judge or admin access works. Someone who signs up with a password should open the verification link in the same browser. Opened anywhere else, it clears that password (it may have been set by a stranger), and they can set a new one with **Forgot password** or sign in with a magic link.
- Invites send an invite link by email. **Settings & Logs** shows that the email was sent but never shows its link; use **Copy Invite Link** on the roster instead. Password-reset, sign-in and verification emails belong to no school and do not appear there.
- Screeners who have a conflict of interest can click **Recuse** on any assignment; re-run **Auto-Assign 2 Screeners** to fill the open slot automatically.
- **Decision emails:** the leaderboard shows what happened to the email about a team's current status.
  - **Email sent:** the email service accepted it. It is not sent again.
  - **Email failed:** it was rejected and not delivered. The team's status is saved. Click **Send Email Again**.
  - **Email not confirmed:** the reply was lost, so it may have arrived. Ask the team first, then use **Send Email Again** and confirm.
  - Nothing is shown if no email was sent for the current status, or if the status was set before this record existed (see section 5).
- **Restoring a team that withdrew by mistake:** click **Restore** on its leaderboard row and confirm.
  - It goes back to under review, or to a draft if it was never submitted. It does not become a finalist or alternate again, and no email is sent. Promote it as usual afterwards.
  - Removed: its finalist or alternate place, pitch order, attendance confirmation and any award. If it had a place in published results, choose the winners again.
  - Judge scores go back to drafts, so each judge must submit again for them to count.
  - Kept: screening scores, decks, video link and audience votes. The votes count again if it is promoted.
  - If you promote it again, the team must confirm again, which is not possible once the phase is `final`.
  - A draft restored after the deadline needs a **Deadline Override** before the team can submit it.
- After removing or deactivating a screener, re-run **Auto-Assign 2 Screeners** too. It hands their unfinished reviews to other screeners and keeps the reviews they completed.

---

## 3. Optional Print Pieces, Flyers & Slide Deck (4CD Only)

4CD's static print/display assets are preserved under `public/` and gated strictly to the `4cd` tenant on the homepage FAQ:

- **Slide deck:** `/slides` (`public/slides/index.html`) — 11-slide 16:9 deck (arrow keys to advance, `F` fullscreen).
- **Printable flyers:** `public/flyers/flyer-full.html`, `public/flyers/flyer-quarter.html`, and `public/flyers/screen-slide.html` (linked from the 4CD homepage FAQ; re-export static `.jpg`/`.png` renders if you change dates).
- **Event-day print PDFs (program, certificates, judge name tents):** `public/print/` — update team/judge lists in the HTML templates and run `public/print/render.sh` if you need printed handouts for the Diablo Room.

---

## 4. Onboarding Additional Schools (Multi-Tenant)

Super-admins can open **`/platform`** to create new school tenants with:
- A unique handle (e.g., `/laney-college`)
- Optional custom domain (e.g., `pitch.laney.edu` — shorthand routes `/apply`, `/dashboard`, `/vote`, `/screen`, `/judge`, `/admin` resolve the host automatically via `/api/tenant-redirect` or optional `TENANT_HOST_MAP`)
  - Only a super-admin can set, change or clear a school's custom domain, when creating the school or later in that school's **Settings & Logs**. School admins see it there but cannot edit it.
  - Sign-up and sign-in work on that domain as soon as it is saved here and points at the site over https. Emailed links (verify, sign in, reset password) always open on the main site. Someone who signed up with a password on the school's domain therefore sets a new password after verifying, and signs in separately on each domain.
- Custom primary/secondary brand colors and campus/college list (propagated into `/login`, `/signup`, `/verify-phone`, `/forgot-password`, `/reset-password`, `/account`, and SMS OTP copy)
- Independent cycles, applicants, screeners, judges, voting ballots, and tenant-scoped message logs

---

## 5. Production Database Migrations

Whenever schema changes are pushed to `src/db/schema.ts`:

```bash
pnpm db:generate
DATABASE_URL="<neon-pooled-url>" pnpm db:migrate
```

**`0002_decision_email`** adds one empty column that records each decision email. Run it **before** deploying the code that uses it; the older code keeps working with it. Existing entries are not changed: they show no email status, even if an email was sent or failed, and that email cannot be sent again from the console. For those, check **Settings & Logs**.

**`0003_deck_uploads`** adds one empty table that holds permission to upload a deck until the upload is finished. Run it **before** deploying the code that uses it: without it, no deck can be uploaded. The older code ignores it. Existing entries and decks are not changed.

**`0004_invite_senders`** adds one empty column that records who sent each invite. Run it **before** deploying the code that uses it; the older code ignores it. No existing row is changed. Admins who have accepted keep their access, and existing judge and screener invites still work. An admin invite that was still pending has no recorded sender, so it **stops working**, both by its link and by signing up at that address. The roster marks it; invite the address again.

**Check who has admin access** after this migration, before launch, and whenever an organizer leaves:

```sql
-- Everyone who is an admin of a school. Remove anyone you do not recognise.
SELECT t.slug, u.email FROM tenant_memberships m
JOIN tenants t ON t.id = m.tenant_id JOIN "user" u ON u.id = m.user_id
WHERE m.role = 'tenant_admin'
UNION
SELECT t.slug, coalesce(u.email, r.invited_email) FROM cycle_roles r
JOIN tenants t ON t.id = r.tenant_id LEFT JOIN "user" u ON u.id = r.user_id
WHERE r.role = 'admin' AND r.is_active AND r.user_id IS NOT NULL ORDER BY 1, 2;
-- Platform super-admins.
SELECT email FROM "user" WHERE is_super_admin;
-- Admin invites nobody has accepted, and who sent them. An empty sender does not work.
SELECT t.slug, r.invited_email, s.email AS sent_by FROM cycle_roles r
JOIN tenants t ON t.id = r.tenant_id LEFT JOIN "user" s ON s.id = r.invited_by
WHERE r.role = 'admin' AND r.user_id IS NULL ORDER BY 1, 2;
```

Super-admin is taken away in the database, not on the roster, so that does not cancel the invites the person sent. Remove those by hand from the last list.

*(Keep `DATABASE_URL` in Vercel Project Settings pointing at your Neon pooled URL and verify `pnpm test && pnpm typecheck && pnpm lint && pnpm build` pass before deploying.)*

---

## 5. Private Storage for Pitch Decks

Uploaded decks are kept in a **private** Vercel Blob store. People open them only through the site (`/api/uploads/...`), which checks who is asking every time. On Vercel, both production and preview deployments need a private store. If it is missing or public, uploads fail with a plain message before the browser sends the deck, and nothing is saved anywhere else.

Decks can be up to 20 MB. Vercel does not accept a request that large by default, so the browser sends the file straight to the store, with a link that works for 15 minutes, for one new PDF. The site then reads the stored file, checks it, saves the checked copy under a new name and attaches that. Until then the entry keeps its earlier deck.

In the store you will see:

- `store-check.txt`: a tiny file the site saves before each upload, to be sure the store is private. Leave it.
- `incoming/`: files that are not attached to any entry. The site deletes them once they are attached or refused. If someone closes the page halfway, Vercel deletes the file by itself after a day or two. Never link to these files.
- Everything else: attached decks, and older ones that have since been replaced.

**Set up (once, before launch):**

1. In the Vercel project, open **Storage → Create Storage → Blob → Continue**, set access to **Private**, and create it. A store cannot be switched from public to private later, so create a new one if the current store is public.
2. Connect the store to this project for **Production** and **Preview**. Use a separate store for Preview if test decks should stay apart from real ones.
3. Check that **Settings → Environment Variables** now lists `BLOB_STORE_ID`. Vercel adds it and signs the site in by itself. If you connect with a read-write token instead, `BLOB_READ_WRITE_TOKEN` must be the token of the private store. Remove both variables if they belong to an old public store.
4. Redeploy.

**Check that decks are private:**

1. On the deployed site, upload a test deck **between 4.5 and 20 MB** as an applicant (a small one does not test the limit that matters). It should say the deck was uploaded, with the right number of slides. Open it from the dashboard and scroll to the last slide. Do the same with a finalist's final deck. No local test can show that the real store accepts uploads from a browser, so do not skip this.
2. In Vercel, open the store, find the file and copy its URL. The host must end in `.private.blob.vercel-storage.com`.
3. Open that URL in a private browser window, or run `curl -I '<url>'`. It must be refused (403). If the PDF opens, stop and do not launch.
4. Open the deck's own site link (`/api/uploads/...`) in the private window. It must say `Unauthorized`.

5. In the store, check that `incoming/` holds nothing from this test.
6. Upload a PDF with too many slides. It must be refused with a message, and the earlier deck must still open.

**If uploads or decks fail:** look for `[storage]` in the Vercel runtime logs. The line says what to fix. If the page says the deck didn't upload and there is no such line, the browser could not reach the store: open the browser's developer tools, repeat the upload and look at the failed `PUT` request to `vercel.com`. A school network or a browser extension can block it. The address of that request is a working upload link for 15 minutes, so do not paste it anywhere.

**Slow connections:** an upload must finish within 15 minutes. A deck being opened must arrive within the site's function time limit (300 seconds by default on Vercel), which for 20 MB means about 0.6 Mbit/s.

**Decks uploaded before this change:** they were saved with a public link. The site no longer shows or opens those links, so the entry looks as if it has no deck and the team must upload it again. The public link itself still opens for anyone who has it until you delete the file. Find these entries with:

```sql
SELECT id, business_name, status FROM applications
WHERE initial_deck_url LIKE 'http%' OR final_deck_url LIKE 'http%';
```

Ask those teams to upload again (reopen the deadline with a **Deadline Override** if needed), then delete the old files, or the whole old public store, in Vercel.

---

## 6. Upgrading better-auth

`better-auth` is pinned to an exact version because the protection against sign-in races depends on how it works inside. Before any upgrade, change the version on a branch and run:

```bash
pnpm exec vitest run --project db src/test/sign-in-race.test.ts
```

If a test fails, do not upgrade. If it passes, run the full test suite as well.
