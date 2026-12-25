# Runbook — Launching and Running the 4CD Pitch Competition

Most annual updates happen directly inside the **Organizer Console (`/4cd/admin`)** rather than by editing HTML files. The homepage (`/` and `/4cd`), timelines, prizes, agenda, keynote, rubrics, Current Finalists showcase, People's Choice voting, and winners archive all update straight from Postgres.

---

## 1. First Launch, in This Order

Do every step once, from top to bottom. Do not open applications (step 15) until every check before it has passed. Start steps 3 and 4 early: approval for email and texts can take days.

`<...>` marks something you fill in. Keep the real values in Vercel or a password manager, never in this repo, a ticket or a chat.

**Services**

1. **Project.** Import this repo as a project in Vercel. The first deployment will show an error page until the settings below exist. That is expected.
2. **Databases.** Create **two** Neon Postgres databases: one for Production, one for Preview. A preview must never use the production database. Copy the pooled connection URL of each.
3. **Email.** In Resend, add the domain you will send from, add the DNS records it shows, and wait until it says the domain is verified. Then create an API key.
4. **Texts.** In Twilio, buy a number that can send texts to the US and complete the registration Twilio asks for (A2P 10DLC for a local number, or toll-free verification). Unregistered numbers are blocked by phone companies. Applicants cannot submit without a code sent by text.
5. **Private file store.** Follow "Set up" in section 8. The store must be **Private**.

**Settings**

6. In Vercel → Settings → Environment Variables, set these for **Production**. Set the first four, with different values, for **Preview** too.

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the Neon URL of that environment's own database |
   | `BETTER_AUTH_SECRET` | output of `openssl rand -hex 32`; different for each environment |
   | `BETTER_AUTH_URL` | the site's address, e.g. `https://www.4cdpitch.com` |
   | `NEXT_PUBLIC_APP_URL` | the same address |
   | `OTP_SECRET` | another `openssl rand -hex 32` |
   | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | from step 3; the sender must be on the verified domain |
   | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | from step 4 |
   | `DEFAULT_TENANT_SLUG` | `4cd` |
   | `BLOB_STORE_ID` | added by Vercel in step 5; check that it is there |

   - Without the first four, the app refuses to run, and the runtime log names what is missing. A secret that is short or copied from this repo's code is refused too.
   - The email, text and storage settings are **not** checked at start. Without the email or text ones the site says it sent a message and sends nothing, so do steps 13 and 14.
   - `NEXT_PUBLIC_APP_URL` is written into the site when it is built. After changing any setting, redeploy.
   - Changing `BETTER_AUTH_SECRET` later signs everyone out. Changing `OTP_SECRET` cancels codes already sent and lets a phone that has voted vote again, so never change it during the final.

**Database, then deployment**

7. **Migrate before you deploy.** On your own computer, in a copy of this repo:

   ```bash
   pnpm install --frozen-lockfile
   DATABASE_URL="<production database URL>" pnpm db:migrate
   DATABASE_URL="<production database URL>" pnpm db:seed
   ```

   The seed must end with "Competition data is ready". It adds the 4CD school, the past winners and the 2027 cycle, which is **closed**. It gives nobody admin access. Running it again changes nothing that is already there. `db:seed:demo` is only for a developer's own computer and refuses any other database.

   Do the same with the preview database URL.
8. **Deploy** in Vercel (Redeploy, now that the settings exist). Open the site and `/login`. If you see an error, look for `[settings]` in the runtime log.
9. **Domain.** Add `www.4cdpitch.com` and `4cdpitch.com` in Vercel → Settings → Domains and change the DNS records as it says. Wait until `https://www.4cdpitch.com` opens the new site before going on, because emailed links use that address.

**First organizer**

10. Sign up on the site with the organizer's address and open the link in the verification email. Then, on your own computer:

    ```bash
    DATABASE_URL="<production database URL>" pnpm db:admin <organizer email>
    ```

    It must say that the address "is now a super-admin and a 4CD admin". Anything else is an error that says what to do, and no access was given.
11. Reload the site and open `/platform` and `/4cd/admin`. Then run the three queries under "Check who has admin access" in section 7. Only people you expect may appear.

**Checks with the real services**

12. **Backup and rollback.** In Neon, check how far back the database can be restored, and practise it once: restore to a new branch and look at the data. Before every migration also keep a copy: `pg_dump "<production database URL>" > backup.sql`, stored somewhere private, because it holds applicants' personal details. If a deployment goes wrong, use **Instant Rollback** in Vercel. Migrations do not need to be undone.
13. **Email.** With an address at each college (their filters differ) and one Gmail address: sign up, open the verification link, use **Forgot password**, and send yourself a judge invite from the roster. Each must arrive within a few minutes, outside the spam folder, and its link must open `https://www.4cdpitch.com`. In Resend, check that each shows as delivered. "Email sent" in our console means only that Resend accepted it.
14. **Texts and files.** Verify a real mobile number on the site: the text must arrive and the code must work. Try phones on two different networks. If the page says it sent a code and none comes, check the `TWILIO_` settings and Twilio's own log. Then do all of "Check that decks are private" in section 8.

**Open**

15. In `/4cd/admin` → **Overview & Cycle**, check every date, the venue, prizes and limits of the 2027 cycle. When everything above has passed, set the phase to `open`. Applications start at the **opening date**, even if the phase is already `open`, and stop at the deadline.
16. As soon as applications have started, and before you announce it, submit one complete test entry as an applicant with a real deck. Look at it in the console, then withdraw it. The site takes no entries before the opening date, so to try this earlier, set an earlier opening date in step 15 and put the real one back afterwards.

---

## 2. Roll to a New Competition Year (`/4cd/admin`)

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

## 3. Managing Applications, Screeners, Judges & Stand-Ins

- **Inspect Applications & Extensions:** In **`/4cd/admin` → Applications**, click any row (or **Inspect**) to review full written answers, team members, initial/final PDF decks, YouTube links, screener scores & coaching feedback, confirmation/withdrawal status, and to grant or clear a **Deadline Override** (`deadlineOverrideUntil`).
- **Decks near the deadline:** an application deck is on time if the server received its last request before the deadline, even if the check of the file ends after it. If the applicant sees a message to try again, the new try must also arrive before the deadline, or needs a **Deadline Override**. Each account has one deck checked at a time, across all its entries.
- **Panel Roster:** Invite screeners, judges, stand-ins, and co-admins in **`/4cd/admin` → Screening & Roster**. Use **Copy Invite Link** for pending invites, **Deactivate / Reactivate** to pause panelist access, or **Remove** (confirmed) to delete a roster entry.
- **Removing or deactivating** someone ends that role straight away, including school-wide admin access, and their old invite link stops working. Anything they were still sending at that moment is refused. To bring the same person back, use **Reactivate**. If the wrong person accepted an invite, **Deactivate** or **Remove** their entry and invite the address again: the entry then belongs only to the invited address. A new judge or screener link works for whoever you send it to. After a new invite, someone who had accepted with a different address must open the new link. Do not use **Reactivate** for this, because it brings back the account that accepted. Reviews they already submitted are kept. Anyone can be removed, including yourself and the last admin; a platform super-admin can then restore access.
- An **admin invite works only for the address you invited**, once that person has verified it. If they sign up with a different address, the link refuses them and nothing changes: invite the address they use, then **Remove** the first invite. Judge and screener links still work for whoever opens them, so send them with care.
- The roster shows who sent each invite. **Copy Invite Link** appears only for the admin who sent the invite. To send someone else's invite again, invite the address yourself: the earlier link stops working and the invite becomes yours.
- **Removing or deactivating an admin also cancels every invite they sent** that nobody has accepted yet: judges, screeners, stand-ins and admins, in every cycle of the school. Links those people already received stop working. The message afterwards lists each address and role; invite again the ones you still want. Do not remove an organizer shortly before the final without checking this list. Invites sent by other admins, and people who have accepted, are not affected. Admins they invited who have already accepted keep their access, and so does anyone who already had a verified account when they were invited, because they become an admin at once. The message also names the admins they invited who still have access. Check each one, and remove those who should not have it.
- An **admin invite for the active cycle** also covers the whole school, so that person keeps access when you activate the next cycle. An invite for a past cycle covers only that cycle. An admin carried over this way is not listed on the new cycle's roster; to remove them, invite them as an admin of the current cycle and then **Remove** that entry.
- **Invitees must verify their email address** before any screener, judge or admin access works. Someone who signs up with a password should open the verification link in the same browser. Opened anywhere else, it clears that password (it may have been set by a stranger), and they can set a new one with **Forgot password** or sign in with a magic link.
- Invites send an invite link by email. **Settings & Logs** shows that the email was sent but never shows its link; use **Copy Invite Link** on the roster instead. Password-reset, sign-in and verification emails belong to no school and do not appear there.
- Screeners who have a conflict of interest can click **Recuse myself** on any assignment. The page first says that their score is deleted, that the deck closes to them, that organizers see the reason (in **Applications → Inspect**), and that it cannot be undone. Afterwards, re-run **Auto-Assign 2 Screeners** to fill the open slot automatically.
- **Decision emails:** the leaderboard shows what happened to the email about a team's current status.
  - **Email sent:** the email service accepted it. It is not sent again.
  - **Email failed:** it was rejected and not delivered. The team's status is saved. Click **Send Email Again**.
  - **Email not confirmed:** the reply was lost, so it may have arrived. Ask the team first, then use **Send Email Again** and confirm.
  - Nothing is shown if no email was sent for the current status, or if the status was set before this record existed (see section 7).
- **Restoring a team that withdrew by mistake:** click **Restore** on its leaderboard row and confirm.
  - It goes back to under review, or to a draft if it was never submitted. It does not become a finalist or alternate again, and no email is sent. Promote it as usual afterwards.
  - Removed: its finalist or alternate place, pitch order, attendance confirmation and any award. If it had a place in published results, choose the winners again.
  - Judge scores go back to drafts, keeping what each judge wrote last. Each judge must submit again for them to count.
  - Kept: screening scores, decks, video link and audience votes. The votes count again if it is promoted.
  - If you promote it again, the team must confirm again, which is not possible once the phase is `final`.
  - A draft restored after the deadline needs a **Deadline Override** before the team can submit it.
- **Judge scores and drafts:** a submitted score counts until the judge submits a new one. **Save Draft** afterwards keeps the changes separately, and the judge sees both numbers. A score that was never submitted is only a draft and does not count.
- **Removing or deactivating a judge** keeps every score they submitted. **Deliberation & Results** marks those as from a removed judge and still counts them in the averages. Their drafts do not count. If the same person comes back with the same account, by **Reactivate** or a new invite to the same address, they are an ordinary judge again with the scores they had. If they come back with a different account, both sets of scores count, so invite the address they used before.
- **Missing scores:** above the winners in **Deliberation & Results**, and again before you publish, the console names each judge whose score for a team is not in: no score, only a draft, or an invite not accepted. It is a warning. You can still go on. A stand-in is listed only once they have started scoring. To clear a judge who will not come, **Deactivate** their entry.
- **Averages and ties:** averages have two decimals, and ranks use the same two decimals. Teams that show the same average have the same rank, and in the final a **Tie** mark. With fewer than 13 judges, that means their averages really are equal. The console does not break ties: the organizer chooses.
- **A judge with a conflict of interest** opens the team on their scoring card and clicks **Recuse myself**. As with screeners, any score they gave that team is deleted, and it is not counted as missing. It cannot be undone in the site, not even by removing and inviting them again. If the deleted score had been submitted, **Deliberation & Results** and the publish confirmation name the judge and the team, because the averages have changed.
- **Judging closes when results are published.** Judges can still look at their scores, but the site refuses new scores, drafts and recusals. **Save Draft Awards** takes the results down again and judging can go on; judges reload the page first.
- **Decks after a recusal:** a screener or judge who recuses can no longer open that team's decks, in either role, even with a link they had saved. A copy they downloaded, or a link the team gave to its own slides elsewhere, cannot be taken back. An organizer who recuses as a judge can still open decks as an organizer.
- **One account with two judge entries** (for example, invited at two addresses and both links opened in one account) counts as one judge. The roster marks both entries, and **Deliberation & Results** names them. The entry that counts is the ordinary one rather than a stand-in one, then the one accepted first; only its name is shown. The person stays a judge until every entry of theirs is removed or deactivated. An invite nobody has accepted belongs to no account yet, so it is listed as missing even if it was meant for the same person: remove it.
- Only people on the roster as a judge can save scores. An organizer who also judges needs a judge entry of their own.
- After removing or deactivating a screener, re-run **Auto-Assign 2 Screeners** too. It hands their unfinished reviews to other screeners and keeps the reviews they completed.

---

## 4. The Night of the Final

**A week before**

1. Rehearse on the preview site with a test cycle: score as two judges, vote from a few phones, choose winners and publish.
2. Invite every judge and stand-in. Ask each to sign in once on the device they will bring, and check that the roster says **Accepted** for all of them.
3. In **Screening & Roster**, check that every team has confirmed, that its final deck opens, and that the pitch order is right.

**On the day, before doors open**

4. Take a backup (section 1, step 12). Do not deploy, migrate or change settings until the results are out.
5. In **Overview & Cycle**, set the phase to `final`. From then on finalists can no longer change their deck, confirm or withdraw.
6. On the venue's network, have every judge sign in and open the first deck. Keep the decks on a laptop as well, in case the network fails.
7. Show the vote QR code from **Deliberation & Results** on the big screen and scan it with a phone that uses mobile data.

**During the pitches**

8. In **Overview & Cycle**, click **Open Live Voting** after the last pitch, or when you announce it. The page counts one vote per device, so treat the result as a guide.
9. Have paper score sheets ready. If a judge cannot sign in: resend the magic link, then try another device, then paper. If the network fails, collect everything on paper and enter it later.

**Before the awards**

10. Click **Close Voting**.
11. In **Deliberation & Results**, wait until the yellow notice about missing scores is gone, or decide to go on without the scores it names. Drafts do not count.
12. Let **one** person choose the winners and publish. Read all four names in the confirmation aloud to a second person first.
13. Open the homepage on a phone and check the winners there before announcing them.

If something is wrong after publishing, choose the right winners and publish again. The homepage shows the new ones at once.

---

## 5. Optional Print Pieces, Flyers & Slide Deck (4CD Only)

4CD's static print/display assets are preserved under `public/` and gated strictly to the `4cd` tenant on the homepage FAQ:

- **Slide deck:** `/slides` (`public/slides/index.html`) — 11-slide 16:9 deck (arrow keys to advance, `F` fullscreen).
- **Printable flyers:** `public/flyers/flyer-full.html`, `public/flyers/flyer-quarter.html`, and `public/flyers/screen-slide.html` (linked from the 4CD homepage FAQ; re-export static `.jpg`/`.png` renders if you change dates).
- **Event-day print PDFs (program, certificates, judge name tents):** `public/print/` — update team/judge lists in the HTML templates and run `public/print/render.sh` if you need printed handouts for the Diablo Room.

---

## 6. Onboarding Additional Schools (Multi-Tenant)

Super-admins can open **`/platform`** to create new school tenants with:
- A unique handle (e.g., `/laney-college`)
- Optional custom domain (e.g., `pitch.laney.edu` — shorthand routes `/apply`, `/dashboard`, `/vote`, `/screen`, `/judge`, `/admin` resolve the host automatically via `/api/tenant-redirect` or optional `TENANT_HOST_MAP`)
  - Only a super-admin can set, change or clear a school's custom domain, when creating the school or later in that school's **Settings & Logs**. School admins see it there but cannot edit it.
  - Sign-up and sign-in work on that domain as soon as it is saved here and points at the site over https. Emailed links (verify, sign in, reset password) always open on the main site. Someone who signed up with a password on the school's domain therefore sets a new password after verifying, and signs in separately on each domain.
- Custom primary/secondary brand colors and campus/college list (propagated into `/login`, `/signup`, `/verify-phone`, `/forgot-password`, `/reset-password`, `/account`, and SMS OTP copy)
- Independent cycles, applicants, screeners, judges, voting ballots, and tenant-scoped message logs

---

## 7. Production Database Migrations

Migrations are in `drizzle/` and run in the order of their numbers. `db:migrate` runs only the ones a database has not had yet. For every release that adds one:

1. Take a backup (section 1, step 12).
2. Run `DATABASE_URL="<production database URL>" pnpm db:migrate`.
3. **Then** deploy. New code on the old database fails for everyone. The older code keeps working on the new database, so it is also safe to roll the site back in Vercel without undoing a migration.

Do the same for the preview database, with its own URL. (Developers: after changing `src/db/schema.ts`, `pnpm db:generate` writes the migration file.)

**`0002_decision_email`** adds one empty column that records each decision email. Run it **before** deploying the code that uses it; the older code keeps working with it. Existing entries are not changed: they show no email status, even if an email was sent or failed, and that email cannot be sent again from the console. For those, check **Settings & Logs**.

**`0003_deck_uploads`** adds one empty table that holds permission to upload a deck until the upload is finished. Run it **before** deploying the code that uses it: without it, no deck can be uploaded. The older code ignores it. Existing entries and decks are not changed.

**`0004_invite_senders`** adds one empty column that records who sent each invite. Run it **before** deploying the code that uses it; the older code ignores it. No existing row is changed. Admins who have accepted keep their access, and existing judge and screener invites still work. An admin invite that was still pending has no recorded sender, so it **stops working**, both by its link and by signing up at that address. The roster marks it; invite the address again.

**`0005_judge_drafts`** adds one empty column for changes a judge saves after submitting. Run it **before** deploying the code that uses it; the older code ignores it. No existing score is changed. The older code turned a submitted score into a draft whenever the judge saved a draft, and overwrote the submitted numbers, so those cannot be brought back. They stay drafts: ask each judge listed here to submit again.

```sql
SELECT t.slug, a.business_name, u.email FROM judge_scores s
JOIN applications a ON a.id = s.application_id JOIN tenants t ON t.id = s.tenant_id
JOIN "user" u ON u.id = s.judge_user_id
WHERE s.is_draft AND s.submitted_at IS NOT NULL;
```

**`0006_removed_judges`** adds one column that keeps a removed judge's name with their scores, and fills it in for existing scores. Run it **before** deploying the code that uses it; the older code ignores it. No score is changed. Submitted scores of judges who were removed earlier count again, so look at the averages once more if a final is being judged. The one exception is a judge who is also an organizer and was already deleted from the roster as a judge: those scores stay out until you add them back as a judge.

**`0007_judge_recusals`** adds one empty table for judges who step back from a team. Run it **before** deploying the code that uses it: without it, the judge page, the deliberation page and deck links fail. The older code ignores it.

**`0008_recusal_removed_score`** adds one empty column that records whether a judge's recusal deleted a submitted score. Run it **before** deploying the code that uses it: without it, the judge page and the deliberation page fail. The older code ignores it. For a recusal made before this, or by the older code, nobody knows whether it deleted a score; the console lists it and says so.

**Check who has admin access** after migration `0004`, before launch, and whenever an organizer leaves:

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
-- Invites nobody has accepted, and who sent them. An admin invite without a sender does not work.
SELECT t.slug, r.role, r.invited_email, s.email AS sent_by FROM cycle_roles r
JOIN tenants t ON t.id = r.tenant_id LEFT JOIN "user" s ON s.id = r.invited_by
WHERE r.user_id IS NULL ORDER BY 1, 2, 3;
```

Super-admin is taken away in the database, not on the roster, so that does not cancel the invites the person sent. Remove those by hand from the last list.

*(Verify `pnpm test && pnpm typecheck && pnpm lint && pnpm build` pass before deploying.)*

---

## 8. Private Storage for Pitch Decks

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

## 9. Upgrading better-auth

`better-auth` is pinned to an exact version because the protection against sign-in races depends on how it works inside. Before any upgrade, change the version on a branch and run:

```bash
pnpm exec vitest run --project db src/test/sign-in-race.test.ts
```

If a test fails, do not upgrade. If it passes, run the full test suite as well.
