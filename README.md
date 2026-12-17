# Lead Tracker

A small shared tracker for two people (the **owner** and the **founder**): today's calling queue, leads, and
(coming) contracts, LinkedIn posts and a founder dashboard. Static site on GitHub Pages + a free Supabase
project for the database and login. No paid services, no build step.

> **Status: all four milestones built.** Login, Today, Leads, Founder view with the decisions inbox, Contracts, LinkedIn, Notes & rules, usage card,
> CSV import/export, daily snapshots, keep-alive, optional chat digest, permission tests. Still to do on your side: set it up on a real Supabase project (below).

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
| Login | Email + password (real mode) or pick a role (demo mode). Only allow-listed emails get in. Each person can change their own password with the **Password** button. |
| Today | Progress ring and checklist (dials count themselves), editable targets, **Call next** queue (next 10 due, 9a/9b/9c never appear) with Called / No answer / Voicemail / Booked / Not interested / Snooze, @mentions for you, "what changed since you last looked". |
| Leads | Search, multi-filter, sortable columns, one-click filter chips (and your own saved ones), bulk actions, side drawer with autosave, comments with @mentions, per-lead timeline, delete lead and all history. |
| Contracts | Every contract: status (Promised / Sent / Viewed / Signed / Lost), sent date (auto-filled when you mark it Sent), offer, price x volume, linked lead, notes. A free **contract ID** is suggested for you. The founder approves a contract to send (owner gets a heads-up if you mark one Sent before approval). Signing stamps the signed date, which feeds revenue. Filters: Open, Needs approval, Waiting 7+ days, Signed, Lost. |
| LinkedIn | Content calendar grouped by day (times in IST): account, topic, caption, asset and published links, checks required, "needs client consent". The founder can put a post on **Hold** or mark it **Ready**; the owner marks it **Posted**. Warns (does not block) about missing consent, caption or published link. Filters: Upcoming, Needs attention, Next 7 days, Posted. |
| CSV / Excel | **Export** on Leads, Contracts and LinkedIn (exports what the filters show). **Import** (owner only) takes a `.csv` or an Excel `.xlsx` file (pick the sheet; the file is read in the browser and never uploaded) and shows a preview first: new rows, changed fields as old → new, unchanged, and rows skipped with the reason. Rows are matched to existing ones so nothing is duplicated: leads by **email** (only rows without an email fall back to phone, then company + contact, so colleagues sharing a switchboard number stay separate); contracts by contract ID, else company; posts by date + time + account. Blank cells never erase data. A cell holding two phone numbers keeps the first and puts the rest in Notes; ICP fit accepts "A - Good fit" / "B - Possible" / "Exclude"; contract statuses "A. …" / "B. …" mean Sent / Promised, and new contracts get an ID generated. For new leads you can tick *put in Call next today* (workable classes only) and *priority from ICP fit*. Saving is done in batches of 200, so thousands of rows take seconds. Use *Back up first* in the preview if you like. |
| Notes & rules | Call rules, scripts, booking slots, exit line (and any note you add). Both people read; only the owner edits. Also holds the **Usage** card (database size against the free 500 MB, row counts) and, on a real project, **Load / Remove demo data** so you can try everything with fake names first. |
| Founder view | The founder's landing page. Revenue vs target, copy-paste **weekly update**, **Waiting on you** inbox (lead decisions, contracts to approve, LinkedIn posts on hold) with one-click Approve / Hold / Reject, comments and "Reviewed ✓", funnel, pipeline by class, this week vs target, 7/30-day trends, last-14-days dots, contracts waiting 7+ days, posts due today. The owner sees the same page read-only ("what the founder sees"). |
| Roles | **Owner** edits everything. **Founder** reads everything, comments, sets the founder decision and targets. Enforced by the database, not just the screen. |
| Keyboard | `/` search (on the screen you are on) · `n` new lead / contract / post · `c` log a call · `?` help · `Esc` close |

## Run the tests

```
node tests/run.mjs          # queue, dates, filters, founder numbers, inbox, summary, CSV, import merge, contract IDs, LinkedIn rules, digest text, demo data (84 tests)
```

Or open <http://localhost:8080/tests/> while the server runs. The **permission tests** are SQL: see step 6 below.

## Set up the real thing (about 15 minutes)

1. **Create the Supabase project.** Sign up free at <https://supabase.com>, create a project, wait for it to finish.
2. **Create the tables.** Supabase > *SQL editor* > *New query*. Paste the whole of `supabase/schema.sql` (leave it exactly as it is) and press **Run**. Then open a new query, paste `supabase/migrations/002_founder.sql` and **Run** it too
   (adds the daily snapshot at 23:30 IST; if it says pg_cron is unavailable, turn it on under *Database > Extensions*
   and run the file again). Then paste and run `supabase/migrations/003_digest_usage.sql` as well (usage card and the optional chat digest).
   **Then set who may sign in:** new query, paste `supabase/allow-list.example.sql`, replace the two example emails with the real ones, **Run**. Do this in the editor only; do not save real emails into any file in this repo (it is public).
3. **Connect the page.** Supabase > *Project Settings* > *API*. Copy the **Project URL** and the **anon public**
   key into `js/config.js`. The anon key is public by design; Row Level Security protects the data. **Never**
   paste the `service_role` key anywhere in this repo. Then run `node tools/check.mjs`: it confirms the project answers, that visitors
   with only the public key cannot read your leads, and which migrations are applied.
4. **Set up password login.** Supabase > *Authentication* > *Sign In / Providers* > Email: enabled. Then give each allowed person a
   password: run `supabase/set-password.example.sql` in the SQL editor once per person (replace the example email and a temporary
   password; delete the query from the editor's history afterwards). Each person then signs in and picks their own password with the
   **Password** button. Turn **off** "Allow new users to sign up" (same page) so nobody can register themselves; add people with
   *Authentication* > *Users* > *Add user* instead. A database trigger also refuses every email that is not on the allow-list.
   *Authentication* > *URL configuration*: Site URL = your GitHub Pages address. There is no "forgot password" email (the free plan's email
   sender is very limited): to reset someone, run `set-password.example.sql` again for them.
5. **Publish.** Push to GitHub, then *Settings* > *Pages* > deploy from branch `main`, folder `/ (root)`.
   Open the site, sign in as the owner, then (in a private window) as the founder, and try both.
6. **Run the permission tests.** Supabase *SQL editor*: paste `supabase/tests.sql`, Run. Expect every row to say
   `PASS`. It uses your two real allowed emails (from the allow-list you set), creates a few `TEST` rows and removes them again.

## Keep the free database awake (recommended)

Supabase pauses free projects after about a week with no activity. The workflow `.github/workflows/keepalive.yml` calls the public `ping()` once a day.

1. GitHub > your repo > *Settings* > *Secrets and variables* > *Actions* > **New repository secret**. Add `SUPABASE_URL` (the Project URL) and `SUPABASE_ANON_KEY` (the **anon public** key, never the service_role key).
2. *Actions* tab > **Keep Supabase awake** > *Run workflow* once. A green tick means it works.

GitHub switches scheduled workflows off after 60 days with no commits to the repo. If the Actions tab says so, press **Enable workflow**, or just push any small change.

## Chat digest (optional)

A short message to Slack, Discord or Telegram: what is waiting on the founder, contracts stuck 7+ days, posts due today, revenue. **Weekdays 09:00 IST** daily, **Fridays 17:00 IST** weekly (adds week vs target and the funnel).
It contains **counts and company names only**: never emails, phone numbers, contact names, notes or captions.

1. Make a webhook in your chat app (Slack: *Incoming Webhooks*; Discord: *channel settings > Integrations > Webhooks*; Telegram: create a bot with @BotFather, then the URL is `https://api.telegram.org/bot<TOKEN>/sendMessage`).
2. Pick a long random word (20+ characters). In the Supabase SQL editor run, with your word in place of `YOUR-LONG-RANDOM-TOKEN`:
   ```sql
   insert into public.private_config (key, value)
   values ('digest_token', encode(sha256(convert_to('YOUR-LONG-RANDOM-TOKEN', 'utf8')), 'hex'))
   on conflict (key) do update set value = excluded.value;
   ```
   Only a fingerprint is stored. Without this word the public anon key gets nothing from `digest_summary`.
3. Add repository secrets: `DIGEST_TOKEN` (the same word), `DIGEST_WEBHOOK_URL`, plus `SUPABASE_URL` and `SUPABASE_ANON_KEY` from above. Telegram also needs `TELEGRAM_CHAT_ID`.
4. *Actions* > **Chat digest** > *Run workflow* to send a test. Without `DIGEST_WEBHOOK_URL` the workflow does nothing, so it is safe to leave in place.

To turn it off, delete the `DIGEST_WEBHOOK_URL` secret. Webhook URLs and the token live only in GitHub secrets, never in this repo.

## Rules at a glance (enforced in `supabase/schema.sql`)

- Not on `allowed_users` → cannot sign up, cannot read anything.
- Owner → create / edit / delete everything.
- Founder → read all; add comments and "Reviewed" marks; change **only** `founder_decision` on leads,
  `approved_to_send` on contracts, `status` (Hold / Ready only) on LinkedIn posts, and targets. Everything else,
  and every delete, is refused by database triggers/policies.
- Every change is written to `activity_log` **by the database** (who, what, old → new), so it cannot be skipped.
- "Delete lead and all history" (owner only) removes the person, calls, comments and every log trace.

## CSV and Excel files and privacy

`vendor/xlsx.mjs` is the SheetJS reader (v0.20.3, Apache-2.0), bundled so no outside server is contacted; it loads only when an Excel file is chosen. Exported and imported CSV and Excel files contain real contact details. Keep them out of this repository (the `.gitignore` already blocks `*.csv` except the fake files under `data/`, and `*.xlsx` / `*.xls`) and delete them when you are done.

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

`supabase/schema.sql` is **schema version 1**; `002_founder.sql` brings it to **version 2** and `003_digest_usage.sql` to **version 3**. Future changes are added as numbered files in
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
js/views/             today.js leads.js founder.js contracts.js linkedin.js notes.js records.js importer.js login.js call.js
js/utils/             queue.js leadfilter.js founder.js inbox.js summary.js csv.js importers.js batch.js xlsx-read.js contracts.js linkedin.js demoload.js dates.js format.js ui.js constants.js
supabase/schema.sql   tables, rules, triggers      supabase/tests.sql   permission tests
supabase/migrations/  numbered upgrades (002 founder + snapshots, 003 digest + usage)
.github/workflows/    keepalive.yml, digest.yml        tools/  serve.mjs, digest.mjs, digest-format.mjs
data/demo.json        fake data
tests/                unit tests                   tools/serve.mjs     local server
```
