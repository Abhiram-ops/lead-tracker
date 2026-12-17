# Lead Tracker

A small shared tracker for two people (the **owner** and the **founder**): today's calling queue, leads, and
(coming) contracts, LinkedIn posts and a founder dashboard. Static site on GitHub Pages + a free Supabase
project for the database and login. No paid services, no build step.

> **Status: milestone 1 of 4.** Done: login, **Today**, **Leads**, the full database, permission tests.
> Coming next: Founder view + Decisions inbox, Contracts, LinkedIn, CSV import/export, keep-alive and the daily digest.

## Try it right now (demo mode, no setup)

Needs [Node.js](https://nodejs.org) only to serve the files.

```
node tools/serve.mjs
```

Open <http://localhost:8080>. With `js/config.js` left empty the app runs in **demo mode**: fake people, fake
leads, data stored only in your browser. Sign in as the Owner in one tab and the Founder in a second tab to see
both views, live updates and the "…is viewing Leads" indicator.

## What works today

| Area | What you can do |
|---|---|
| Login | Email magic link (real mode) or pick a role (demo mode). Only allow-listed emails get in. |
| Today | Progress ring and checklist (dials count themselves), editable targets, **Call next** queue (next 10 due, 9a/9b/9c never appear) with Called / No answer / Voicemail / Booked / Not interested / Snooze, @mentions for you, "what changed since you last looked". |
| Leads | Search, multi-filter, sortable columns, one-click filter chips (and your own saved ones), bulk actions, side drawer with autosave, comments with @mentions, per-lead timeline, delete lead and all history. |
| Roles | **Owner** edits everything. **Founder** reads everything, comments, sets the founder decision and targets. Enforced by the database, not just the screen. |
| Keyboard | `/` search · `n` new lead · `c` log a call · `?` help · `Esc` close |

## Run the tests

```
node tests/run.mjs          # queue, dates, filters (24 tests)
```

Or open <http://localhost:8080/tests/> while the server runs. The **permission tests** are SQL: see step 6 below.

## Set up the real thing (about 15 minutes)

1. **Create the Supabase project.** Sign up free at <https://supabase.com>, create a project, wait for it to finish.
2. **Create the tables.** Supabase > *SQL editor* > *New query*. Open `supabase/schema.sql`, change the two
   placeholder emails (`owner@example.com`, `founder@example.com`) to the real ones (lowercase), paste the whole
   file and press **Run**.
3. **Connect the page.** Supabase > *Project Settings* > *API*. Copy the **Project URL** and the **anon public**
   key into `js/config.js`. The anon key is public by design; Row Level Security protects the data. **Never**
   paste the `service_role` key anywhere in this repo.
4. **Turn on magic-link login.** Supabase > *Authentication* > *Providers* > Email: enabled (leave "Confirm email" on).
   *Authentication* > *URL configuration*: set **Site URL** to your GitHub Pages address
   (`https://YOUR-NAME.github.io/YOUR-REPO/`) and add it under **Redirect URLs**. Leave sign-ups enabled:
   a database trigger already refuses every email that is not on the allow-list.
5. **Publish.** Push to GitHub, then *Settings* > *Pages* > deploy from branch `main`, folder `/ (root)`.
   Open the site, sign in as the owner, then (in a private window) as the founder, and try both.
6. **Run the permission tests.** Supabase *SQL editor*: paste `supabase/tests.sql`, Run. Expect every row to say
   `PASS`. It uses your two real allowed emails, creates a few `TEST` rows and removes them again.

## Rules at a glance (enforced in `supabase/schema.sql`)

- Not on `allowed_users` → cannot sign up, cannot read anything.
- Owner → create / edit / delete everything.
- Founder → read all; add comments and "Reviewed" marks; change **only** `founder_decision` on leads,
  `approved_to_send` on contracts, `status` (Hold / Ready only) on LinkedIn posts, and targets. Everything else,
  and every delete, is refused by database triggers/policies.
- Every change is written to `activity_log` **by the database** (who, what, old → new), so it cannot be skipped.
- "Delete lead and all history" (owner only) removes the person, calls, comments and every log trace.

## Privacy

Lead contact details are personal data (UK and US contacts).

- **Where it lives:** only in your Supabase project (Postgres). Never in this repo, in logs, or in analytics.
  The repo ships fake demo data only. There are no trackers and no third-party scripts except the Supabase
  client library loaded from the jsDelivr CDN.
- **Who can see it:** the two people on the allow-list.
- **Browser storage:** only your sign-in session, theme, saved filters and read-only preference. In demo mode,
  the fake data. The service worker caches nothing.
- **Deleting a person on request:** open the lead > **Delete lead and all its history…** (type `DELETE`). It removes
  the lead, their call log, comments, reviews and every activity-log entry about them, and leaves a bare
  "a lead was deleted" line with no personal data. You have 8 seconds to undo; after that it is permanent.
  Backups: check what your Supabase plan keeps. Any backup still holds the person until it expires.

## Changing the database later

`supabase/schema.sql` is **schema version 1**. Future changes are added as numbered files in
`supabase/migrations/` (`002_…sql`, `003_…sql`), each ending with an insert into `schema_meta`. To upgrade an
existing project, run only the migration files newer than the version shown by
`select max(version) from schema_meta;`. Re-running `schema.sql` on an existing project is safe (it is idempotent),
but it will not delete or change your data.

## Tweak the rhythm

- Follow-up timing after each call button (`No answer` → tomorrow, etc.) and which classes need a founder
  decision: `js/utils/constants.js`.
- Default daily targets are editable in the app (Today tab); defaults are in the same file and in `schema.sql`.

## Layout

```
index.html  manifest.json  sw.js
css/app.css
js/config.js          your Supabase URL + anon key
js/supabase.js        the only code that talks to the database (real or demo)
js/local-backend.js   demo-mode database (browser only)
js/state.js           data store + every action (optimistic updates, undo, live updates)
js/app.js             shell, tabs, shortcuts
js/views/             today.js leads.js login.js call.js
js/utils/             queue.js leadfilter.js dates.js format.js ui.js constants.js
supabase/schema.sql   tables, rules, triggers      supabase/tests.sql   permission tests
data/demo.json        fake data
tests/                unit tests                   tools/serve.mjs     local server
```
