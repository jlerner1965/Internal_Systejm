# Keeping it running

How the AragoCor system looks after itself, what has to be connected once,
what to do when something looks wrong, and how to get everything back.
The live system is https://aragocor.jameslerner7.workers.dev (Cloudflare
Workers, data in D1, files in R2), deployed from `main` by the **Deploy to
Cloudflare** GitHub Action.

## What runs by itself

The Worker's hourly cron (`worker/wrangler.toml`) gives each job an hour of its
own (`worker/src/morning.js`); the smoke test holds each hour to 45 database
queries, well under the Workers Paid plan's 1,000. Each job's run is recorded,
a failing one never stops the next, and Settings → Setup shows *Every nightly
job ran*. California is 7 hours behind UTC in summer, 8 in winter.

| UTC | California (summer) | What | Where to see it |
|---|---|---|---|
| 10:00, 11:00 | 3am, 4am | Nightly backup into R2, a part an hour; old copies pruned | Settings → Users & Access → Nightly backups |
| 12:00 | 5am | Website check: reads every page on the website's sitemap, scores each page and writes down what changed since the night before; copies each file its pages use (data sheets, brochures, photos, videos) into R2, 12 at a time (any other hour with files still waiting copies the next 12) | Assets → From the website; Marketing → Website history |
| 13:00 | 6am | Notifications sweep: samples waiting, quotes unanswered, invoices overdue, domains lapsing, Google Ads stopped | Settings → Notify → the log |
| 14:00 | 7am | Google Analytics pull, only with a key file and not while the Google script is sending | Marketing → Website analytics |
| 15:00 | 8am | Morning digest to each person who wants it | Settings → Notify → the log |
| 16:00 | 9am | Going-cold nudges to lead owners | Each owner's Inbox |
| 21:00 | 2pm | Notifications sweep again | Settings → Notify → the log |
| 00:00 | 5pm | Housekeeping: the error log keeps its newest 1,000 rows | Settings → Setup |
| every hour | | The sign-in counters' prune; the count of website enquiries past the hourly cap; last, the problems check, which emails "Something failed" at most once an hour | Settings → Setup |
| any hour but 10:00, 11:00 and 12:00 | | Files sent with the code (`worker/src/vault-imports.js`): the next one goes on its Assets shelf, one an hour, once only; not in an hour that copies website files either | Assets → Files |
| 16:00 | 9am | The optional heartbeat, after the going-cold nudges, only if every job of the last day ran | Your outside monitor |

Three things run outside the Worker:

- **The Google Analytics script**, every morning between 6 and 7 at
  script.google.com, as the Google account that set it up. It reads the
  website's figures and sends them in — no key file. See Marketing → Website
  analytics → the Google Analytics card.
- **The Google Ads script**, once a day inside the Google Ads account. It sends
  spend, search terms and click details, and uploads won business as offline
  conversions. See Marketing → Google Ads → the connection card.
- **The website** (aragocor-site, deployed by the Vercel project aragocor-buddy-finder). It forwards every form lead as it
  arrives, with where it came from, and its health check calls in each morning. It proves itself with a token Vercel
  signs for each request — from production only — so there is no key to copy.

On a self-hosted Express server (`server/`), all of these run every six hours
from boot. Each is once a day, or once per thing, by itself. The nightly backup
there is a copy of the database file in `DATA_DIR/backups`.

## Connect once

**Settings → Setup** in the system checks every one of these live, ticking each
as it is done and turning it amber if it stops (an email that failed, the Google
Ads or Google Analytics script gone quiet, a conversion action renamed) — start
there. Managers see the steps left in **Needs you** on the dashboard.

| What | Where | Who |
|---|---|---|
| Mail: the Resend key and the sender address. An admin's alone: whoever holds the key can read what is sent with it, sign-in links included | Settings → Notify | an admin |
| The website: nothing to copy. It proves itself with a token Vercel signs for each request — production deployments of **aragocor-buddy-finder** (team ARProject; it builds aragocor-site and serves www.aragocorminerals.com) only — and Setup ticks when its morning check comes in. Once it does, one step is left from the days of the key: delete `INTERNAL_LEADS_KEY` in Vercel → aragocor-buddy-finder → Settings → Environment Variables, from every environment, redeploy, then press **New key** on Settings → Notify. Until then any preview deployment — built from any branch — can read the old key and get in with it, and Setup says so. The key on Settings → Notify is then only for other form tools (Wix, Zapier and the like) | Settings → Setup; then Vercel and Settings → Notify, once | an admin, plus Vercel access |
| Google Analytics: the Google script — Copy the script, paste it into a new project at script.google.com, add the Google Analytics Data API under Services, run setUp. No key file: Google organisations made since May 2024 block them by default. A service-account key file still works where it is allowed, under the script on the same card (the GA4 property, 555034543, is preset) | Marketing → Website analytics | a manager, as a Google account that can see Google Analytics |
| Google Ads: the script pasted in and set to run daily. On its first run it makes the four conversion actions (secondary: reported, not bid for, until you make one primary) and turns auto-tagging on | Marketing → Google Ads → Connect Google Ads | a manager, plus Google Ads access |
| Team chat (optional): a Slack, Google Chat, Teams or Discord webhook | Settings → Notify | a manager |
| Each person: their email (for mentions, the digest, and replies to quotes they send) and the app on their phone | Their profile (their name, bottom of the menu) | everyone |
| Every demo password changed | Settings → Users & Access | an admin |

## When something looks wrong

- **"Something failed: …"**, by email (whoever ticked it on Settings →
  Notifications), at most once an hour. It names the latest server error and
  any hourly job that failed. Settings → Setup shows what is still wrong under
  *No server errors in the last 24 hours* and *Every nightly job ran*; each
  ticks again by itself once a day passes cleanly. The errors are also in
  Cloudflare → Workers & Pages → aragocor → Logs. A failed backup part: download
  a backup by hand on Settings → Users & Access until a night passes cleanly.
  *The hourly jobs have not run since …*: Cloudflare → Workers & Pages →
  aragocor → Settings → Trigger events must show the cron `0 * * * *`.
- **An outside monitor.** Give the Worker a `HEARTBEAT_URL` pointing at a check
  at Healthchecks.io, Better Stack or the like, with a period of 1 day and a
  grace of 2 hours. The system calls it at 16:00 UTC after the night's jobs,
  only when every job of the last day ran and none failed, so the monitor
  alerts when it stops hearing from the system: the jobs stopping altogether is
  the one thing "Something failed" cannot email about. Set it as a secret in
  Cloudflare (Workers & Pages → aragocor → Settings → Variables and Secrets):
  anyone who reads the address can keep the check green, so it is better kept
  out of the repository. Pair it with an uptime check on `/api/health`, which
  answers 503 when the database is down.
- **"Something failed" is too much for someone.** Untick it for that person on
  Settings → Notifications. Migration 0006 ticked it for everyone who heard
  about anything; the email is technical (a path and an error), meant for
  whoever looks after the system.
- **"Google Ads has stopped syncing"**, by email or on the Ads page. Open
  Google Ads → Tools → Bulk actions → Scripts and read the script's log. Most
  often its authorization has lapsed: open the script and press Authorize.
  Conversions from those days are still waiting and go with the next run.
  Only if the conversion actions were missing or misnamed do you need
  Script & settings → **Send the last 30 days again**. Google counts each
  conversion once, so nothing doubles.
- **Mail is not arriving.** Settings → Notify → the log shows each send and why
  one failed. The usual causes are a sender domain not verified in Resend, or a
  revoked key.
- **Website leads stopped appearing.** Open
  https://www.aragocorminerals.com/api/health and read `checks.internal`: it says
  whether the site gets through to the system. The site proves itself with a
  token Vercel signs, so there is no key to match. `out of date` means the
  system running has not been deployed since it learned to take that token:
  run **Deploy to Cloudflare** on `main` (Actions → Run workflow; until then
  the site needs `INTERNAL_LEADS_KEY` on Vercel). If it reads `refused`, the system
  refuses the site: look at `WEBSITE_OIDC_ISSUER`, `WEBSITE_OIDC_AUDIENCE` and
  `WEBSITE_OIDC_SUBJECTS` (Worker variables; the environment on a self-hosted
  server). Unset, they trust the production deployments of aragocor-buddy-finder
  in team arp-roject — a renamed team or project needs them set. The team and
  project ids are checked too (`WEBSITE_OIDC_OWNER_ID`,
  `WEBSITE_OIDC_PROJECT_IDS`); a rename keeps them, and only a move to another
  team or project needs them set. Setup turns *Website leads arrive* amber when
  the morning check has not come in for 26 hours. A preview deployment's form
  never arrives, on purpose — unless `INTERNAL_LEADS_KEY` is still set on Vercel
  for Preview, where any branch's code can read it: delete it and press **New
  key** (Setup warns until both are done). Leads from other form tools use the
  key on Settings → Notify; after **New key** there, give them the new one.
- **Google Analytics shows a failed pull, or the script has gone quiet.** With
  the Google script: open it at script.google.com → the project →
  **Executions**, and read the last run. "not added to this project" means the
  Google Analytics Data API is missing under Services; a 401 means the key was
  changed — copy the script again and paste it over the old one; a permission
  error means the Google account that ran setUp can no longer see the GA4
  property. Run setUp again after any fix (it keeps one daily run). "has not
  sent anything yet" after a restore means the script's key was left out of the
  backup — copy the script again and paste it over the old one. To move to a key
  file, **stop using the script** on the card first. With a key file: the
  service account's email (shown on the card) must be a Viewer on the GA4
  property.
- **The latest whole nightly backup is more than two days old, or a night is
  missing a part** (Setup and Users & Access warn; tonight's night shows **in
  progress** until 12:15 UTC). Take one by hand with **Download backup** right
  away. Then look at Setup's **Every nightly job ran** (it names the part that
  failed and why), and at the Worker in the Cloudflare dashboard: Workers &
  Pages → aragocor → Logs, and its triggers.
- **A deploy went wrong.** A failed or cancelled deploy rolls the Worker back
  by itself: the run's Rollback step returns to the version its Restore points
  step recorded before anything changed. If that step didn't succeed, roll
  back in the Cloudflare dashboard (Workers → aragocor → Deployments →
  Rollback). To go back further, use that same page, or a revert pull request:
  merging it deploys. The data is untouched by a deploy except migrations and
  schema additions, which only ever add, so a rolled-back Worker keeps working.
  A database restore uses the D1 Time Travel bookmark in the run's summary
  (`npx wrangler d1 time-travel restore aragocor --bookmark=…`; Time Travel
  keeps 30 days on Workers Paid). After a restore, run **Deploy to Cloudflare**
  on `main` by hand (Actions → Deploy to Cloudflare → Run workflow), so
  migrations newer than the restore point are applied again. Never re-run an
  old deploy run: it would put old code in front of the newest database.

## Getting everything back

Four layers, from quickest to most complete:

1. **D1 Time Travel.** Brings the whole database back to any minute in the last
   30 days (Workers Paid), in place. This is the answer to "something was
   deleted by mistake this morning". From `worker/`, with a Cloudflare API token:

   ```bash
   npx wrangler d1 time-travel info aragocor                  # the current bookmark
   npx wrangler d1 time-travel restore aragocor --timestamp=2026-09-28T15:00:00Z
   ```

   Everything written after that minute is lost, so note what changed since and
   redo it. Each deploy's summary also prints the bookmark from just before it.

2. **The off-site copy** (WP-8, once James has set it up: see below). Every day
   at 11:30 UTC, outside Cloudflare: the whole database as SQL (receipt photos,
   sample COAs, password hashes and the keys for outside services included, so
   keep the destination as private as the Cloudflare account), and every
   document file. This is the copy for losing the Cloudflare account, or R2.
   D1 refuses any one statement over 100 KB, and a row holding a receipt or a
   COA is longer than that as exported, so the file is first rewritten into
   statements that fit, on your own computer (Node 22.13 or later; it needs
   free disk about twice the database's size). To restore it into a new
   database (James; the wrangler commands act on the live Cloudflare account):

   ```bash
   cd worker
   npm run offsite-to-d1 -- aragocor-2026-09-28.sql.gz restore.sql
   npx wrangler d1 create aragocor-restored
   npx wrangler d1 execute aragocor-restored --remote --file=restore.sql
   npx wrangler d1 execute aragocor-restored --remote --command "SELECT name FROM d1_migrations"
   ```

   The export carries D1's own record of which migrations ran (`d1_migrations`);
   the last command shows it, and the first deploy then applies only the ones
   added since the copy was made. If that table is missing, record the ones
   that had run by then: `npm run --silent migrations:mark-applied >
   mark-applied.sql`, take out of that file any migration merged after the
   copy's date, and run it with `npx wrangler d1 execute aragocor-restored
   --remote -y --file mark-applied.sql`. The documents go back into R2 with
   `rclone copy <destination>/documents r2:aragocor-documents/documents`, with
   an R2 token that can write (the backup's own can only read). Point
   `database_id` in `worker/wrangler.toml` at the new database (a pull
   request) and deploy. Everyone's password works as before: this copy holds
   the real hashes.

   To look something up without restoring anything (one receipt, say):
   `gunzip` the day's file and open it as an ordinary SQLite database,
   `sqlite3 lookup.db < aragocor-2026-09-28.sql`.

   One thing D1's export itself loses: in a text that holds both a line break
   and the two characters `\n`, the `\n` comes back as a line break. The
   system's own fields do not mix the two.

3. **A nightly copy, or a downloaded backup.** The JSON export of every table
   but the ones listed below, made every night into R2 in two parts an hour
   apart and kept 30 days, plus the first whole night of each month for a
   year. Users & Access marks a night still missing a part once all were due
   **partial**: it could not be restored, so use the latest whole one.
   Download it there, then:

   ```bash
   cd worker
   npm run seed:sql                        # writes schema.sql (it is generated, not in git)
   node scripts/backup-to-sql.js ~/Downloads/aragocor-backup-2026-09-28.json > restore.sql
   npx wrangler d1 create aragocor-restored
   npx wrangler d1 execute aragocor-restored --remote --file=schema.sql
   npx wrangler d1 execute aragocor-restored --remote --file=restore.sql
   npm run --silent migrations:mark-applied > mark-applied.sql
   npx wrangler d1 execute aragocor-restored --remote -y --file mark-applied.sql
   ```

   The last step matters: `schema.sql` already has every migration's changes,
   so the restored database must record them as applied, or its first deploy
   replays them and fails on "duplicate column" (Rule 2 in the launch brief).
   A migration that fixes or adds data rather than adding a column (0001,
   0004 to 0008 and 0010 to 0015 today; 0002, 0003 and 0009 only add
   columns) then never runs on the restored rows: if the backup is older than
   one of them, run that file against the restored database before marking,
   the same way (each is safe to run twice). 0015, for one, holds the Q4 2026
   marketing budget and Marketing's $1,000 a month.
   Then point `database_id` in `worker/wrangler.toml` at the new database and
   deploy. The smoke test proves this round trip on every run: every table
   comes back whole and every reference holds.

   **Nobody can sign in at first.** Since 30 Sep 2026 a backup never carries a
   real password hash: every account comes back with a placeholder no password
   matches. Let one admin back in:

   ```bash
   cd worker
   npm run --silent admin-password -- <admin username> > admin.sql   # asks for the new password, not shown
   npx wrangler d1 execute aragocor-restored --remote -y --file admin.sql
   rm admin.sql
   ```

   It should report one row changed; none means no active admin has that
   username. That admin signs in and, on Users & Access, uses **Reset
   password** for everyone else. (A nightly copy from before 30 Sep 2026
   still holds the old hashes and the old inbound key; those copies age out
   within 30 days, except September's first whole night, kept a year.)

   A backup leaves out, on purpose:
   - every password hash (above);
   - the keys for outside services, the website's inbound key among them (set
     them again on their pages; the Google Analytics script is copied again from
     its card and pasted over the old one; other form tools get the new inbound
     key from Settings → Notifications);
   - receipt photos and sample COAs, which are stored inside database rows (the
     off-site copy and Time Travel have them);
   - the sign-in counters, the mail log, the error log and the job runs, and
     what the nightly pulls fill in again by themselves.

   Document files live in R2 and are not touched when the database is restored.

4. **By hand, until the off-site copy runs.** Once a month, download the latest
   whole nightly copy from Users & Access and put it in the company Google
   Drive.

On a self-hosted Express server, a backup is the database file itself. To
restore it:
1. Stop the server.
2. Put the copy at `DB_PATH` (default `server/data/aragocor.db`).
3. Start the server again.

### Setting up the off-site copy (James, once)

The workflow is `docs/launch/backup-offsite.yml`. It does not run in this
repository on purpose: this one is reachable by AI coding sessions, and the
backup's credentials must not be.

1. Create a private GitHub repository only the owners can reach (say
   `aragocor-backup`), and put the file there as
   `.github/workflows/backup-offsite.yml`.
2. Pick the destination: the company Google Drive (a shared drive, with a
   Google service account added to it as a Content manager; a service account
   has no storage of its own, so not a folder in someone's My Drive), or a
   private Backblaze B2 or S3 bucket with versioning on and a lifecycle rule
   that removes old versions after 30 days (so a copy deleted or overwritten
   by mistake can be got back for a month). Set the repository variable
   `DEST_KIND` to `gdrive` or `s3`, and for a bucket also the variable
   `DEST_S3_REGION` (e.g. `us-west-004` for B2).
3. Create the credentials, each as narrow as it can be, and add them as that
   repository's secrets (the file's header lists them):
   - a Cloudflare API token for this account only, with D1 Read and nothing
     else: `BACKUP_CF_API_TOKEN`, with `CF_ACCOUNT_ID`. D1 permissions cover
     every D1 database in the account. Cloudflare does not say whether the
     export needs more; only if the first run is refused for permission,
     raise the token to D1 Edit, which would also let whoever holds it change
     or delete the live database;
   - an R2 API token with Object Read only, on `aragocor-documents` only:
     `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`;
   - the destination's: for Google Drive, the service account's key file as
     `GDRIVE_SERVICE_ACCOUNT_JSON` and the shared drive's id (the last part of
     its address) as `GDRIVE_SHARED_DRIVE_ID`; for a bucket,
     `DEST_S3_ENDPOINT`, `DEST_S3_BUCKET`, `DEST_S3_ACCESS_KEY_ID` and
     `DEST_S3_SECRET_ACCESS_KEY`, a key for that bucket only.
4. Run it once by hand (Actions → Off-site backup → Run workflow), and check
   that `aragocor-backups/d1/` holds today's `.sql.gz` and that
   `aragocor-backups/documents/` has the files.
5. From then on it runs every day at 11:30 UTC. GitHub emails a failed
   scheduled run to whoever last changed the schedule (the cron line) in the
   workflow file.

## Where things are

- `docs/HOSTING.md`: hosting options.
- `worker/DEPLOY.md`: the Cloudflare deployment in detail.
- `README.md`: every module, and how it works.
- The in-app **Help & guides**: the same for the team, page by page.
