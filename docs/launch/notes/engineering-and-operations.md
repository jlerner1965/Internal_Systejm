# AragoCor internal system: engineering health and launch-operations audit

Repo: `jlerner1965/internal_systejm` at commit `2fe80dc` (2026-09-29, shallow clone with no history). Audit date: 2026-09-29. Google Ads goes live by 2026-10-15.

## Method and limits of this audit

- **Read only.** Nothing in the repo was changed. All scratch work was done in a copy under the scratchpad.
- **Dependencies could not be installed.** npm install is blocked here: the registry returns 403, and so do jsDelivr, unpkg and esm.sh. Because of that I did not run the Worker smoke test, the 26 server test files or the client test. I read them instead.
- **What I did run.** In a scratch copy (Node 22.22, `node:sqlite`, no hono needed):
  - `worker/scripts/make-seed-sql.js`. It generated `schema.sql` with 61 `CREATE TABLE` statements and a demo seed of 319 rows.
  - A simulation of `wipe.sql` with foreign keys on, as D1 enforces them.
  - A load experiment. It called the Worker's own `leads.js`, `morning.js` and `backups.js` through a D1 shim with the same shape as `worker/test/smoke.mjs`.
  - `EXPLAIN QUERY PLAN` on the main list queries.
  - Node timing runs as rough stand-ins for Worker CPU. These are not workerd numbers. For calibration: PBKDF2 at 40,000 iterations takes about 27 ms on this machine, yet the deploy's login probe shows Cloudflare runs it inside the Free budget. So divide the timings below by roughly 1 to 3.
- **The live system was out of reach.** The proxy returned 403 for `*.workers.dev`. The Cloudflare dashboard state, the GitHub Actions history and the Vercel settings are therefore **Unverified** wherever they come up.
- Cloudflare limits were checked against current docs on 2026-09-29. See the reference table at the end.

---

## Findings (most severe first)

### ENG-1 No automatic copy of the data outside the Cloudflare account; receipts and COAs are in no backup at all; R2 document files exist once
- Severity: **Blocker**
- Evidence:
  - `worker/src/backups.js:46`: `NOT_IN_BACKUP = ['attachments', 'sample_documents', …]`. Lines 34–36 say why: "These hold file bytes inside the row (receipt photos, sample COAs)… Time Travel covers them."
  - `docs/OPERATIONS.md:152-154`: "Receipt photos and sample COAs are stored inside database rows and are covered by Time Travel."
  - D1 Time Travel keeps **7 days** on Free (https://developers.cloudflare.com/d1/platform/limits/).
  - Nightly copies go to `backups/` in the same R2 bucket as the documents (`backups.js:69,83`), in the same account.
  - The only off-site copy is manual: `docs/OPERATIONS.md:156-158`, "Once a month, download the latest nightly copy and put it in the company Google Drive."
  - R2 document bytes (issued PDFs, uploaded COAs, signed contracts) are never copied. The JSON export carries only the index: `DEPLOY.md:222-224`, `backups.js:18-20`.
  - `docs/HOSTING.md:165` cites a 7-year retention expectation for expense records.
- What goes wrong:
  - A receipt deleted or overwritten by mistake, a bad patch, or a bad restore that nobody notices for 8 days means the receipt photos and COAs are gone for good. No backup ever had them.
  - Losing or locking the Cloudflare account takes everything with it: the database, every nightly copy and every contract and COA file. That could come from a compromised or locked-out login, a leaked deploy token (it has R2 write, ENG-18), a mistaken bucket delete, or the account owner being unavailable. The only thing left would be whatever monthly JSON someone remembered to put in Drive, and that has no receipts and no files.
- Fix:
  1. Add a scheduled GitHub Actions job, nightly around 11:30 UTC. It should run `npx wrangler d1 export aragocor --remote --output=aragocor-$(date +%F).sql`, which includes the BLOB tables and does not depend on Worker CPU. Note that "a running export will block other database requests" (https://developers.cloudflare.com/d1/best-practices/import-export-data/), which is seconds at this size, so run it at night. The same job should `rclone sync` the R2 `documents/` prefix over R2's S3 API with a read-only token. Push both to storage the company owns outside Cloudflare, such as the company Google Drive through a service account or a B2/S3 bucket with object lock. Do not store them as artifacts in the personal repo.
  2. Move `attachments` and `sample_documents` bytes to R2, as README follow-up 1 (`README.md:555-561`) plans. They then join the file sync, and D1 stays small (see ENG-3 on the 500 MB cap).
  3. After ENG-10's key change, add an R2 bucket lock on `documents/` (https://developers.cloudflare.com/r2/buckets/bucket-locks/).
  4. Move to Workers Paid (ENG-3), which gives 30 days of Time Travel.
- Effort: M

### ENG-2 Nobody is told when a request fails, a cron job fails, or the lead feed breaks
- Severity: **High** (it becomes a Blocker if the website keeps no copy of a lead it failed to forward, which is Unverified because that code lives in the aragocor-site repo)
- Evidence:
  - `worker/src/index.js:139-143`: the only handler for unexpected errors is `console.error(err); return c.json({ error: 'Internal server error' }, 500)`. The whole Worker has 8 `console.*` calls.
  - `index.js:152`: the cron runs `ctx.waitUntil(runWithEnv(env, () => morningJob(...)))`. `morning.js:15-21` has no try/catch and writes no record of a run.
  - `worker/wrangler.toml` has no `[observability]` block. Cloudflare says `enabled` "Defaults to `true` for all new Workers" (https://developers.cloudflare.com/workers/wrangler/configuration/), but the repo does not pin it. On Free, logs keep 3 days at 200,000 events a day, and nothing alerts on them (https://developers.cloudflare.com/workers/observability/logs/workers-logs/).
  - `index.js:87`: `/api/health` returns `{ ok: true }` without touching D1 or R2.
  - The repo has no uptime monitor or heartbeat of any kind.
  - The Setup page is only a pull view. `setup.js:94` turns *Website leads arrive* amber only after the website's morning check has been missing for **50 hours**, and only for whoever opens the page.
- What goes wrong: once Ads are live, the Worker could start failing lead POSTs. Causes include a D1 daily cap (ENG-3), a Free-plan CPU overrun (error 1102), or a schema mismatch after a deploy (ENG-5). Nothing emails anyone. Leads the ads paid for disappear for up to two days before Setup turns amber, and even then only if a manager looks. A failed nightly backup part, sweep, digest or going-cold run leaves no trace. The 3-day log retention means that by the time someone asks why the digest didn't arrive last Friday, the evidence is gone.
- Fix:
  1. Pin `[observability] enabled = true`, `head_sampling_rate = 1` in `wrangler.toml`.
  2. Make `/api/health` run `SELECT 1` on D1 (optionally `VAULT.head`).
  3. Point a free external uptime monitor at the system's `/api/health` and at `https://www.aragocorminerals.com/api/health` (`checks.internal`). Alert James and one company admin.
  4. In `app.onError`, insert (route, status, message, time) into a small `error_log` table and raise an admin notification at most once an hour. Show "N server errors in 24 h" on Setup.
  5. Wrap each job in `morningJob` in try/catch and write a `job_runs` row (job, ok, message). Ping a heartbeat URL on success so a missed run alerts.
  6. Confirm in the website repo that a failed forward is stored or emailed, not dropped.
- Effort: M

### ENG-3 Free-plan hard caps can take the whole system down, lead intake included, for the rest of the UTC day; the CPU cap already limits uploads. Workers Paid costs $5 a month
- Severity: **High**
- Evidence (Cloudflare docs, 2026-09-29):
  - Free allows **100,000 requests a day per account**, reset at 00:00 UTC. Past that, Cloudflare returns **Error 1027** (https://developers.cloudflare.com/workers/platform/limits/). For `run_worker_first` paths such as this app's `/api/*` (`wrangler.toml:13`), requests over the Free limit get **429**; static pages still load (https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
  - D1 Free allows **5 million rows read and 100,000 rows written a day**. Past that, "you will not be able to run queries against D1" until 00:00 UTC (https://developers.cloudflare.com/d1/platform/pricing/).
  - CPU is capped at **10 ms per request and per cron run**, with "some built-in flexibility" for infrequent overruns (limits page).
  - D1 databases are capped at **500 MB** each (https://developers.cloudflare.com/d1/platform/limits/).
  - Measured here (Node, divide by about 1–3 for Cloudflare):
    - A vault upload goes through `routes/documents.js:40-53`: `atob`, then a byte-by-byte loop. It costs about **5 ms at 1 MB, 29 ms at 5 MB and 123 ms at 25 MB** of CPU. A 25 MB file keeps about **117 MB live**, against the **128 MB** isolate limit that applies on every plan.
    - The company list (`leads.js:82-85`) costs about **8 ms at 500 companies, 18 ms at 1,000 and 34 ms at 2,000** of Worker-side CPU, with a 1.4 MB response at 2,000.
  - `README.md:565-566` still advertises uploads of up to 25 MB.
  - `notify.js:222-225`: `MAX_PER_SWEEP = 12`, "each one raised costs three" queries.
  - Receipts are stored as BLOBs of up to 800 KB in D1 (`routes/attachments.js:16`).
- What goes wrong:
  - When an account-wide daily cap is hit, every API call fails until 5pm Pacific. Leads from the website are refused. The trigger could be a bot hammering `/api/auth/login` or `/api/inbound/lead` (about 1.2 requests a second for a day is enough), D1 rows-read growth (ENG-8), or another Worker in the same account. Whether the account hosts other projects is Unverified; the comment at `index.js:60` mentions "other sites under the same workers.dev account".
  - A 5–20 MB presentation or contract scan uploaded to the vault likely fails with 1102 on Free. Near 25 MB it fails on memory on any plan.
  - Notifications back up 12 per sweep, and the sweep runs twice a day.
- Fix:
  - **Move to Workers Paid ($5 a month minimum; https://developers.cloudflare.com/workers/platform/pricing/).** At this usage the bill stays $5. That covers 10M requests and 30M CPU-ms a month, D1's 25B rows read, 50M rows written and 5 GB, and Workers Logs' 20M events. R2 stays in its free tier: 10 GB, 1M Class A, 10M Class B, free egress (https://developers.cloudflare.com/r2/pricing/).
  - What Paid adds:
    - No daily request or D1 caps, so abuse costs pennies instead of causing an outage.
    - 30 s of CPU by default, and up to 15 minutes for hourly cron.
    - 1,000 D1 queries per request instead of 50.
    - 30-day Time Travel.
    - 7-day logs.
    - PBKDF2 can rise from 40,000 to 100,000, which workerd refuses to exceed on any plan (`Pbkdf2 failed: iteration counts above 100000 are not supported`, https://github.com/payloadcms/payload/issues/18274; this is community evidence, not a Cloudflare doc).
  - Then:
    - Raise `MAX_PER_SWEEP`.
    - Keep the query-budget discipline; it is good.
    - Replace base64-in-JSON uploads with a direct or streamed R2 upload, which Paid does not fix because of the memory limit.
    - With a custom domain (ENG-14), add a WAF rate-limit rule on `/api/auth/login` and `/api/inbound/*`.
- Effort: S (the plan change), M (the upload path)

### ENG-4 The deploy action deploys any branch, runs no tests, and hides schema failures; D1 changes before the build
- Severity: **High**
- Evidence:
  - `.github/workflows/deploy-cloudflare.yml:3-4` is `on: workflow_dispatch` with no branch filter and no `if: github.ref == 'refs/heads/main'`. `:55` uses `actions/checkout@v4`, which checks out the dispatched ref, and the workflow file itself also comes from that ref.
  - No step runs `npm test`, and no workflow has a `pull_request` trigger (only two workflows exist).
  - `:120-124`: `if npx wrangler d1 execute … --file schema.sql; then … else echo "schema step skipped — token lacks D1 permission and the schema is already in place"`. So any failure is swallowed and the deploy continues (`DEPLOY.md:132-134` admits "then the tables are not there yet").
  - Schema, seed and patch steps (`:112-196`) run before "Build client" (`:198-199`).
  - `docs/OPERATIONS.md:6` says "deployed from `main`", but nothing enforces it.
  - AI sessions push `claude/*` branches (the merge commit came from `claude/charming-pascal-362882`).
- What goes wrong:
  - Picking a feature branch in the "Use workflow from" menu deploys unreviewed code, its schema and its `live.sql` against production data.
  - A new table whose `CREATE` fails is reported as "skipped", and the new code ships and returns 500.
  - A Vite build error leaves D1 already patched while the old code keeps running.
  - The 140 KB smoke test protects nothing unless someone remembers to run it.
- Fix:
  - Add a first step that fails unless `github.ref == 'refs/heads/main'`. Environments with a deployment-branch rule and environment-scoped secrets need GitHub Pro or Team for private repos (https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments).
  - Add a `test` job with `npm ci` and `npm test` in worker, client and server, and make deploy `needs: test`. Add the same test job on `pull_request`.
  - Delete the `else` branch so a schema failure fails the run.
  - Reorder to: install → test → build → D1 → deploy → verify.
- Effort: S–M

### ENG-5 Changes to existing tables never reach D1 automatically; `patches/live.sql` re-runs on every deploy and the docs say it's empty
- Severity: **High**
- Evidence:
  - The D1 schema is `server/src/schema.js` `SCHEMA` (61 × `CREATE TABLE IF NOT EXISTS`, no `ALTER`), written out by `make-seed-sql.js:102` and applied every deploy.
  - Column and CHECK changes exist only in Express's boot-time `migrate()` (`server/src/schema.js:992-1200`). For D1 they must be hand-written into `worker/patches/live.sql` and "empty the file in a follow-up commit once applied" (`DEPLOY.md:121-126`).
  - That file is applied every deploy (`deploy-cloudflare.yml:186-196`) and currently holds two statements dated 2026-09-28: `UPDATE expenses SET status = 'approved' WHERE status = 'pending';` and an `INSERT … ON CONFLICT DO NOTHING` (`patches/live.sql:1-6`).
  - Meanwhile `DEPLOY.md:156` says "`patches/live.sql` is empty and stays that way".
  - No table records which patches ran.
  - The smoke test builds a **fresh** database from `schema.sql` (`smoke.mjs:21-24`), so it never sees the live shape.
- What goes wrong: marketing asks for a new lead source such as "LinkedIn". A session edits `lead_details.source CHECK (…)` (`schema.js:686`) and `LEAD_SOURCES`. Tests pass on the fresh schema and the deploy is green. But `CREATE TABLE IF NOT EXISTS` leaves the live CHECK unchanged, so every save with the new source returns 500 in production. The same goes for any new column. Separately, a non-idempotent patch left in `live.sql`, or re-applied by re-running an old run (ENG-15), gets applied twice.
- Fix:
  - Adopt D1 migrations (https://developers.cloudflare.com/d1/reference/migrations/): set `migrations_dir` on the D1 binding. Take a baseline migration from `wrangler d1 export aragocor --remote --no-data`. Run `wrangler d1 migrations apply aragocor --remote` in the workflow; applied files are recorded in `d1_migrations` and never re-run. Retire `live.sql`.
  - Build the smoke test's database from the migrations.
  - Add a drift check in the workflow that compares the live `sqlite_master` with a fresh build and fails on a mismatch.
- Effort: M

### ENG-6 Seed modes: default `demo` fills an empty DB with fake data; `real` would now fail partway and prints passwords into logs
- Severity: **High**
- Evidence:
  - `deploy-cloudflare.yml:8-13`: `default: demo`, and the options include `real`.
  - `:169-181`: if the users count is `0`, the run loads `seed-demo.sql`, randomizes passwords and prints them to the log and step summary.
  - `:144-159`: `real` runs `wipe.sql` and then prints "new login credentials" to `$GITHUB_STEP_SUMMARY` and the log.
  - `worker/wipe.sql` deletes 36 tables but misses 25, including `comments`, `tasks`, `settings`, `attachments`, `asset_files`, `connection_keys` and `inbox_items`. D1 enforces foreign keys (https://developers.cloudflare.com/d1/sql-api/foreign-keys/).
  - **Simulated:** on the current schema, one `settings` row written by a user (as Settings → Notify does) makes `wipe.sql` fail at `DELETE FROM users;` with "FOREIGN KEY constraint failed". An `asset_files` row makes it fail earlier, at `DELETE FROM documents`.
  - `wipe.sql:3` and `:145` promise "30 days" of Time Travel; Free has 7.
  - `DEPLOY.md:102-104`: "Run 12's log still holds the go-live passwords."
- What goes wrong:
  - During the ENG-10 restore, if someone points `database_id` at the new empty database and deploys before loading `restore.sql`, the default run fills it with demo customers and invoices. The restore then collides on primary keys.
  - Someone who types WIPE today gets a run that fails partway. Whether the preceding DELETEs are kept depends on whether the file is applied atomically. `DEPLOY.md:162` reports run 19 was; Cloudflare's docs don't say.
  - Old document IDs get reused, which overwrites R2 objects (ENG-10).
  - Every credential printed stays readable to anyone with repo read access for the life of the run.
- Fix:
  - Remove `real` and `demo` from the production workflow; go-live is done. Default to skip, or drop the seed step entirely. Keep demo seeding for local development or a separate D1.
  - Never print credentials.
  - Delete run 12, and any demo-seed runs. Confirm all six passwords have been changed; Setup's manual "passwords" tick records this. Unverified.
- Effort: S

### ENG-7 Ownership and bus factor: everything that keeps the system alive sits with one person's accounts
- Severity: **High**
- Evidence:
  - Everything is reached at `aragocor.jameslerner7.workers.dev` (`wrangler.toml:44`). The subdomain is James's, even though `wrangler.toml:18` says "the AragoCor Cloudflare account". Who the account's super-admins are, and whose card backs R2 (`DEPLOY.md:27`), is Unverified.
  - The repo is under the personal GitHub account `jlerner1965`, the commit author is `jameslerner7@…`, and it holds the Cloudflare token as repo secrets.
  - Website trust is pinned to Vercel team `arp-roject` ("ARProject") and specific team and project IDs (`worker/src/website-token.js:16-22`).
  - The GA script runs "as the Google account that set it up" (`OPERATIONS.md:27-30`).
  - The Resend account, and the registrar and DNS for aragocorminerals.com, are Unverified.
  - Deploys and restores are documented for "Claude"/James (`HOSTING.md:48`).
- What goes wrong: if James is unavailable, the company can still use the app and download JSON backups as admin. It cannot deploy a fix, rotate the Cloudflare token, restore through Time Travel, reach its R2 files in bulk, or keep the GA script running. Moving the website to a company Vercel team without first setting `WEBSITE_OIDC_*` makes the system refuse every lead (`OPERATIONS.md:79-84`). Moving to a company Cloudflare account changes the `jameslerner7` URL that is baked into the Ads and GA scripts and the website (ENG-14).
- Fix (to take it over):
  1. Create a company GitHub org (Team plan: environments and rules on private repos), transfer the repo (fix the name typo at the same time) and re-create the secrets.
  2. Get a company-owned Cloudflare account with two Super Administrators (an executive plus James) and a company card. Do the custom domain first (ENG-14) so a later account move doesn't change the URL. Moving D1 means export and import; moving R2 means an rclone copy.
  3. Make sure the Vercel team has a company owner.
  4. Run the GA and Ads scripts under a company Google account.
  5. Put the Resend account and the domain registrar and DNS under company logins, recorded in Assets → Domains.
  6. Have a second person do one deploy and one Time Travel restore, with the break-glass credentials kept in a company password manager.
- Effort: M (mostly admin work)

### ENG-8 List queries scan whole tables once per row, so D1 reads grow quadratically; lists aren't paginated; a dashboard load pulls about 25 lists
- Severity: **Medium**
- Evidence:
  - `EXPLAIN QUERY PLAN`, run here:
    - `GET /api/customers` (`leads.js:19-40`) does `SCAN i`, all invoices once per company, and `SCAN cv`, all documents once per open quote.
    - `GET /api/documents` (`documents.js:69-97`) does `SCAN c`, all documents once per document.
    - `GET /api/invoices` (`routes/invoices.js:9-12,22`) does `SCAN ii` and `SCAN p`, all line items and payments once per invoice.
  - No index exists on `invoices(customer_id)`, `documents(source_document_id)`, `invoice_items(invoice_id)` or `payments(invoice_id)`. With those 4 indexes added, only the outer scans remain (verified).
  - D1 bills rows **scanned** (pricing page).
  - None of these lists has a LIMIT. `samples`, `expenses` and `tasks` cut off silently at `LIMIT 500` (`routes/samples.js:156`, `routes/expenses.js:45`, `routes/tasks.js:45`).
  - `pages/Dashboard.jsx:76-84` makes 9 calls, `components/NeedsYou.jsx:46-67` makes 14, plus one `/documents/:id` per pending document. `/customers`, `/documents?type=quote`, `/marketing/web-reports` and `/marketing/ad-results` are each fetched twice.
- What goes wrong: take an estimate at about 1,000 companies, 300 invoices (1,000 line items), 600 documents and 100 open quotes.
  - `/customers` reads about 360k rows (1,000 × 300 plus 100 × 600), and the dashboard calls it twice.
  - `/documents?type=quote` reads about 120k per call, also called twice.
  - `/invoices` reads about 390k (300 × 1,300).
  - So one manager's dashboard load reads about 1.3M rows. About four loads a day exhaust the Free 5M rows-a-day cap, and D1, lead intake included, stops until 00:00 UTC.
  - Well before those volumes, the company list passes the 10 ms CPU budget (ENG-3).
- Fix:
  - Add the 4 `CREATE INDEX IF NOT EXISTS` lines to `SCHEMA`; the existing schema step applies them.
  - Paginate `/customers` and `/documents`, or return lean rows.
  - Serve Needs you from a single `GET /api/needs-you` instead of 14 whole-list fetches.
  - Show "first 500 of N" where lists are capped.
- Effort: S (indexes), M (the rest)

### ENG-9 A partial nightly backup counts as a good one, and both backup paths share the Worker's CPU ceiling
- Severity: **Medium**
- Evidence:
  - `worker/src/setup.js:267`: `latestBackup: stored[0]?.day` checks only the newest day and ignores `complete`. `setup.js:170-176` then shows "done".
  - `pages/Users.jsx:203` shows a "partial" badge, but the stale-backup banner (`:191`) also checks only the date.
  - The export is `SELECT *` over 30 and then 20 tables, JSON-stringified inside the Worker (`backups.js:51-60,78-90`). The in-app "Download backup" uses the same `dumpPart`.
  - In the load run with 2,000 companies and 10k activities, part 2 took about 32 ms of CPU (it includes SQLite time) and produced 1.8 MB.
  - Cron runs are not retried.
- What goes wrong: as `customer_activities`, comments and ads tables grow, part 2 starts failing with 1102 on Free. Every night then holds only part 1, and Setup keeps saying "A backup is made every night". The manual download then fails the same way at the moment someone needs it.
- Fix:
  - Use the newest *complete* day in the Setup check and the banner.
  - Record job outcomes (ENG-2).
  - Treat the CI `d1 export` from ENG-1 as the main backup and the in-Worker JSON as a convenience.
- Effort: S

### ENG-10 The restore runbook skips a step, has never been drilled on D1, and a restore can overwrite R2 files
- Severity: **Medium**
- Evidence:
  - `docs/OPERATIONS.md:134-137` runs `--file=schema.sql`, but `worker/schema.sql` is gitignored (`.gitignore:9`) and has to be generated first with `node scripts/make-seed-sql.js` (Node ≥22.5). The runbook doesn't say so.
  - "The smoke test proves this round trip on every run" (`OPERATIONS.md:141-142`) is true only for an in-memory `node:sqlite` round trip (`smoke.mjs:1986-2003`), and that test runs only when someone runs it (ENG-4). No D1 restore drill is recorded.
  - Time Travel "overwrites the database in place" and returns an undo bookmark (https://developers.cloudflare.com/d1/reference/time-travel/).
  - R2 keys are `documents/${documentId}/v${version}` (`vault-store.js:26-28`), and "keys are never reused" (`:7-8`). But a restore rolls `sqlite_sequence` back too, so document IDs are handed out again.
- What goes wrong:
  - Under pressure, the documented restore fails at "file not found".
  - After a Time Travel restore, the next new document reuses an ID from the lost period and silently overwrites that period's orphaned R2 file. With a bucket lock (ENG-1), the upload would fail instead.
  - Receipts and COAs are never restored from JSON (ENG-1).
- Fix:
  - Add the generate step to the runbook, or use migrations (ENG-5).
  - Make R2 keys unique, for example `documents/{id}/v{n}-{random}.{ext}`, with the key already stored in `document_files.r2_key`.
  - Run a drill now and then quarterly: restore last night's copy into `aragocor-drill`, compare row counts, open a few documents, and note how long it took.
- Effort: S (doc and keys), M (drill)

### ENG-11 Two backends kept identical by hand; the production build depends on the one that isn't deployed
- Severity: **Medium**
- Evidence:
  - Size: `server/src` is 557 KB and `worker/src` is 451 KB.
  - Routes: both backends expose the same 202 routes. The only difference is the numeric-parameter syntax.
  - After normalizing async/await and import syntax, the business modules are nearly identical: `leads.js` 92%, `ads.js` 92%, `hub.js` 91%, `notify.js` 90%, `ga4.js` 89%, `setup.js` 87%, `xlsx.js` 99%. I found no semantic drift today.
  - The Worker **depends on `server/`**:
    - schema and seed come from `server/src/schema.js` and `seed.js` (`worker/scripts/make-seed-sql.js:17-30`);
    - `worker/src/brand.js:8`, `doc-numbering.js:8` and `routes/documents.js:6` import `server/src/*.json`.
  - There is no evidence in the repo that Express runs anywhere, but `render.yaml`, `Dockerfile`, `docker-compose*.yml` and `deploy/setup-server.sh` are live instructions (`HOSTING.md`). Their default `SEED_DEMO=1` creates `admin/admin123` and the other demo logins (`server/src/index.js:6-8`).
  - The 6,513 lines of server tests exercise Express, not production.
- What goes wrong: every feature costs two implementations and two test suites. The first fix made under pressure only on the Worker side starts drift that no test catches, because each suite tests only its own copy. An Express copy started from the docs would be a second, diverging database, with demo passwords if exposed; whether one exists is Unverified.
- Fix: make the Worker the only runtime.
  - Move the schema to D1 migrations (ENG-5) and the JSON configs into `shared/`.
  - Port the server tests that matter to the Worker, using the smoke shim or `@cloudflare/vitest-pool-workers` with real workerd and local D1: the sample rules, document numbering, the OIDC verifier, the Ads and GA script tests, and notify.
  - Then delete `server/`, `Dockerfile`, `docker-compose*`, `render.yaml`, `deploy/` and HOSTING.md options 1–3 and A–C.
  - In the meantime, mark `server/` "not deployed, do not add features".
- Effort: L (S for the freeze)

### ENG-12 Version URLs are on, public, and wired to production data
- Severity: **Medium** (whether old versions are still reachable is Unverified)
- Evidence:
  - `wrangler.toml` sets neither `preview_urls` nor `workers_dev`, and `workers_dev` defaults to true.
  - Cloudflare: "If `workers_dev` is enabled, Version URLs are enabled by default". A Version URL "uses that Worker version's existing configuration and resources", meaning the same D1, R2 and secrets. "When enabled, Version URLs are publicly available" (https://developers.cloudflare.com/workers/configuration/previews/).
  - `DEPLOY.md:179-196` publishes past version IDs (`a4988952…`, `20325ba5…`, …), and the URL prefix is the first 8 characters of a version ID.
- What goes wrong: if old versions stay reachable, `https://a4988952-aragocor.jameslerner7.workers.dev` would serve the 2 Sept code against live data. That includes code from before the D1-backed sign-in back-off, which `DEPLOY.md:198-200` and `:226-230` describe as a per-instance counter that reset. The fixes made since then would not protect those URLs.
- Fix: set `preview_urls = false` and an explicit `workers_dev = true` in `wrangler.toml`, redeploy, and check that an old prefix no longer answers.
- Effort: S

### ENG-13 The docs contradict the code in ways that matter when things go wrong
- Severity: **Medium**
- Evidence:
  - **Time Travel.** "30-day" appears in `DEPLOY.md:8,97,163,172`, `HOSTING.md:39-40`, `wipe.sql:3` and `deploy-cloudflare.yml:145`. Free has 7 days. `OPERATIONS.md:115` and `backups.js:9` have it right.
  - **Free plan claims.** `DEPLOY.md:6` and `HOSTING.md:39` say "no credit card", but R2 needs one (`DEPLOY.md:27`). `HOSTING.md:51-52` says "5 GB database"; the per-database cap is 500 MB.
  - **live.sql.** `DEPLOY.md:156` says it is empty. It isn't (ENG-5).
  - **Table count.** "39 tables after" (`DEPLOY.md:198-200`) against 61 in the schema. `README.md:501` says "(20 tables)".
  - **Approvals.** Retired approvals still described:
    - `README.md:6-8` ("implementing the Expense Authorization & Approval Policy v1.0"), `:504` ("approval matrix (v1.1)"), `:542` (`/submit /approve /reject`; there are no approve or reject expense routes in `worker/src/routes/expenses.js`);
    - `docs/LAUNCH.md:45-52` ("over $2,500 lands in the capital tier… escalated");
    - `docs/EXPLAINER.md:5-8,18-27`;
    - in-app Help `client/src/help.js:209` says invoice PDFs are "approved on the same tiers as an expense", while the code gates only data sheets (`APPROVAL_GATED = ['tds']`, `documents.js:27`); also `:273`.
  - **Sample pulls.** `README.md:87` says "a sample pull no longer moves stock" (the code agrees, `services.js:1094-1097`). `README.md:290-291` says "deducts stock through a movement tagged `sample`".
  - **Passwords.** `README.md:521-522` says "passwords hashed with scrypt"; production uses PBKDF2 at 40k (`auth.js:9`).
  - **Deploy source.** `OPERATIONS.md:6` says "deployed from `main`" (ENG-4).
  - **Restore.** The schema step is missing from the restore steps (ENG-10).
- What goes wrong: someone planning a recovery on day 10 believes a restore point still exists. The team reads an approval rule in Help that the system no longer enforces. A future AI session builds on README claims that are no longer true.
- Fix:
  - Fix the Time Travel, live.sql and restore lines first, since those are what an operator acts on.
  - Replace the approval wording in LAUNCH.md, EXPLAINER.md, README.md and help.js.
  - Move history such as "Applied so far" out of DEPLOY.md into a changelog.
- Effort: S–M

### ENG-14 The system address is baked into scripts, the website and docs; a custom domain needs a careful move
- Severity: **Medium**
- Evidence:
  - `APP_URL = "https://aragocor.jameslerner7.workers.dev"` (`wrangler.toml:44`), used for mail links (`notify.js:67-68`).
  - The Ads and GA scripts embed `window.location.origin` at copy time (`components/AdsLoop.jsx:27`, `pages/Website.jsx:34`, then `SYSTEM_URL` in `adsScript.js:34` and `analyticsScript.js:34`). So do Assets "Copy link" (`pages/Assets.jsx:323`), the website's forwarding target (in the aragocor-site repo; the variable name is Unverified) and `deploy-cloudflare.yml:233-235`.
  - The docs name the URL in `README.md:10`, `OPERATIONS.md:5`, `HOSTING.md:4`, `LAUNCH.md:47`, `EXPLAINER.md:5` and `docs/make-plan.js:121,379,389`.
  - A Worker Custom Domain needs "an active Cloudflare zone" that you own (https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). aragocorminerals.com is served by Vercel. Where its DNS lives is Unverified; the sibling domains are on Cloudflare.
  - OIDC is **not** affected: the audience is the Vercel team (`https://vercel.com/arp-roject`, `website-token.js:18`), not the system's address.
  - The session cookie is host-only `token=…; SameSite=Lax; Secure` (`auth.js:110`).
- What goes wrong:
  - Flipping the domain in one step breaks the lead feed until the website is redeployed, and breaks the Ads and GA syncs until both scripts are re-pasted from the new address.
  - Everyone is signed out, and PWA installs keep opening the old host.
  - The Verify step's `workers.dev` grep breaks once `workers_dev` is off.
  - Staying on workers.dev instead ties the URL to James's account forever (ENG-7).
- Fix: follow the checklist at the end. Keep workers.dev serving for 30–60 days. Consider renaming the cookie `__Host-token` so sibling subdomains such as `www` can't plant a cookie with the same name.
- Effort: M

### ENG-15 The documented rollback re-runs old deploys, which re-applies their patches; there is no automatic rollback
- Severity: **Low**
- Evidence:
  - `OPERATIONS.md:106-108`: "Re-run the last good Deploy to Cloudflare run… The data is untouched by a deploy, except schema additions."
  - A GitHub re-run uses "the same `GITHUB_SHA`" and is allowed up to 30 days later (https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs). It therefore re-runs that commit's `live.sql` and seed step.
  - `Verify live` (`deploy-cloudflare.yml:230-257`) fails the job but leaves the bad version serving.
  - Cloudflare's own rollback is instant, covers the last 100 versions and leaves D1 and R2 untouched (https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/).
- What goes wrong: a "roll back" re-applies a data patch a second time, and a failed verification leaves users on the broken version.
- Fix:
  - Document `npx wrangler rollback <version-id>` and the dashboard's Deployments → Rollback. `DEPLOY.md` already records version IDs, which is good.
  - Capture the previous version ID before deploy and run `wrangler rollback` automatically if Verify fails.
  - Warn against re-running old runs.
- Effort: S

### ENG-16 Client: every page loads eagerly, polling continues in hidden tabs, and there are extra requests
- Severity: **Low**
- Evidence:
  - `client/src/App.jsx:4-32` statically imports all 29 pages, about 0.7 MB of page and component source. The last recorded main bundle was about 327 KB (`docs/document-system-integration.md:291`); today's size is Unverified because nothing could be built.
  - `@react-pdf/renderer` **is** lazy-loaded, which is good (`pages/Invoices.jsx:9-11`, `Quotes.jsx:16`, `Documents.jsx:23-25`).
  - `components/Layout.jsx:77-86` polls `/inbox/count` every 60 s and on every route change, even in hidden tabs. It is the only `setInterval`.
  - Needs you fetches `/documents/:id` once per pending document (`NeedsYou.jsx:65-67`).
  - The dashboard route still runs retired queries (pending and escalated expenses, `routes/dashboard.js:37-51`), one after another.
- What goes wrong: logins get slower as pages are added. Background tabs spend requests and D1 queries all day. That matters for ENG-3's daily cap only at the margin.
- Fix:
  - Load each route with `React.lazy`.
  - Skip polling while `document.hidden`.
  - Serve Needs you from the server (ENG-8).
  - Drop the retired dashboard stats and run the remaining queries with `Promise.all`.
- Effort: M

### ENG-17 Dependencies and toolchain
- Severity: **Low**
- Evidence:
  - Locked versions: hono `^4.6.14` → 4.13.4, wrangler `^4.0.0` → 4.125.0, vite `^5.4.11` → **5.4.21**, @vitejs/plugin-react 4.7.0, react 18.3.1, react-router-dom 6.30.6, @react-pdf/renderer 4.9.0, express `^4.21.2` → 4.22.2. All lockfiles are v3.
  - **Vite 5 is unsupported.** The latest is 8.3; security fixes go only to 6.4, 7.3 and 8.x (https://vite.dev/releases). The risk is limited to the build and dev server.
  - `compatibility_date = "2025-06-01"` (`wrangler.toml:6`) is 16 months old but not end-of-life.
  - CI uses `npm install`, not `npm ci` (`deploy-cloudflare.yml:61-64`).
  - `actions/checkout@v4` and `setup-node@v4` declare Node 20. GitHub removed Node 20 from runners on 2026-09-23 and runs such actions on Node 24 (https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/). The 2026-09-27 runs worked, per `DEPLOY.md:181-196`.
  - CI uses Node 22, which leaves support in April 2027. `server` and the root require `>=22.5` for `node:sqlite`, which is still experimental. `worker/package.json` has no `engines`, yet wrangler 4.125 needs Node ≥22.
  - `docs/make-plan.js:1-4` requires `docx`, which no `package.json` declares (LAUNCH.md step 7 would fail).
- Fix:
  - Upgrade to Vite 7 or 8 with plugin-react 5.
  - Use `npm ci`.
  - Bump the actions to their Node 24 majors.
  - Add `engines` to the worker package.
  - Plan the move to Node 24 before April 2027.
  - Bump the compatibility date alongside a test run.
  - Schedule React 19 later.
- Effort: S–M

### ENG-18 CI credentials are broad and every branch can use them
- Severity: **Low**
- Evidence:
  - `DEPLOY.md:12-16` builds the token from the "Edit Cloudflare Workers" template, which grants Workers Scripts, KV and R2 Write, Workers Tail Read, Account Settings Read, and zone-level Workers Routes Write (https://developers.cloudflare.com/fundamentals/api/reference/template/). D1 Edit is added on top.
  - Secrets are repo-level, so any workflow on any branch can read them.
  - `wrangler.toml` has no `account_id`. `deploy-cloudflare.yml:70` takes `head -1` of the account IDs `whoami` prints.
- What goes wrong: a branch workflow or a leaked token can edit every Worker and route in the account and delete R2 objects, including the only copy of the documents (ENG-1). If the token ever sees a second account, deploys pick the wrong one or fail.
- Fix:
  - Scope the token to the one account (and no zones unless needed), with an expiry.
  - Pin `account_id` in `wrangler.toml`.
  - Use environment-scoped secrets once on GitHub Team.
  - Use a separate read-only R2 token for the backup sync.
- Effort: S

### ENG-19 Repo hygiene: a bot workflow with write access and an injectable input, committed binaries, and the repo-name typo
- Severity: **Low**
- Evidence:
  - `.github/workflows/fetch-brand.yml:12-13` grants `contents: write`. `:25` does `URL="${{ inputs.url }}"`, pasting input straight into the shell. `:66-73` commits and `git push`es whatever the page returned to the dispatched branch, main included, as `brand-inspector[bot]`.
  - `brand-reference/` (176 KB) is the output of a one-off fetch run on 2026-08-24.
  - The repo holds business documents and figures: `docs/AragoCor_Minerals_Business_Plan.{docx,pdf}` (332 KB) and `docs/exports/*` payment schedules with vendor amounts. Every clone and every AI session receives them.
  - The repo name is `Internal_Systejm` / `internal_systejm`.
  - Express deploy files ship demo credentials (ENG-11).
- Fix:
  - Delete `fetch-brand.yml` and `brand-reference/`.
  - Move the plan and exports to the company Drive.
  - Rename the repo during the transfer (ENG-7). GitHub redirects the old URL, but update `REPO_URL` in `deploy/setup-server.sh` and the docs.
- Effort: S

---

## What's done well

1. **Query-budget discipline, with a test to enforce it.**
   - Lists read in fixed sets using `json_each(?)` (`services.js:343-349`, `ga4.js:131-154`, `ads.js:110-148`).
   - Fan-outs are a single statement (`hub.js:3-5`), and settings lookups are memoized per request (`db.js:12-31`).
   - The cron work is spread one job per hour (`morning.js`).
   - The smoke test fails if any read, cron hour or backup part goes over 45 queries (`smoke.mjs:706-738, 1636-1638, 1886-1888`).
   - In my load run with 2,000 companies, no cron hour went over 30 queries, and a new website lead took 15.
2. **The backup can't silently miss a table.** Every schema table must be either exported or listed as deliberately excluded. The test checks foreign-key order and replays the backup into a fresh database (`smoke.mjs:1942-2003`), which is how the missing documents module was caught.
3. **Deploy guardrails that learned from incidents.**
   - `seed=real` needs WIPE typed in.
   - Token inputs were removed after one leaked.
   - `concurrency` and `contents: read` are set.
   - The R2 `10042` check runs before D1 is touched.
   - Post-deploy verification includes a real D1-and-PBKDF2 login probe (`deploy-cloudflare.yml:47-53, 86-96, 249-255`).
4. **Heavy work stays out of the Worker.** PDFs are rendered in the browser (`documents/render.js:1-5`), and `@react-pdf/renderer` is lazy-loaded.
5. **Setup works as a live health view.** It uses heartbeats, not guesses: the website's morning check, the GA and Ads scripts going quiet after 36 hours, backup age, and the last mail failure (`setup.js:57-214`). Managers see it in Needs you.
6. **Website-to-system auth needs no shared secret.** It uses Vercel OIDC pinned to immutable team and project IDs, with a fail-closed verifier and bounded JWKS refetching (`website-token.js`).
7. **Operator documentation is unusually complete.** It records what runs when and what to do when something goes wrong (`OPERATIONS.md`), version IDs and Time Travel bookmarks per deploy (`DEPLOY.md`), and in-app Help.
8. **The service worker caches nothing but the offline page** (`client/public/sw.js`), so a release is never stuck behind an old cached copy.

## Cloudflare limits, verified 2026-09-29

| Limit | Workers Free | Workers Paid | Source |
|---|---|---|---|
| CPU per HTTP request | 10 ms (some flexibility for infrequent overruns; error 1102 past it) | 30 s default, up to 5 min | https://developers.cloudflare.com/workers/platform/limits/ |
| CPU per Cron Trigger | 10 ms | 30 s (under 1 h interval) / 15 min (1 h or more) | same |
| Subrequests per invocation | 50 external; 1,000 to Cloudflare services (D1, R2) | 10,000 default | same |
| Requests per day | 100,000 per account, reset 00:00 UTC, Error 1027 | no daily cap (10M/month included, then $0.30/M) | same; https://developers.cloudflare.com/workers/platform/pricing/ |
| Cron Triggers per account | 5 | 250 | limits page |
| Memory per isolate | 128 MB | 128 MB | limits page |
| Static-asset requests | free and unlimited; `run_worker_first` paths get 429 over the Free limit | same | https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ |
| D1 queries per Worker invocation | 50 | 1,000 | https://developers.cloudflare.com/d1/platform/limits/ |
| D1 database size / account storage | 500 MB / 5 GB | 10 GB / 1 TB | same |
| D1 Time Travel | 7 days | 30 days | same; https://developers.cloudflare.com/d1/reference/time-travel/ |
| D1 rows read | 5M/day (over the limit, queries error until 00:00 UTC) | 25B/month included, then $0.001/M | https://developers.cloudflare.com/d1/platform/pricing/ |
| D1 rows written | 100k/day | 50M/month included, then $1.00/M | same |
| R2 | 10 GB-month, 1M Class A, 10M Class B, free egress | $0.015/GB-mo, $4.50/M A, $0.36/M B beyond the free tier | https://developers.cloudflare.com/r2/pricing/ |
| Workers Logs | 200,000 events/day, 3 days | 20M/month included, 7 days | https://developers.cloudflare.com/workers/observability/logs/workers-logs/ |
| Paid plan price | none | $5/month minimum | pricing page |
| PBKDF2 iterations (workerd) | 100,000 max, all plans | same | community evidence: https://github.com/payloadcms/payload/issues/18274 |

---

## Custom-domain migration checklist (workers.dev → e.g. app.aragocorminerals.com)

Goal: move without losing a single website lead. Keep the workers.dev address working the whole time, and switch each caller only after the new address has been proven.

**A. Before any change**
1. Pick the hostname, e.g. `app.aragocorminerals.com`.
2. Find where aragocorminerals.com's DNS is hosted: the registrar, Vercel or Cloudflare. Record it in Assets → Domains.
3. A Worker Custom Domain needs the zone active on Cloudflare, **in the account that owns the Worker**. Settle ownership first (ENG-7); otherwise a later account move breaks the address again.
4. If DNS is not on Cloudflare yet, add the zone on the Cloudflare Free plan (full setup):
   - Recreate **every** existing record: the Vercel apex and `www` records as shown in Vercel's domain settings, set to DNS-only (grey cloud); MX; SPF, DKIM and DMARC TXT records for company mail; Resend's sender-domain records for `system@aragocorminerals.com`; and any verification TXT records (Google and others).
   - Lower TTLs a day ahead, then switch nameservers at the registrar.
   - Check that the website, company email and a test notification email all still work before continuing.
5. Take a manual backup (Users & Access → Download backup) and note the Time Travel bookmark: `npx wrangler d1 time-travel info aragocor`.

**B. Code and config (one PR, merged to main)**
6. In `wrangler.toml`:
   - add `[[routes]] pattern = "app.aragocorminerals.com"` with `custom_domain = true`;
   - set `workers_dev = true` explicitly for the transition;
   - set `preview_urls = false` (ENG-12);
   - add `account_id`.
   Leave `APP_URL` on workers.dev for now.
7. In `deploy-cloudflare.yml`, set the Verify step's URL from a repo variable (`LIVE_URL`) instead of grepping `workers.dev`, and during the transition verify both hosts.
8. Optionally rename the session cookie to `__Host-token`. Update `setAuthCookie`, `clearAuthCookie` and `tokenFromRequest` (`auth.js:81-115`) and the Express mirror.

**C. Bring the new address up alongside the old one**
9. Deploy with `seed: skip`. Wait for the certificate; Cloudflare issues it automatically for Custom Domains.
10. Check `https://app.aragocorminerals.com/api/health`, sign in, open a few pages, and download a document.
11. Check the old address still works exactly as before.

**D. Move each caller, one at a time, verifying each**
12. **Website lead feed:**
    - In Vercel (aragocor-buddy-finder, Production), change the variable that holds the system's address. Its name is in the aragocor-site repo; Unverified here.
    - Redeploy the website.
    - Open `https://www.aragocorminerals.com/api/health` and confirm `checks.internal` is OK.
    - Confirm Setup → *Website leads arrive* shows a fresh "last heard from".
    - Submit one real test lead through the live form. It should appear in Leads & customers, and the alert email should arrive.
    - OIDC settings need **no** change, because the audience is the Vercel team. Do not re-add `INTERNAL_LEADS_KEY`.
    - If anything fails, point the variable back at workers.dev and redeploy the website.
13. **Mail links:** set `APP_URL = "https://app.aragocorminerals.com"` and deploy. Check that a notification's link opens the new host.
14. **Google Ads script:** sign in on the **new** host, then Marketing → Google Ads → copy the script. It embeds the page's origin (`AdsLoop.jsx:27`). Paste it over the old one in Google Ads → Tools → Bulk actions → Scripts, run it once, and confirm Setup's "last sync".
15. **Google Analytics script:** the same, from Marketing → Website analytics on the new host (`Website.jsx:34`). Paste it at script.google.com and run `setUp`. Confirm the next pull.
16. Give the new address to any other form tool that uses the inbound key (Wix, Zapier).
17. **People:**
    - Everyone signs in again on the new host; the cookie is host-only.
    - Re-install the app (PWA) from the new host on phones and desktops, and remove the old one.
    - Update bookmarks.
    - Links from "Copy link" shared earlier still point at workers.dev, so keep it up.

**E. Wind down the old address**
18. Keep workers.dev serving for at least 30–60 days. Old emails, old shared links, old installed apps and any script not yet re-pasted still use it.
19. Watch Workers Logs, filtered by host, until only the new host gets traffic.
20. Only then set `workers_dev = false`. Alternatively, make the workers.dev host redirect page requests while still accepting the keyed `/api/inbound/*`, `/api/ads/sync` and `/api/ga4/push` calls for a while longer.
21. On the new zone, add a WAF rate-limiting rule for `/api/auth/login` and `/api/inbound/*` (ENG-3).
22. Update the docs that name the old address: `README.md:10`, `OPERATIONS.md:5`, `HOSTING.md:4`, `LAUNCH.md:47`, `EXPLAINER.md:5`, `docs/make-plan.js`.
23. Add the new subdomain to Assets → Domains.
