# Runbook — Launching and Running the 4CD Pitch Competition

Most annual updates happen directly inside the **Organizer Console (`/4cd/admin`)** rather than by editing HTML files. The homepage (`/` and `/4cd`), timelines, prizes, agenda, keynote, Current Finalists showcase, People's Choice voting, and winners archive all update straight from Postgres. The scoring rubrics cannot be changed in the console: each cycle has the ones it was created with.

---

## 1. First Launch, in This Order

> **Do not merge this app into `main`, and do not turn GitHub Pages off, before step 15.** Today `www.4cdpitch.com` is served by GitHub Pages from the root of `main`. The app's branch deletes `index.html`, so merging it early takes the live homepage down.

Do every step once, from top to bottom. Do not open applications (step 17) until every check before it has passed. Start step 3 early: approval for email can take days.

`<...>` marks something you fill in. Keep the real values in Vercel or a password manager, never in this repo, a ticket or a chat.

**What visitors see, and the way back**

| After step | Visitors see | Way back |
|---|---|---|
| 1–12 | the old page on GitHub Pages | Nothing to undo. Stop and fix. |
| 13, domain moved | the new site, as each network notices the change | Put the DNS records you wrote down back. GitHub Pages is still on and `main` is untouched, so the old page returns. |
| 15, merged | the new site | A bad deployment: **Instant Rollback** in Vercel. The old page: revert the merge on `main`, wait until GitHub Pages has published it, then put the old DNS records back. |
| 16, Pages off | the new site | The same, and first turn Pages on again: **Settings → Pages → Deploy from a branch**, `main`, `/ (root)`, custom domain `www.4cdpitch.com`. |

Two things to know before you go back to GitHub Pages:

- **The certificate can take up to an hour,** above all after step 16. Until GitHub has made a new one, browsers show a warning. People who have already visited the new site cannot click past it, because Vercel tells browsers to use only https for the domain, for two years. In GitHub → Settings → Pages, wait until the certificate is ready. If nothing happens after several minutes, click **Remove** next to the custom domain, enter it again and save. So for a fault in the app, use **Instant Rollback** and leave the domain where it is.
- **Reverting the merge has a second half.** On GitHub, open the merged pull request and click **Revert**, then merge the pull request this makes. Git still counts the app's commits as merged, so merging the app's branch again later does not bring the app back. First revert the revert in the same way, then merge anything new.

**Tools on your computer**

Check each one before you start. Everything here runs in a terminal.

| Tool | Version | How to check |
|---|---|---|
| git | any recent one | `git --version` |
| Node.js | 22 (this app is tested with 22.22) | `node --version` |
| pnpm | 10.16 or a later 10 (tested with 10.25) | `pnpm --version` |
| `pg_dump` and `psql` | the same major version as the Neon databases, or newer | `pg_dump --version`, `psql --version` |

A computer that has had Postgres for a while often finds an old `pg_dump` first, such as 14, and that one refuses to copy a newer database. "Connect to a database" in section 7 has the way out.

**Services**

1. **Project.** Import this repo as a project in Vercel. Its first deployment comes from `main` and shows the old page on a `vercel.app` address; no visitor is sent there. Then, before anything else:
   - **Settings → Environments → Production → Branch Tracking:** enter the name of the app's branch and save. From now on a push to that branch makes a production deployment.
   - **Framework Preset** must be **Next.js** and the Node.js version 22. Vercel chose them by looking at `main`, which holds no app.
2. **Databases.** Create **two** Neon Postgres databases: one for Production, one for Preview. A preview must never use the production database. Choose the same Postgres version for both. Each has two connection URLs, and you need both:
   - The **pooled** one (its host contains `-pooler`) is for the site: `DATABASE_URL` in Vercel.
   - The **direct** one (switch **Connection pooling** off in the **Connect** window) is for every command you run on your own computer. Below it is called the direct URL. Never type it into a command: "Connect to a database" in section 7 reads it without showing or storing it.

   Try a backup now, while there is nothing to lose: do "Connect to a database" and "Make a backup" in section 7.
3. **Email.** In Resend, add the domain you will send from, add the DNS records it shows, and wait until it says the domain is verified. Then create an API key. Leave the records for `www` and the bare domain alone.
4. **Texts.** Nothing to do. The site sends no texts, and a phone number is optional. Codes by text were turned off in December 2026 because Twilio had too many requirements; `src/lib/phone-codes.ts` says more. Do not add any `TWILIO_` settings.
5. **Private file store.** Follow "Set up" in section 8. The store must be **Private**.

**Settings**

6. In Vercel → Settings → Environment Variables, set these for **Production** only. Preview gets its own values: see "The preview site" at the end of this section.

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the **pooled** Neon URL of that environment's own database |
   | `BETTER_AUTH_SECRET` | output of `openssl rand -hex 32`; different for each environment |
   | `BETTER_AUTH_URL` | the site's address: for now the project's own `https://<project>.vercel.app`, from step 13 on `https://www.4cdpitch.com` |
   | `NEXT_PUBLIC_APP_URL` | the same address |
   | `OTP_SECRET` | another `openssl rand -hex 32` |
   | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | from step 3; the sender must be on the verified domain |
   | `DEFAULT_TENANT_SLUG` | `4cd` |
   | `BLOB_STORE_ID` | added by Vercel in step 5; check that it is there |

   - Without the first four, the app refuses to run, and the runtime log names what is missing. A secret that is short or copied from this repo's code is refused too.
   - The email and storage settings are **not** checked at start. Without the email ones no email goes out. The site says so, for example at sign-up and next to an invite, but nobody can verify an address or reset a password. So do step 12.
   - `NEXT_PUBLIC_APP_URL` is written into the site when it is built. After changing any setting, redeploy.
   - Changing `BETTER_AUTH_SECRET` later signs everyone out. Changing `OTP_SECRET` lets a phone that has voted vote again, so never change it during the final.

**Database, then deployment**

7. **Migrate before you deploy.** On your own computer, in a copy of this repo, do "Connect to a database" in section 7 for the production database. Then, in the same window:

   ```bash
   pnpm install --frozen-lockfile
   DATABASE_URL="${DB:?}" pnpm db:migrate
   DATABASE_URL="${DB:?}" pnpm db:seed
   ```

   Step 5 of "Release a version" in section 7 says what success and failure of `db:migrate` look like.

   The seed must end with "Competition data is ready". It adds the 4CD school, the past winners and the 2027 cycle, which is **closed**. It gives nobody admin access. Running it again changes nothing that is already there. `db:seed:demo` is only for a developer's own computer and refuses any other database.

8. **Deploy.** The app's branch was on GitHub before this project existed, so it may have no deployment yet, and nothing new to push. In **Deployments**, click **Create Deployment** and enter the name of the app's branch; if Vercel asks which branch's settings to use, choose the same one. If that starts nothing, push an empty commit to the branch: `git commit --allow-empty -m "Start the first deployment"`, then `git push`. Wait until **Deployments** shows the branch's latest commit as **Production** and **Ready**. Open `https://<project>.vercel.app` and its `/login`. You must see the new site, not the old page. If you see an error, look for `[settings]` in the runtime log.

**First organizer**

9. Sign up on that address with the organizer's email and open the link in the verification email. Then, in a copy of this repo and connected to the production database (section 7):

   ```bash
   DATABASE_URL="${DB:?}" pnpm db:admin <organizer email>
   ```

   It must say that the address "is now a super-admin and a 4CD admin". Anything else is an error that says what to do, and no access was given.
10. Reload the site and open `/platform` and `/4cd/admin`. Then run the queries under "Who has admin access" in section 7. Only people you expect may appear.

**Checks before the domain moves**

11. **Backup and rollback.** Practise both ways to get data back once: the restore in Neon, and your own copy. "Make a backup" and "Get data back" in section 7 have the steps. Then read "Going back to an older version" there. **Do not roll back during judging:** that part says why.
12. **Email and files,** all on `https://<project>.vercel.app`.
    - Email: with an address at each college (their filters differ) and one Gmail address, sign up, open the verification link, use **Forgot password**, and send yourself a judge invite from the roster. Each must arrive within a few minutes, outside the spam folder. In Resend, check that each shows as delivered. "Email sent" in our console means only that Resend accepted it.
    - Files: do all of "Check that decks are private" in section 8. It needs an open application period; see step 18.

**Domain, then merge**

Do steps 13 and 14 on a quiet day. For a short time some visitors get the old page and some the new one, and a browser may warn about the certificate until Vercel has made it.

13. **Move the domain.** GitHub Pages stays **on** and `main` stays as it is.
    1. At the DNS provider, write down the current records of `www` and of the bare domain, with their values. They are the way back. Lower their TTL to 60 seconds, or the lowest value allowed, and wait until the old TTL has passed.
    2. In Vercel → Settings → Domains, add `www.4cdpitch.com` and `4cdpitch.com`, with the bare domain redirecting to `www`. Vercel shows the records it wants. Nothing changes for visitors yet.
    3. Change `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` for Production to `https://www.4cdpitch.com` and redeploy.
    4. At the DNS provider, change only those records: the `CNAME` of `www` and the `A` records of the bare domain, and remove any `AAAA` records the bare domain has. Do not touch the mail records. Do not change the nameservers.

    The file `CNAME` in this repo has nothing to do with this. It only tells GitHub Pages which domain it serves; it does not change DNS, and Vercel ignores it. Leave it, and leave the custom domain in GitHub's Pages settings, until step 16.
14. **Check the domain.** All of these must be true, on your computer and on a phone with mobile data:
    - Vercel shows both names as configured.
    - `curl -sI https://www.4cdpitch.com | grep -i '^server'` says `Vercel`, not `GitHub.com`.
    - `https://4cdpitch.com` goes to `https://www.4cdpitch.com`, without a certificate warning.
    - You can sign in there, and a new **Forgot password** email has a link that opens `https://www.4cdpitch.com`.

    Then wait a full day and check again, because some networks keep the old answer that long. If something is wrong, take the way back in the table above and set the two addresses in Vercel to `https://<project>.vercel.app` again.
15. **Merge** the app's branch into `main` with the button on the GitHub pull request, choosing **Create a merge commit**. Do not merge or push `main` from the command line: that can leave `main` on a commit Vercel has already deployed, and then it makes no new deployment. Write down the last commit of `main` before the merge, and the merge commit after it. GitHub Pages now has no homepage any more, which nobody sees because the domain has moved. In Vercel the merge changes nothing for visitors: production still follows the app's branch, and the merge only makes a preview deployment of `main`. So, right after the merge:
    1. In **Settings → Environments → Production → Branch Tracking**, change the branch to `main` and save. This alone deploys nothing.
    2. In **Deployments**, find the deployment of `main` whose commit is the merge commit you wrote down. The newest one in the list can still be the old page. If there is none, use **Create Deployment** with `main`. Only then open its menu and choose **Promote to Production**. It is built again with the production settings.
    3. Check the homepage, `/login` and `/4cd/admin`. If something is wrong, or you promoted the wrong deployment, use **Instant Rollback**.

    From now on **every merge or push to `main` goes live**. Keep the app's branch until this has worked. After an Instant Rollback that is not so at first: see "Going back to an older version" in section 7.
16. **Turn GitHub Pages off**, only after step 14 has passed twice and step 15 is done. In GitHub → Settings → Pages, choose **Deploy from a branch**, set the branch to `None` and save. No DNS record may still point at GitHub then: someone else could publish a page on the domain. After that, the files `CNAME` and `.nojekyll` can be deleted.

**Open**

17. In `/4cd/admin` → **Overview & Cycle**, check every date, the venue, prizes and limits of the 2027 cycle. When everything above has passed, set the phase to `open`. Applications start at the **opening date**, even if the phase is already `open`, and stop at the deadline.
18. As soon as applications have started, and before you announce it, submit one complete test entry as an applicant with a real deck. Look at it in the console, then withdraw it. The site takes no entries before the opening date, so to try this earlier, for example for step 12, set the phase to `open` and an earlier opening date, and put both back afterwards.

### The preview site, for rehearsals

Do this any time after step 8, and at least two weeks before the final. It is a second copy of the site with its own database, file store and address.

**Two rules.** The preview must never use the production database: no production URL in its settings, and no copy of production data in its database, because a copy holds real people's addresses. In the Neon and Vercel settings, leave off any option that makes a database copy for each preview. And it sends real emails, so use only addresses of people who have agreed to take part, for every account, team, judge and screener you make there.

a. **Branch.** Make a branch called `rehearsal` from the same commit that production runs, add an empty commit, and push it. Vercel does not build a commit again that it has already deployed, so without the empty commit there may be no preview.

   ```bash
   git switch -c rehearsal <commit that production runs>
   git commit --allow-empty -m "Start the rehearsal site"
   git push -u origin rehearsal
   ```

   Vercel makes a preview deployment for it. It shows an error page until the settings exist. If no deployment appears, use **Deployments → Create Deployment** with the branch name.

b. **Fixed address.** In Vercel, open that deployment and copy its **branch** address. It looks like `https://<project>-git-rehearsal-<team>.vercel.app` and always shows the newest deployment of the branch. Copy it rather than typing it, because Vercel shortens long names. Do not use the address with random letters: that one belongs to a single deployment, so emailed links would open an old one.

c. **Settings.** In Environment Variables, choose **Preview** and the branch `rehearsal` for each of these:

   | Name | Value for the preview |
   |---|---|
   | `DATABASE_URL` | the pooled URL of the **preview** database |
   | `BETTER_AUTH_SECRET`, `OTP_SECRET` | two new outputs of `openssl rand -hex 32`, not the production ones |
   | `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL` | the fixed address of step b, the same in both |
   | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | a second key from Resend, and the same sender. Without them nobody gets a verification email or invite, and the site says that the email was not sent |
   | `DEFAULT_TENANT_SLUG` | `4cd` |
   | `BLOB_STORE_ID` | added by Vercel when a private store is connected for Preview (section 8). Use a separate store |

d. **Database.** On your own computer. Close every window that is connected to production, open a new one, and do "Connect to a database" in section 7 with the **preview** database's direct URL. Then:

   ```bash
   DATABASE_URL="${DB:?}" pnpm db:migrate
   DATABASE_URL="${DB:?}" pnpm db:seed
   ```

   Then redeploy the branch, because settings only reach new deployments.

e. **Let phones in.** Vercel normally asks visitors of a preview to sign in to Vercel, which stops judges, voters and emailed links. In Settings → **Deployment Protection** → **Deployment Protection Exceptions**, add the fixed address. The preview is then open to anyone who knows it. Remove the exception after the rehearsal.

f. **Organizer.** Sign up on the fixed address, open the emailed link (it must open the same address), and run, in a window connected to the preview database:

   ```bash
   DATABASE_URL="${DB:?}" pnpm db:admin <organizer email>
   ```

   The production admin command does nothing here: each database has its own accounts.

g. **Check before you invite anyone:** `/4cd/admin` shows none of the real applicants. If it does, stop, delete the preview's `DATABASE_URL` in Vercel and look at step c.

h. **Test data.** In **Overview & Cycle**, set an opening date in the past and a deadline in the future, and set the phase to `open`. Enter at least four teams with made-up names, then invite two judges.

When production gets a new version, merge it into `rehearsal` too. Migrate the preview database first, connected to it as in step d.

---

**Where this comes from:** Vercel on [the production branch](https://vercel.com/docs/git#production-branch), [the first deployment](https://vercel.com/docs/deployments/environments#first-deployment), [creating a deployment from a branch](https://vercel.com/docs/git#creating-a-deployment-from-a-git-reference), [commits it has already deployed](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step), [promoting a deployment](https://vercel.com/docs/deployments/promoting-a-deployment), [Instant Rollback](https://vercel.com/docs/instant-rollback), [adding a domain](https://vercel.com/docs/domains/working-with-domains/add-a-domain), [redirecting a domain](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting) and [DNS changes and TTL](https://vercel.com/docs/domains/troubleshooting#dns-record-propagation-times), [branch addresses](https://vercel.com/docs/deployments/generated-urls#generated-from-git), [settings for one preview branch](https://vercel.com/docs/environment-variables#preview-environment-variables) [the https-only header](https://vercel.com/docs/headers/response-headers#strict-transport-security) and [opening a preview to everyone](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/deployment-protection-exceptions); GitHub on [the ways to merge a pull request](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/incorporating-changes-from-a-pull-request/about-pull-request-merges), [the custom domain and the `CNAME` file](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/troubleshooting-custom-domains-and-github-pages#cname-errors), [certificates](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https#troubleshooting-certificate-provisioning-certificate-not-yet-created-error) and [how long they take](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/troubleshooting-custom-domains-and-github-pages#https-errors), [reverting a pull request](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/incorporating-changes-from-a-pull-request/reverting-a-pull-request), [turning a Pages site off](https://docs.github.com/en/pages/getting-started-with-github-pages/deleting-a-github-pages-site) and [keeping the domain safe](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/about-custom-domains-and-github-pages#securing-the-custom-domain-for-your-github-pages-site). Git on [reverting a merge](https://git-scm.com/docs/git-revert#Documentation/git-revert.txt--mparent-number). Neon on [`pg_dump`](https://neon.com/docs/manage/backup-pg-dump) and [pooled and direct connections](https://neon.com/docs/connect/connection-pooling); Postgres on [which versions `pg_dump` accepts](https://www.postgresql.org/docs/current/app-pgdump.html). Read them again if a screen looks different.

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
   - `open` → applicants can sign up, upload a validated PDF deck (≤ 15 slides), and submit; `opensAt` and `deadlineAt` are enforced automatically
   - `screening` → application form locks automatically (organizers can grant per-applicant extensions via **Applications → Inspect → Per-Applicant Deadline Override**); invite screeners & run **Auto-Assign 2 Screeners**
   - `mentoring` → promote Top 10 + ordered Alternates in **Screening & Roster** (sends decision emails for finalist, alternate, promoted alternate, and not selected), arrange **Finalist Pitch Order**, and use **Promote Alternate** if a finalist withdraws (a team that has withdrawn can only be brought back with **Restore**, and an application that was never submitted cannot be given any of these statuses; see section 2); anonymized screener coaching feedback becomes visible on applicant dashboards and the **Current Finalists** showcase appears on the homepage
   - `final` → Finalist Action Center locks read-only; judges score live at `/4cd/judge` (strictly isolated from Round 1 scores); toggle **Open Live Voting** to activate `/4cd/vote` and project the stage QR code (the ballot lists finalists only in `mentoring`, in `final`, or after results are published; voting stays closed in any other phase even if the toggle is on)
   - `completed` → assign 1st / 2nd / 3rd / People's Choice winners in **Deliberation & Results** and click **Publish Results to Homepage**. You pick the People's Choice winner yourself; the vote count is a guide and never fills it in. The confirmation lists all four winners and the current vote counts, and says when your choice replaces a saved one or a team you chose is no longer a finalist. Read it before you confirm. A team can win one place, plus People's Choice. If the active cycle changed while your screen was open, nothing is saved: reload the page and choose again. If a draft was saved before this rule, check that its People's Choice winner is the one you want. Founder names and prize badges populate automatically from `application_members` and `cycles.prizes`.

---

## 3. Managing Applications, Screeners, Judges & Stand-Ins

- **Inspect Applications & Extensions:** In **`/4cd/admin` → Applications**, click any row (or **Inspect**) to review full written answers, team members, initial/final PDF decks, YouTube links, screener scores & coaching feedback, confirmation/withdrawal status, and to grant or clear a **Deadline Override** (`deadlineOverrideUntil`).
- **Decks near the deadline:** an application deck is on time if the file and the browser's last request for it arrived before the deadline, even if the check of the file ends after it. Each account has one deck checked at a time, across all its entries. The next one waits for up to a minute and keeps its own time of arrival; the page then says that it is waiting. Of several decks sent to one entry, the newest is attached. If the applicant sees a message to try again, the new try must also arrive before the deadline, or needs a **Deadline Override**. An entry that is still a draft at the deadline cannot be submitted afterwards, even if its deck was on time: that needs a **Deadline Override** too.
- **Panel Roster:** Invite screeners, judges, stand-ins, and co-admins in **`/4cd/admin` → Screening & Roster**. Use **Copy Invite Link** for pending invites, **Deactivate / Reactivate** to pause panelist access (deactivating an admin asks first), or **Remove** (confirmed) to delete a roster entry.
- **Removing or deactivating** someone ends that role straight away, including school-wide admin access, and their old invite link stops working. Anything they were still sending at that moment is refused. To bring the same person back, use **Reactivate**. If the wrong person accepted an invite, **Deactivate** or **Remove** their entry and invite the address again: the entry then belongs only to the invited address. A new judge or screener link works for whoever you send it to. After a new invite, someone who had accepted with a different address must open the new link. Do not use **Reactivate** for this, because it brings back the account that accepted. Reviews they already submitted are kept. Anyone can be removed, including yourself and the last admin; a platform super-admin can then restore access.
- An **admin invite works only for the address you invited**, once that person has verified it. If they sign up with a different address, the link refuses them and nothing changes: invite the address they use, then **Remove** the first invite. Judge and screener links still work for whoever opens them, so send them with care. Once an account has accepted an invite, the entry belongs to that account alone, and the invited address gets no access from it. If someone cannot get in because another account opened their link, **Remove** that entry and invite their address again.
- The roster shows who sent each invite. **Copy Invite Link** appears only for the admin who sent the invite. To send someone else's invite again, invite the address yourself: the earlier link stops working and the invite becomes yours.
- **Removing or deactivating an admin also cancels every invite they sent** that nobody has accepted yet: judges, screeners, stand-ins and admins, in every cycle of the school. Links those people already received stop working. Both **Remove** and **Deactivate** first show a confirmation that names each of these invites with its role, and its year if it is another one. The message afterwards lists them once more, until you reload the page. **Reactivate** gives the admin their access back but not the invites, so note the ones you still want and send them again. Do not remove or deactivate an organizer shortly before the final without checking this list. Invites sent by other admins, and people who have accepted, are not affected. Admins they invited who have already accepted keep their access, and so does anyone who already had a verified account when they were invited, because they become an admin at once. The message also names the admins they invited who still have access. Check each one, and remove those who should not have it.
- An **admin invite for the active cycle** also covers the whole school, so that person keeps access when you activate the next cycle. An invite for a past cycle covers only that cycle. An admin carried over this way is not listed on the new cycle's roster; to remove them, invite them as an admin of the current cycle and then **Remove** that entry.
- **Invitees must verify their email address** before any screener, judge or admin access works. Someone who signs up with a password should open the verification link in the same browser. Opened anywhere else, it clears that password (it may have been set by a stranger), and they can set a new one with **Forgot password** or sign in with a magic link.
- Invites send an invite link by email. The roster shows what happened to it until the invite is accepted: **Email sent**, **Email failed** or **Email not confirmed**, with the same meaning as for the decision emails below. The invite is saved in every case. **Send Email Again** sends the same link and is not offered for an email that went out. Filling in the invite form again for the same address makes no second entry, but it replaces the link, so the earlier one stops working. **Settings & Logs** shows whether the email was sent but never shows its link; use **Copy Invite Link** on the roster instead. Password-reset, sign-in and verification emails belong to no school and do not appear there.
- Screeners who have a conflict of interest can click **Recuse myself** on any assignment. The page first says that their score is deleted, that the deck closes to them, that organizers see the reason (in **Applications → Inspect**), that it also holds for the live final, and that they cannot undo it. Afterwards, re-run **Auto-Assign 2 Screeners** to fill the open slot automatically.
- **A screener's recusal carries over to the final.** Whoever recused from a team as a screener cannot open its deck or score it as a judge in the same cycle. It goes by the account, so it does not matter whether they became a judge before or after, by which entry or invited address, or whether they were removed and invited again. The judge sees the team marked as recused, with their reason. **Deliberation & Results** shows **Recused in screening** and does not list the score as missing. If they had already scored the team as a judge, that score or draft is deleted, and a submitted one is named like any other score a recusal removed. While results are published, a screener who has given the team a final score cannot recuse from it. An invite nobody has accepted belongs to no account yet, so it is listed as missing for every team. A person with two accounts must recuse in each.
- **Decision emails:** the leaderboard shows what happened to the email about a team's current status.
  - **Email sent:** the email service accepted it. It is not sent again.
  - **Email failed:** it was rejected and not delivered. The team's status is saved. Click **Send Email Again**.
  - **Email not confirmed:** the reply was lost, so it may have arrived. Ask the team first, then use **Send Email Again** and confirm.
  - Nothing is shown if no email was sent for the current status, or if the status was set before this record existed (see section 7).
- **Other emails that did not go out:** a new account works without its verification email, and the person can ask for another on the account page. A submitted application stays submitted without its receipt; the dashboard then shows the reference ID. The receipt is not sent again.
- **Forgot password** gives the same answer for every address, so it never shows who has an account. It therefore can't say that an email failed. If someone gets nothing, look for `[email]` in the Vercel runtime log at that time. They can try again three times a minute.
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
- **Scores that are not counted:** the same two places name every submitted score whose account is not a judge on the roster, with the team and the account's address. The averages leave it out. To count it, invite that address as a judge; if another account had opened their invite, **Remove** that entry first. The score then counts without being entered again.
- **Averages and ties:** averages have two decimals, and ranks use the same two decimals. Teams that show the same average have the same rank, and in the final a **Tie** mark. With fewer than 13 judges, that means their averages really are equal. The console does not break ties: the organizer chooses.
- **A judge with a conflict of interest** opens the team on their scoring card and clicks **Recuse myself**. As with screeners, any score they gave that team is deleted, and it is not counted as missing. It cannot be undone in the site, not even by removing and inviting them again; section 4 has the way to undo a real mistake in the database, also for a screener. If the deleted score had been submitted, **Deliberation & Results** and the publish confirmation name the judge and the team, because the averages have changed.
- **Judging closes when results are published.** Judges can still look at their scores, but the site refuses new scores, drafts and recusals. **Save Draft Awards** takes the results down again and judging can go on; judges reload the page first.
- **Screeners open only the decks of entries assigned to them,** even if someone sends them a link to another one. If a screener needs to look at another entry, assign it to them. Someone who is also a judge can open the finalists' decks as a judge.
- **Decks after a recusal:** a screener or judge who recuses can no longer open that team's decks, in either role, even with a link they had saved. A copy they downloaded, or a link the team gave to its own slides elsewhere, cannot be taken back. An organizer who recuses as a judge can still open decks as an organizer.
- **One account with two judge entries** (for example, invited at two addresses and both links opened in one account) counts as one judge. The roster marks both entries, and **Deliberation & Results** names them. The entry that counts is the ordinary one rather than a stand-in one, then the one accepted first; only its name is shown. The person stays a judge until every entry of theirs is removed or deactivated. An invite nobody has accepted belongs to no account yet, so it is listed as missing even if it was meant for the same person: remove it. If the two entries are really two people, one of them opened the other's link: **Remove** the entry of the person who is missing and invite their address again.
- Only people on the roster as a judge can save scores. An organizer who also judges needs a judge entry of their own.
- After removing or deactivating a screener, re-run **Auto-Assign 2 Screeners** too. It hands their unfinished reviews to other screeners and keeps the reviews they completed.

---

## 4. The Night of the Final

**A week before**

1. Rehearse on the preview site (end of section 1): score as two judges, vote from a few phones, choose winners and publish.
2. Invite every judge and stand-in. Ask each to sign in once on the device they will bring, and check that the roster says **Accepted** for all of them and that each sees the judge page in their own account.
3. In **Screening & Roster**, check that every team has confirmed, that its final deck opens, and that the pitch order is right.

**On the day, before doors open**

4. Take a backup ("Make a backup" in section 7). Until the results are out, do not deploy, merge into `main`, migrate, change settings, or roll back (section 7 says why).
5. In **Overview & Cycle**, set the phase to `final`. From then on finalists can no longer change their deck, confirm or withdraw.
6. On the venue's network, have every judge sign in and open the first deck. Keep the decks on a laptop as well, in case the network fails.
7. Show the vote QR code from **Deliberation & Results** on the big screen and scan it with a phone that uses mobile data.

**During the pitches**

8. In **Overview & Cycle**, click **Open Live Voting** after the last pitch, or when you announce it. The page counts one vote per device, so treat the result as a guide.
9. Have paper score sheets ready, one per judge and team. If a judge cannot sign in: resend the magic link, then try another device, then paper. If the network fails, collect everything on paper and enter it later.

**Before the awards**

10. Click **Close Voting**.
11. In **Deliberation & Results**, wait until the yellow notice about missing scores is gone, or decide to go on without the scores it names. Drafts do not count. Press **Refresh Live Scores** to update it: the page does not update by itself.
12. Tell the judges to **stop**: no more scores, changes or recusals. Wait until each has said they are done.
13. Press **Refresh Live Scores** once more, and only then choose the winners. Look at the ranks, any **Tie**, and any notice that a recusal removed a submitted score or that a score is not counted.
14. Let **one** person choose the winners and publish. The confirmation loads the newest warnings and vote counts, but not the averages. Read all four names in it aloud to a second person first. If it shows a warning you have not seen, or a judge has changed anything, cancel and go back to 13.
15. Open the homepage on a phone and check the winners there before announcing them. From now on the site refuses new scores, drafts and recusals from judges.

**If something is wrong after publishing**

- **A wrong winner:** choose the right winners and press **Publish Results to Homepage** again. The homepage shows the new ones at once, and judging stays closed.
- **A judge must still change a score:** press **Save Draft Awards**. This **takes the results down**: the homepage shows neither winners nor finalists until you publish again. Judges reload their page and can go on. Afterwards start again at 12.
- So do not press **Save Draft Awards** after publishing unless you want that.

**If a judge or screener recused from a team by mistake**

The site cannot undo it. Whoever runs the database can. Do "Connect to a database" in section 7 for production, and open `psql -P pager=off "${DB:?}"`. First list the recusals of the active cycle:

```sql
SELECT 'judge' AS recused_as, r.id, a.business_name, u.name, u.email, r.reason
FROM judge_recusals r
JOIN applications a ON a.id = r.application_id JOIN "user" u ON u.id = r.judge_user_id
JOIN cycles c ON c.id = r.cycle_id JOIN tenants t ON t.id = r.tenant_id
WHERE t.slug = '4cd' AND c.is_active AND r.id NOT LIKE 'jr\_screening\_%'
UNION ALL
SELECT 'screener', s.id, a.business_name, u.name, u.email, s.recusal_reason
FROM screening_assignments s
JOIN applications a ON a.id = s.application_id JOIN "user" u ON u.id = s.screener_user_id
JOIN cycles c ON c.id = s.cycle_id JOIN tenants t ON t.id = s.tenant_id
WHERE t.slug = '4cd' AND c.is_active AND s.status = 'recused'
ORDER BY 3, 5, 1;
```

Someone who recused in both roles has two rows for the team. Each keeps them from judging it, so undo both if both were mistakes. Check the team and the person with a second person, then copy the `id` of the row.

Each block below makes the change but **saves nothing until you type `COMMIT;`**. Paste it, read its last line, and run the list above again: the row must be gone, and all others still there. If so, type `COMMIT;`. It answers `COMMIT`, and the change is saved. If anything is different, or you see `ERROR`, type `ROLLBACK;`. It answers `ROLLBACK`, and nothing was changed. Don't leave it open, because the site can wait for it. Closing the window before `COMMIT;` undoes it.

**Recused as a judge:** delete that row. The last line must be `DELETE 1`.

```sql
BEGIN;
DELETE FROM judge_recusals WHERE id = '<id from the list>';
```

**Recused as a screener:** put the assignment back. This ends the recusal for the final too, and removes the note about a final score it had deleted. The last line must be `UPDATE 1`.

```sql
BEGIN;
WITH chosen AS (SELECT '<id from the list>'::text AS id),
note AS (DELETE FROM judge_recusals r USING chosen WHERE r.id = 'jr_screening_' || chosen.id)
UPDATE screening_assignments s SET status = 'assigned', recusal_reason = NULL
FROM chosen WHERE s.id = chosen.id AND s.status = 'recused';
```

They reload the page and can open the deck and score the team again. **The scores they had given do not come back**, neither for screening nor for the final, not even a draft: they must enter them again and submit. Until they do, a judge is listed under missing scores, and a screener's review of the team is open again, even if someone else has taken the slot. Do this only for a real mistake, not to bring back someone with a conflict of interest.

---

## 5. Optional Print Pieces, Flyers & Slide Deck (4CD Only)

4CD's static print/display assets are preserved under `public/` and gated strictly to the `4cd` tenant on the homepage FAQ:

- **Slide deck:** `/slides` (`public/slides/index.html`) — 11-slide 16:9 deck (arrow keys to advance, `F` fullscreen).
- **Printable flyers:** `public/flyers/flyer-full.html`, `public/flyers/flyer-quarter.html`, and `public/flyers/screen-slide.html` (linked from the 4CD homepage FAQ; re-export static `.jpg`/`.png` renders if you change dates).
- **Event-day print PDFs (program, certificates, judge name tents):** `public/print/` — update team/judge lists in the HTML templates and run `public/print/render.sh` if you need printed handouts for the Diablo Room.

### The privacy and terms pages

`/privacy` and `/terms` are written for 4CD only. On another school's domain they give "not found", and no other school's homepage links to them.

The texts are in `src/content/privacy.ts` and `src/content/terms.ts`. Each still has open questions in square brackets, such as `[Q8: under 18]`, and `[Q1]` where the date goes. **While one is left in either page, or a date is missing, both pages give "not found" and nothing links to them.** There is no other switch. The site also keeps them closed for a mark in other brackets or with an address after it, for words like `TBD`, `to be decided`, `???` or `...`, and for a heading with nothing under it.

The repository is public, so **once they are pushed, anyone can read these draft texts on GitHub,** with their open questions, while the site still says "not found".

To finish them:

1. Replace each mark with its sentence, in both files. `[Q8: under 18]` is in both. If a point needs no text, delete the mark. For law and liability, `[Q6: law and liability]`, that leaves the subject out.
2. Leave the rest of the file as it is, above all the first and last line of the text with their `` ` `` signs. Don't use that sign, a backslash or `${` in a sentence. A link is written `[words](/address)`, on one line. Its words need a small letter, because `[Q8](/address)` and `[LEGAL NAME](/address)` count as open questions.
3. Do "Leftover data from earlier versions" in section 7. The privacy page doesn't mention that data, so it must be cleared before the page opens. If you keep some of it, add a sentence about it to the page first.
4. Read both pages on your own computer: run `pnpm dev` and open `/privacy?draft=1` and `/terms?draft=1`. At the top each lists what is still open. Now that must only be `[Q1], date`. This works only there. On a deployed site, previews included, `?draft=1` does nothing.
5. When both read well, replace `[Q1]` in both files with the day of publication, written like `January 5, 2027`. A date that doesn't exist, is written another way or is before December 26, 2026 keeps the pages closed. So does a date in the future, until that day starts in California: then they open by themselves. Look at both drafts once more. They must say "Still open on this page: nothing".

When the last mark and both dates are in, the pages open by themselves with the next deployment, or on the date if that is later, and the footer of 4CD's homepage links to both. **On the branch that Vercel publishes, a push is that deployment,** so push the last change only when everything has been read. Then open both pages and the footer links on the live site. To close the pages again, put a mark such as `[closed]` into either text and push.

If the app changes what it collects, who can see it or which companies it uses, change the privacy page with it, and both dates.

---

## 6. Onboarding Additional Schools (Multi-Tenant)

Super-admins can open **`/platform`** to create new school tenants with:
- A unique handle (e.g., `/laney-college`)
- Optional custom domain (e.g., `pitch.laney.edu` — shorthand routes `/apply`, `/dashboard`, `/vote`, `/screen`, `/judge`, `/admin` resolve the host automatically via `/api/tenant-redirect` or optional `TENANT_HOST_MAP`)
  - Only a super-admin can set, change or clear a school's custom domain, when creating the school or later in that school's **Settings & Logs**. School admins see it there but cannot edit it.
  - Sign-up and sign-in work on that domain as soon as it is saved here and points at the site over https. Emailed links (verify, sign in, reset password) always open on the main site. Someone who signed up with a password on the school's domain therefore sets a new password after verifying, and signs in separately on each domain.
- Custom primary/secondary brand colors (propagated into `/login`, `/signup`, `/forgot-password`, `/reset-password`, and `/account`)
- Its own list of colleges for the application form
- Independent cycles, applicants, screeners, judges, voting ballots, and tenant-scoped message logs

**The school / campus list** at the bottom of `/platform` is what people choose from at sign-up and on their account page. There is one list for the whole site, and only super-admins can change it. It is separate from the colleges in an application form, and no college is filled in there from it.

- **Rename** corrects the name, also on every account that has it. For a different school, add a new entry.
- **Take Out of Use** removes a school from the choices. Accounts that have it keep it, and you can put it back. Entries are never deleted.
- With one school in use it is chosen already. With several, people choose one, and can sign up without choosing. With none, people sign up without a school.
- Someone with another text from before the list keeps it until they choose a school.
- Each entry shows how many accounts have it. Below the list are the number of accounts without a school and the number with a school that isn't on the list. No names are shown.

---

## 7. Production Database and Releases

Migrations are in `drizzle/` and run in the order of their numbers. `db:migrate` runs only the ones a database has not had yet, all together: either all of them take effect or none.

While Vercel publishes a branch, **a push to it goes live at once,** and new code on the old database fails. So the database always comes first. For the preview database, use the same steps with its own direct URL.

**Start every window in the project folder.** A new Terminal window opens somewhere else. Type `cd` and a space, drag the project's folder from the Finder into the window, and press Return:

```bash
cd <project folder>
```

Then check it:

```bash
git log -1 --format="%h %s" && ls RUNBOOK.md
```

You must see a commit and `RUNBOOK.md`. After `not a git repository` or `No such file or directory` it is the wrong folder.

(Developers: after changing `src/db/schema.ts`, `pnpm db:generate` writes the migration file. Before handing over a version, `pnpm test && pnpm typecheck && pnpm lint && pnpm build` must pass. Say in the notes below what a new migration adds, what to check, and what an older version does with it.)

### Connect to a database

Do this first in every Terminal window you use for a database. The commands are for zsh, the shell in a Mac's Terminal. Paste one block at a time. Use a window for one database only, and **close it when you are done**, so that no later command can reach that database.

1. Once on each Mac: `brew install libpq`. It installs current versions of `psql` and `pg_dump` without touching a Postgres you already have.
2. In Neon, open the right database and choose **Connect**. Switch **Connection pooling** off and copy the address. Then run this and paste the address when it asks. Nothing shows while you paste, and the address does not end up in the shell's history.

   ```bash
   export PATH="$(brew --prefix libpq)/bin:$PATH"
   read -rs "DB?Paste the direct URL, then press Return: "
   ```

3. Check it:

   ```bash
   case "$DB" in *-pooler*) echo "STOP: pooled address"; DB="";; postgres*@*) echo "right kind of address";; *) echo "STOP: not an address"; DB="";; esac
   psql "${DB:?}" -Atc "SHOW server_version"; pg_dump --version
   ```

   You must see "right kind of address", then the server's version, then `pg_dump`'s. The first number of `pg_dump` must be the same or higher. If it is lower, `libpq` is not installed or the `export` line was not run in this window.

After "STOP" the address is forgotten, so go back to 2. The commands in this runbook say `"${DB:?}"` and not `"$DB"`: when there is no address, they stop with `DB: parameter not set`. With an empty address, `db:migrate` would quietly use a database on your own computer and could report success.

To run a query from this runbook, open `psql -P pager=off "${DB:?}"`, paste the query, press Return, and leave with `\q`. Neon's SQL Editor works too, but not for a block that starts with `BEGIN;`: that one waits for your answer in the same window.

### Make a backup

In a window connected to the database:

```bash
mkdir -p ~/pitch-backups && chmod 700 ~/pitch-backups
F=~/pitch-backups/backup-$(date +%Y%m%d-%H%M%S).sql
(umask 077; pg_dump --no-owner --no-acl "${DB:?}" > "$F") && tail -5 "$F" | grep "dump complete" && ls -lh "$F"
```

You must see "PostgreSQL database dump complete" and a file that is not empty. **Without that line there is no backup,** even if there is a file. After `server version mismatch`, go back to "Connect to a database". The date and time in the name keep one backup from replacing another.

The file holds applicants' personal details and sign-in data, and this repository is public. Leave it in that folder, which is outside the project and which only you can open.

### Get data back

A backup is only for lost or damaged data. A bad version of the site does not need one: see "Going back to an older version". Everything saved after the moment you go back to is missing in the restored database.

- **In Neon,** check how far back the database can be restored. Restore to a new branch and look at the data. This is the quickest way.
- **From your own copy.** Create a **new, empty** database in Neon, never the live one. Open a new window, do "Connect to a database" with the **new** database's direct URL, and load the file:

  ```bash
  ls ~/pitch-backups
  F=~/pitch-backups/<name of the file>
  psql --single-transaction -v ON_ERROR_STOP=1 "${DB:?}" -f "${F:?}" > /dev/null && echo ok
  psql "${DB:?}" -c "SELECT count(*) FROM applications"
  ```

  If it does not say `ok`, nothing was loaded. `unrecognized configuration parameter "transaction_timeout"` means that the backup was made with version 17 tools or newer and the new database is older than 17. Create one of version 17 or later and load it there. Use a `psql` at least as new as the `pg_dump` that made the file.

To make the site use the restored database, set `DATABASE_URL` in Vercel to its **pooled** URL and redeploy. Delete practice copies.

### Release a version

Choose a quiet moment, and never the time of judging. `<branch>` is the branch Vercel publishes: the app's branch until section 1, step 15, and `main` after that. `<commit>` is the short name of the version to release, such as `1a2b3c4`; whoever made the version gives it to you.

**1. Get exactly that version.** One that is not pushed yet exists only on the computer where it was made, in any copy of the project there. (If it was made on another computer, have it pushed to a branch that Vercel does not publish, and run `git fetch origin` first.) In that copy, this makes a separate folder with only that version, where nobody else's work can slip in. Fill in the two names:

```bash
V=<commit>
B=<branch>
git worktree add --detach "../release-${V:?}" "$V" && cd "../release-$V" && pnpm install --frozen-lockfile
```

Then check it. Stay in this window and this folder until the end:

```bash
git log -1 --format="%h %s"
test "$(git rev-parse HEAD)" = "$(git rev-parse "${V:?}")" && echo "right version"
test -z "$(git status --short)" && echo "clean folder"
```

You must see your commit, "right version" and "clean folder". If one is missing, stop: the later steps would check and migrate something else. `invalid reference` in the first block means that this copy of the project does not have that version. A warning about ignored build scripts is normal.

**After a closed window, or if the first block says `already exists`,** the folder is there from the last try. Open a window in the project folder and fill in the same two names again:

```bash
V=<commit>
B=<branch>
cd "../release-${V:?}" && pnpm install --frozen-lockfile
```

Do the check above. Then see whether that version was already pushed:

```bash
git fetch origin
test "$(git rev-parse "origin/${B:?}")" = "$(git rev-parse "${V:?}")" && echo "already pushed"
```

- **Without "already pushed",** do step 2 again, and step 3 if there is something to migrate. They change nothing, and the window has forgotten the database address. The number of migrations in step 3 then says where to go on: with the **before** number at step 4, with a new backup even if you had made one, and with the **after** number at the check in step 5.
- **With "already pushed",** go to step 7. If the release had new migrations and you aren't sure that they ran, first read "If you pushed before migrating" below.

**2. Work out the number of migrations.**

```bash
git fetch origin
git merge-base --is-ancestor "origin/${B:?}" HEAD && echo "contains the live version"
echo "before: $(git ls-tree --name-only "origin/${B:?}" drizzle/ | grep -c "sql$")"
echo "after: $(ls drizzle/*.sql | wc -l)"
git diff --name-status "origin/${B:?}" HEAD -- "drizzle/*.sql"
```

You must see "contains the live version". **Before** is the number of migrations in the version on the branch, **after** the number in yours. Each file counts as one. The list at the end shows the new files, each with an `A`; read their notes below. If one has another letter, stop: a migration that has already run must never change.

If before and after are the same, there is nothing to migrate: go to step 6.

**3. Connect and check that it is the right database.** Do "Connect to a database" for production, in this window. Then:

```bash
psql "${DB:?}" -c "SELECT slug, custom_domain FROM tenants" -c 'SELECT count(*) AS accounts FROM "user"' -c "SELECT count(*) AS migrations FROM drizzle.__drizzle_migrations"
```

You must see the schools and about the number of accounts the live site has, and the **before** number of migrations. With the **after** number, they have already run: go to the check in step 5. A number in between means that some have run already; go on. With any other number, stop and find out why.

**4. Make a backup,** as above. Without "dump complete", stop.

**5. Migrate and check.**

```bash
DATABASE_URL="${DB:?}" pnpm db:migrate
```

- **Success** ends with `migrations applied successfully!`. A long `SECURITY WARNING` about SSL modes is harmless.
- **Failure** ends with `Command failed with exit code 1`, usually without a reason.
- **If nothing happens for more than a minute,** press Ctrl+C. Something else is probably holding a table, such as an unfinished change in an SQL window. Meanwhile pages of the live site can wait too.

In every case, and above all after anything unclear, this check tells you where you are:

```bash
psql "${DB:?}" -c "SELECT count(*) AS migrations FROM drizzle.__drizzle_migrations"
```

| It says | Meaning | What to do |
|---|---|---|
| the **after** number | the change is made | Do the checks in the notes on the new migrations. |
| the same number as in step 3 | nothing was changed, and the live site is as it was | Try once more. If it fails again, stop and do not push. |
| it cannot connect | not known yet | Check the connection and run the check again. |

Then open the live site, which still runs the older version: the homepage and `/signup` must work.

**6. Push that same version.** First make sure that nothing has changed since step 1:

```bash
git log -1 --format="%h %s"
test "$(git rev-parse HEAD)" = "$(git rev-parse "${V:?}")" && echo "right version"
test -z "$(git status --short)" && echo "clean folder"
```

It must show the same commit, "right version" and "clean folder". Then:

```bash
git push origin "${V:?}:${B:?}"
```

This pushes that commit and nothing else, whatever other work there is on the computer. If git answers `rejected`, somebody has pushed in the meantime: stop, and never force it. If you release by merging a pull request instead, everything in it goes live, so its last commit must be the one you checked.

**7. Look at the result.** When Vercel shows the deployment as **Ready**, open the homepage, sign in, and open `/account` and `/4cd/admin`. Do the checks in the notes. Then close the window. The extra folder can go: in the project, run `git worktree remove ../release-<commit>`.

**If you pushed before migrating.** Whatever uses the new tables or columns fails; the notes say which pages. Pages that don't use them, often the homepage, still work, so Vercel's **Ready** does not show it. Do steps 3 to 5 now, in the folder of step 1. The database still has fewer migrations than **after**, and that is what you expect here; if you do step 2 only now, before and after are the same, because the branch already has the new version. The site then works again by itself, without a rollback or a new deployment. This holds for migrations that only add something, as all those below that change tables do; a note must say so if one is different. What people tried to save in between was not saved, so they must do it again.

### Going back to an older version

If a new version is bad, use **Instant Rollback** in Vercel. It needs an earlier working production deployment of this app, so it does not help with the very first one. Leave the database as it is: the older code runs on the new one, so a migration never has to be undone, and no stored data is lost. That does not make going back harmless. The older code does not know the newer rules, and what it saves stays.

- **New pushes do not go live after an Instant Rollback,** until you promote a deployment in Vercel (**Deployments**, the deployment's menu, **Promote to Production**). The fixed version needs that too.
- **Versions from before phone codes were turned off** (December 2026) ask applicants for a code again and refuse those without a confirmed number. Right after going back to one, untick "Require SMS OTP phone verification before applying" in **Settings & Logs** of **every** school.
- **Colleges** can be filled in without the applicant seeing it: see the note on `0009` below.
- **Versions from before the new public wording** (680d108, December 2026) bring back what that version changed:
  - Every screener can open the first deck of every entry again.
  - Sign-up and the account page ask for a city again, show the one that is stored and save a new one. Once the newer version is back, clear the cities again ("Leftover data from earlier versions" below).
  - The old wording is back: the homepage calls the screening blind and says that the highest scores advance, and the FAQ and the application form name fewer things that may be used for promotion. Who applies in that time confirms the shorter list. Texts an organizer has edited stay as they are.
  - `/privacy` and `/terms` say "not found", and the links to them are gone.

**Do not roll back during judging,** from the first judge's score until the results are out. Depending on how old the version is:

- A judge who recused can open the deck and score the team again, and that score counts until this version is back. Then it is left out and named like a score the recusal removed. If the recusal is undone, it counts.
- Someone who recused as a screener can score that team as a judge, with the same effect.
- **Save Draft** turns a score that was already submitted back into a draft and overwrites its numbers. They cannot be brought back.
- Changes a judge saved after submitting are not shown, and can come back later as an old draft.
- Scores of a removed judge drop out of the averages, so ranks change.
- A judge with two entries is counted twice.
- If another account opened a judge's invite, that judge can still score, and the score is left out without a notice.
- Judges can change scores after the results are published.

If the site breaks during judging, go on with the paper score sheets and fix the newest version. If judging has started on a version you must leave, take a backup first ("Make a backup" above), and compare every score with the judges afterwards.

At other times a short rollback is fine. Then fix the problem and deploy again, and look at what was saved in between.

### Leftover data from earlier versions

Earlier versions asked for a city, and until December 2026 they confirmed phone numbers with codes sent by text. The site no longer uses any of that, but the live database can still hold it. This finds it and clears it. Only the owner runs these steps.

**When:** after 680d108 or a newer version is live, and before `/privacy` opens. An older version saves cities and codes again. Do it at a quiet moment.

**First count.** Open a window in the project folder, do "Connect to a database" for production, and open `psql -P pager=off "${DB:?}"`. This only counts. It shows no names or numbers:

```sql
SELECT 1 AS row, 'cities' AS leftover, count(*) AS how_many FROM "user" WHERE city IS NOT NULL
UNION ALL SELECT 2, 'confirmed marks', count(*) FROM "user" WHERE phone_number_verified OR phone_verified_at IS NOT NULL
UNION ALL SELECT 3, 'phone numbers with the mark (code time)', count(*) FROM "user" WHERE phone_number IS NOT NULL AND phone_number_verified
UNION ALL SELECT 4, 'phone numbers without it (given since)', count(*) FROM "user" WHERE phone_number IS NOT NULL AND NOT phone_number_verified
UNION ALL SELECT 5, 'records of codes', count(*) FROM phone_verifications
UNION ALL SELECT 6, 'text messages in the log', count(*) FROM communication_logs WHERE channel = 'sms'
UNION ALL SELECT 7, 'of those, handed to Twilio', count(*) FROM communication_logs WHERE channel = 'sms' AND provider = 'twilio'
ORDER BY 1;
```

Write the numbers down. Where it says 0, there is nothing to clear. If all but row 4 are 0, you are done.

**Then make a backup** ("Make a backup" above). Leave `psql` with `\q` first, and open it again afterwards. Without "dump complete", stop.

**Then clear, one block at a time,** in that `psql` window and not in Neon's SQL Editor. A block counts, clears and counts again, and changes nothing else. **Nothing is saved until you type `COMMIT;`.** So paste the block and read the two counts first. The first must be the number you wrote down, the second must be 0.

- **Both are right:** type `COMMIT;` and press Return. It answers `COMMIT`, and now it is saved for good. If it answers `ROLLBACK`, there was an error before it and nothing was changed.
- **Anything is different, or you see `ERROR`:** type `ROLLBACK;` and press Return. It answers `ROLLBACK`, and everything is as it was. Then find out why before you go on.

Don't leave a block open: until you type one of the two, people who save something on the site can have to wait. The prompt shows it with a star, `=*#`. Finish one block before you paste the next. Closing the window before `COMMIT;` undoes the block. If nothing happens for a minute, press Ctrl+C and type `ROLLBACK;`. If the connection breaks before `COMMIT;` has answered, run the first count again to see whether it was saved.

**a. Cities.** Row 1.

```sql
BEGIN;
SELECT count(*) AS cities_before FROM "user" WHERE city IS NOT NULL;
UPDATE "user" SET city = NULL WHERE city IS NOT NULL;
SELECT count(*) AS cities_after FROM "user" WHERE city IS NOT NULL;
```

`cities_before` must be row 1, `cities_after` 0. Then type `COMMIT;`, otherwise `ROLLBACK;`.

After going back to an older version, people see an empty city field and can fill it in again. Nothing else there needs a city.

**b. Text messages in the log.** Row 6. The recipient is a phone number, the text of a message that wasn't sent can hold an old code, and Twilio's error can hold the number again. Emails in the log stay.

```sql
BEGIN;
SELECT count(*) AS texts_before FROM communication_logs WHERE channel = 'sms';
DELETE FROM communication_logs WHERE channel = 'sms';
SELECT count(*) AS texts_after FROM communication_logs WHERE channel = 'sms';
```

`texts_before` must be row 6, `texts_after` 0. Then type `COMMIT;`, otherwise `ROLLBACK;`.

An older version only lists them in **Settings & Logs**, so there the list is shorter.

**c. Records of codes.** Row 5. Each holds a phone number and a scrambled code that stopped working after minutes.

```sql
BEGIN;
SELECT count(*) AS codes_before FROM phone_verifications;
DELETE FROM phone_verifications;
SELECT count(*) AS codes_after FROM phone_verifications;
```

`codes_before` must be row 5, `codes_after` 0. Then type `COMMIT;`, otherwise `ROLLBACK;`.

An older version makes a new record whenever someone asks for a code. It does not miss the old ones.

**Phone numbers: decide before step d.** Row 3 are numbers that were confirmed with a code. Row 4 are numbers given since codes were turned off, on purpose. **Only the mark tells them apart,** and step d removes it. The mark can't tell everything: someone from the code time who has seen the number on the account page since and wants to keep it looks the same as someone who has forgotten it.

We suggest **keeping the numbers**. Organizers use them to call applicants, the privacy page says so, and people can remove their own on the account page. If you want the numbers from the code time gone all the same, do step e **instead of** step d.

**d. Confirmed marks.** Row 2. This removes the mark and its date. The numbers stay, all of them in row 4 from then on.

```sql
BEGIN;
SELECT count(*) AS marks_before FROM "user" WHERE phone_number_verified OR phone_verified_at IS NOT NULL;
UPDATE "user" SET phone_number_verified = false, phone_verified_at = NULL WHERE phone_number_verified OR phone_verified_at IS NOT NULL;
SELECT count(*) AS marks_after FROM "user" WHERE phone_number_verified OR phone_verified_at IS NOT NULL;
```

`marks_before` must be row 2, `marks_after` 0. Then type `COMMIT;`, otherwise `ROLLBACK;`.

**This one matters after going back.** A version from before codes were turned off refuses to create or change an application without the mark. Everybody would need a new code, also those who once had one, and without working `TWILIO_` settings no code arrives. Unticking "Require SMS OTP phone verification before applying" for every school, as "Going back to an older version" says, avoids that. People who signed up since codes were turned off have no mark anyway, so you must untick it either way.

**e. Instead of d: numbers from the code time, with their marks.** Rows 2 and 3. **This also deletes the number of everyone who confirmed one and still wants organizers to have it.** They get no notice and must enter it again on the account page. Numbers in row 4 stay.

```sql
BEGIN;
SELECT count(*) AS marks_before, count(phone_number) AS numbers_before FROM "user" WHERE phone_number_verified OR phone_verified_at IS NOT NULL;
UPDATE "user" SET phone_number = NULL, phone_number_verified = false, phone_verified_at = NULL WHERE phone_number_verified OR phone_verified_at IS NOT NULL;
SELECT count(*) AS marks_after, count(phone_number) AS numbers_after FROM "user" WHERE phone_number_verified OR phone_verified_at IS NOT NULL;
```

`marks_before` must be row 2 and `numbers_before` row 3, both `after` counts 0. Then type `COMMIT;`, otherwise `ROLLBACK;`.

After going back it has the same effect as step d, and the number has to be typed again too. The older version and this one both show those applicants to organizers without a number.

**At the end,** run the first count again. Only row 4 may show a number, and rows 2 and 3 if you kept the marks. If you ever go back to an older version, count again once this one is back.

- **Backups still hold everything you cleared.** Delete the files in `~/pitch-backups` from before this day once you no longer need them. Neon also keeps the old state for as long as its restore history goes back.
- **Twilio has its own records.** If row 7 was not 0, Twilio received those numbers, and nothing here changes that. Look in the Twilio console at what its message log still holds.
- **If you keep something** from rows 2, 5 or 6, the privacy page needs a sentence that says what, and that Twilio sent the codes.

### Notes on each change

**Public wording, screeners' decks and the city (December 2026).** No migration and no setting to change.

- The homepage says that the organizers choose the finalists and the winners, and no longer calls the screening blind. The FAQ and the application form name everything that may be used for promotion. Old texts that are still stored are shown in the new wording wherever nobody has edited them, as with the phone codes below. So read the homepage once after deploying, and correct an edited text by hand.
- Screeners can no longer open the decks of entries that aren't assigned to them. An older version lets them again.
- Accounts are no longer asked for a city, and none is saved or shown. A city saved earlier stays in the database, where people can't see or change it themselves. "Leftover data from earlier versions" above says how to clear them.
- No new school can take the handles `privacy` and `terms`. This must show no rows. If it shows one, that school needs another handle before the next release, because its homepage would stop opening:

  ```sql
  SELECT slug, name FROM tenants WHERE slug IN ('privacy', 'terms');
  ```

**Phone codes turned off (December 2026).** No migration and no setting to change: a school's stored "require phone verification" value no longer does anything. Numbers already confirmed keep their mark in the database until you clear it: see "Leftover data from earlier versions" above. Schools created earlier still have the old public text about codes stored. The site shows the new wording wherever that text was never edited, and leaves anything an organizer has changed alone. So after deploying, read the homepage once, and correct by hand any edited text that still mentions a code.

**`0002_decision_email`** adds one empty column that records each decision email. The older code keeps working with it. Existing entries are not changed: they show no email status, even if an email was sent or failed, and that email cannot be sent again from the console. For those, check **Settings & Logs**.

**`0003_deck_uploads`** adds one empty table that holds permission to upload a deck until the upload is finished. Without it, no deck can be uploaded. The older code ignores it. Existing entries and decks are not changed.

**`0004_invite_senders`** adds one empty column that records who sent each invite. The older code ignores it. No existing row is changed. Admins who have accepted keep their access, and existing judge and screener invites still work. An admin invite that was still pending has no recorded sender, so it **stops working**, both by its link and by signing up at that address. The roster marks it; invite the address again.

**`0005_judge_drafts`** adds one empty column for changes a judge saves after submitting. The older code ignores it. No existing score is changed. The older code turned a submitted score into a draft whenever the judge saved a draft, and overwrote the submitted numbers, so those cannot be brought back. They stay drafts: ask each judge listed here to submit again.

```sql
SELECT t.slug, a.business_name, u.email FROM judge_scores s
JOIN applications a ON a.id = s.application_id JOIN tenants t ON t.id = s.tenant_id
JOIN "user" u ON u.id = s.judge_user_id
WHERE s.is_draft AND s.submitted_at IS NOT NULL;
```

**`0006_removed_judges`** adds one column that keeps a removed judge's name with their scores, and fills it in for existing scores. The older code ignores it. No score is changed. Submitted scores of judges who were removed earlier count again, so look at the averages once more if a final is being judged. The one exception is a judge who is also an organizer and was already deleted from the roster as a judge: those scores stay out until you add them back as a judge, and the console lists them.

**`0007_judge_recusals`** adds one empty table for judges who step back from a team. Without it, the judge page, the deliberation page and deck links fail. The older code ignores it.

**`0008_recusal_removed_score`** adds one empty column that records whether a judge's recusal deleted a submitted score. Without it, the judge page and the deliberation page fail. The older code ignores it. For a recusal made before this, or by the older code, nobody knows whether it deleted a score; the console lists it and says so.

**`0009_school_list`** adds one table with the schools people choose from at sign-up, and puts in "4CD (Contra Costa Community College District)". Without it, `/signup`, `/account` and `/platform` fail. The older code ignores it. No existing row is changed. It runs once, and neither `db:migrate` nor `db:seed` touches the list again, so changes made on `/platform` stay.

Check after migrating. You must see the one 4CD entry, in use (`t`):

```sql
SELECT name, sort_order, is_active FROM school_options;
```

Check after the push: `/signup` has a dropdown with 4CD chosen, and `/platform` opens for a super-admin.

Versions before this one fill in the application form's college from the account's school without showing it, so an entry can have a college that the competition does not offer. Run this once after the release, and again after going back to such a version. It lists the entries whose college is not one of their competition's own. Ask those teams to choose their college in the form:

```sql
SELECT t.slug, a.business_name, a.status, a.college, u.email FROM applications a
JOIN "user" u ON u.id = a.lead_user_id JOIN tenants t ON t.id = a.tenant_id
WHERE a.college <> '' AND NOT t.colleges @> jsonb_build_array(jsonb_build_object('name', a.college))
ORDER BY 1, 2;
```

An entry is also listed if the competition's own list of colleges has changed since.

**`0010_invite_email`** adds one empty column that records whether an invite's email went out. Without it, **the pages of signed-in people fail**. The older code ignores it. Invites from before it show no email state. Check after the push: the roster in `/4cd/admin` opens.

### Who has admin access

Check this after migration `0004`, before launch, and whenever an organizer leaves:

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
