/**
 * The text of /privacy, shown only for 4CD. RUNBOOK.md, section 5, says how to finish it.
 *
 * Anything in square brackets that is not a link is an open question. While one is left in
 * /privacy or /terms, or a date is missing, neither page opens and nothing links to them.
 * See src/lib/domain/legal-text.ts for what can be written here.
 */
export const PRIVACY = `
# Privacy

**4CD Pitch Competition**
Last updated: [Q1]

This page says what this website collects, why, who can see it, and which companies handle it for us. 4CD Pitch Competition is a program run by the Contra Costa Community College District. "We" means the people who run it.

## What we collect and why

**Your account.** Your name, email address and password. We store the password only in scrambled (hashed) form. We use these to sign you in, to start your application form, and to email you about your account and your entry. Your account can also hold your type of enrollment, which we copy into your application form, and your school. We ask for the school to see which schools people come from.

**Your phone number, if you give one.** It's optional, and you can apply without it. We don't check it. Organizers may use it to call you about your application. You can add, change or remove it on your account page.

**Your application.** Your business name, summary, description and reasons, your college and type of enrollment, whether you already run the business or entered before, and what you confirmed on the form. We use this to run the competition.

**Your team.** The name, email address and college of each team member. The person who applies enters these, and the site doesn't email the others, so please tell your teammates before you add them.

**Your pitch deck.** The PDF you upload, its file name and its number of slides, and any link to slides or a video that you add.

**Scores.** The scores and notes that screeners and judges give an entry, and the feedback screeners write for the team. If one of them steps back from an entry, we keep the reason.

**Screeners, judges and organizers.** The name, email address, title or organization, and role of the people we invite, and who invited them.

**People's Choice votes.** Which finalist got the vote, and when. You don't need an account to vote. We put a cookie in your browser so that it can vote only once. With the vote we keep a scrambled code made from your IP address and browser type, not the address itself.

**Emails we send.** The address, the time, the subject and text, and whether the email was sent. We remove sign-in, password and invite links from this log.

**Sign-in data.** When you sign in, we keep a record with your IP address and browser type. Signing out deletes it. If you just stop using the site, the record can stay after your sign-in has ended. To stop abuse, the server also counts recent sign-in and account requests by IP address. That count is held in the server's memory for a short time, not in our database.

## Cookies

- **Sign-in cookie:** keeps you signed in. It lasts up to 7 days and is renewed while you use the site.
- **Voting cookie:** set only if you vote. It lasts 30 days.

The information slides at /slides, the web versions of our flyers and our printable event pages load fonts from Google.

## Who can see it

**You.** The person who applied can see the entry and its decks, and can change them while changes are open. After screening, they can also read the screeners' feedback, without the screeners' names. Other team members can't see the entry through their own accounts.

**Organizers.** They can see everything in the applications, including drafts you haven't submitted: names, email addresses, the applicant's phone number, decks, scores, notes and reasons for stepping back. They can download a list of applications. They can also see the log of emails about entries and invites, and the number of votes for each finalist, but not who voted. The people who manage the website as a whole can see all of this too.

**Screeners.** They see the entries assigned to them: the application, any link to slides, and the names and colleges of the team. They can open the first deck and, if they have its link, the final deck. The site doesn't show them your email address, your phone number or other screeners' scores. They can't open the decks of other entries.

**Judges.** They see the finalists: business name, summary, college, deck, links, and the names and colleges of the team. The site doesn't show them your email address, your phone number, the screening scores or other judges' scores.

**The public.** Once finalists are shown on the site, anyone can see each finalist's business name, summary, college, team members' names, place in the pitch order and video link. After the results are published, the winners and finalists stay on the site with their business name, summary, college, team members' names and any prize. The site then no longer shows the video link. The site doesn't show uploaded decks to the public. Names of past winners and finalists are also in the site's public source code.

Everyone who can open your slides, summary or video can see what you wrote in them, so leave out anything you want to keep private.

## Companies that handle data for us

- **Vercel** hosts the website and stores uploaded decks in private storage.
- **Neon** hosts the database.
- **Resend** sends our emails.
- **Google** provides the fonts described under Cookies.

These companies can keep records of their own for a time, such as sent emails and visits.

The site also links to other services, such as YouTube, Google Slides, Zoom and Discord. If you open them, their own privacy rules apply.

## How long we keep it

[Q11: the period for accounts, entries, decks, votes and the email log]

You can delete a draft application yourself. You can withdraw an entry you have submitted until the final begins, but withdrawing doesn't delete it. When you delete a draft or replace a deck, the uploaded file stays in our storage. Backup copies of the database can still hold data that has since been deleted.

## Copies, corrections and deletion

You can change your name, school, type of enrollment and phone number on your account page. You can't change your email address there. To change it, to ask for a copy of your data, or to have your data deleted, write to the contact below. We send a first reply within two business days. If you were a screener or judge, the scores you gave can stay without your name.

[Q8: under 18]

## Contact

4CD Pitch Competition
DVC Business Department
321 Golf Club Rd, Pleasant Hill, CA 94523
[rbuckley@dvc.edu](mailto:rbuckley@dvc.edu)

See also our [terms](/terms).
`;
