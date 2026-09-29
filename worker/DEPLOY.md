# Deploying the Worker to Cloudflare

`worker/` is the production system: the API as a Cloudflare Worker, the built
React client served as its static assets, the data in D1 (Cloudflare's SQLite)
and document files in R2. The account is on Workers Paid (since 29 Sep 2026),
which gives D1 1,000 queries per request and 30 days of Time Travel.

**Deploys run by themselves.** Merging a pull request to `main` starts
**Deploy to Cloudflare** (`.github/workflows/deploy-cloudflare.yml`). Nobody
deploys from a laptop, and nothing in the pipeline can wipe, seed or print a
password: go-live is done (24 Aug 2026).

## What the operator provides, once

One Cloudflare API token: Dashboard → My Profile → API Tokens → Create Token →
template **"Edit Cloudflare Workers"**, with the rows **Account · D1 · Edit**
and **Account · Workers R2 Storage · Edit** added. It goes into the repository
secrets only: GitHub → Settings → Secrets and variables → Actions →
`CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_D1_TOKEN`, if the database permission
sits on a second token). Until 27 Sep 2026 the workflow also took a token typed
into its run form, which GitHub does not mask, so a token that was ever passed
that way should be rolled (My Profile → API Tokens → Roll) and the secret
updated. Never put a token anywhere else.

R2 needs a payment method on the account. Without the bucket the Worker still
serves every other module; only document downloads fail, with a message naming
the missing binding.

## What a deploy does

The workflow runs on every push to `main` that changes anything but
documentation (`docs/**`, Markdown files, `worker/ROTATE_SESSION_SECRET`), and
by hand from Actions → Deploy to Cloudflare → Run workflow (a re-deploy of
`main`, nothing to fill in). It refuses any other branch. One deploy runs at a
time, and a run in progress is never cancelled by the next.

1. **Test** (`test.yml`, the same job every pull request runs): `npm ci` and
   `npm test` in `worker/`, `client/` and `server/`, the client build, and the
   migration rehearsal (below). The Worker suite must print
   `WORKER SMOKE TEST PASSED`.
2. **Build client**, and check the R2 bucket exists.
3. **Restore points**, before anything touches D1: the Worker version that is
   live now and the D1 Time Travel bookmark, written to the job summary and as
   a notice annotation. If either can't be read, the run stops here.
4. **Migrations:** `npx wrangler d1 migrations apply aragocor --remote` applies
   the files in `migrations/` that D1's `d1_migrations` table doesn't list yet.
5. **Schema:** `schema.sql` (generated from `server/src/schema.js`), which is
   all `CREATE … IF NOT EXISTS`: new tables and indexes arrive here. A failure
   fails the run.
6. **Session secret:** set only if missing (rotation is its own workflow).
7. **Deploy Worker:** `npx wrangler deploy --var GIT_SHA:<commit>`, so
   `/api/health` can say which commit is live.
8. **Verify**, against `APP_URL` from `wrangler.toml`: waits up to 2 minutes
   for `/api/health` to report this commit with `db: true` (it runs a query),
   then a sign-in probe with a username that can't exist (the clean 401), then
   the page shell.
9. **Rollback**, only when a step failed or was cancelled after the deploy
   step started: `npx wrangler rollback <the recorded version>`. Its
   annotation names the version and the D1 bookmark. Rolling the code back
   doesn't undo migrations, which is why they only add.

Every failing step writes a one-line reason as an annotation, readable through
the API without downloading the log.

## Changing the database

- **A new table, or any index** (including one on a column a migration adds):
  add it to `SCHEMA` in `server/src/schema.js`. The schema step creates it.
- **A new column on an existing table, or a one-off data fix:** add a file to
  `migrations/`, numbered after the last one (`0002_invoice_po.sql`, say), and
  add the column to the table's `CREATE TABLE` in `SCHEMA` as well, with the
  same type and default, for fresh databases. If the migration needs a new
  table, create it in the migration too (`CREATE TABLE IF NOT EXISTS`, matching
  `SCHEMA`), because migrations run first.
- **Migrations only add:** tables, columns, rows, and one-off fixes of values
  that are safe to run twice. Never `DROP`, rename, or delete business rows. A
  failed deploy rolls the Worker back but leaves them applied, so the previous
  version must keep working with them. A CHECK constraint can't change this
  way (SQLite would rebuild the table).
- **Never edit, rename or delete a migration that has merged.** wrangler tracks
  them by file name; add a new one.
- **Rehearsal:** `npm run check:migrations` (also run by CI on every pull
  request; `scripts/check-migrations.mjs`) builds the base commit's schema,
  applies the new migrations and this commit's `schema.sql`, and compares the
  result with a database built from `schema.sql` alone: columns, indexes,
  UNIQUE and PRIMARY KEY constraints and CHECK clauses. A column added to
  `SCHEMA` without a migration fails it, and so does a change to a merged
  migration. Until A5 adds a baseline, it rehearses the change, not the whole
  history, so the live database can still differ from the base in ways it
  can't see.
- **A database built from `schema.sql`** (a restore into a new database, or a
  new environment) already has every migration's changes. Before its first
  deploy, record them as applied: `npm run migrations:mark-applied` prints the
  SQL; run it with `npx wrangler d1 execute <database> --remote -y --file …`.
  Otherwise the deploy replays them and fails on "duplicate column".

The first migration, `0001_carry_over_live_sql.sql`, holds the two statements
that were in `patches/live.sql` when this mechanism replaced it (Sep 2026);
both are safe to run again.

## Rotating the session secret

**Rotate session secret** (`rotate-session-secret.yml`) puts a new
`JWT_SECRET` into the Worker, which signs everyone out; the value is never
printed. Start it from Actions → Run workflow, or merge a change to
`worker/ROTATE_SESSION_SECRET` (a one-line file with the date of the last
rotation), which starts it without permission to run workflows. Do it out of
hours.

## Mail, Google Analytics, and the other keys

Notifications (Settings → Notify) go out as mail through resend.com once a
key is set: a manager pastes it on that page, with the address to send as. A
Worker secret of the same name (`RESEND_API_KEY`, `NOTIFY_FROM`) wins over the
page. `APP_URL`, for the links in each mail, is a var in `wrangler.toml`.

Google Analytics (Marketing → Website) fills itself in each morning through
the Google script on that card, with no key file. A service-account key file
still works where Google allows one: upload it on the card, or set it as the
secret `GA_SERVICE_ACCOUNT_JSON`, which wins over the page. The property id
(AragoCor's is 555034543, preset by migration 0001) is editable on the page.

## History

The live database was created on 24 Aug 2026 and seeded once at go-live (run
12). Its later changes came through `patches/live.sql`, a file the deploy ran
on each run until migrations replaced it: the Plan-module migration (run 19,
25 Aug 2026), the documents module (runs 26–27, 2 Sep 2026; run 26 failed on
R2 not being enabled for the account, an account setting no token can change,
and run 27 shipped once it was), the Asset Locker, the complete backup, Needs
you and Help (runs 28–30, 27 Sep 2026), Marketing (runs 31–33), and the
launch-readiness release (`login_attempts`). Each run's summary named the D1
Time Travel bookmark before its change; the migration SQL is in this file's
git history.

## Local development

```bash
cd worker
echo 'JWT_SECRET=local-dev-secret' > .dev.vars
node scripts/make-seed-sql.js                                  # schema.sql + seed-demo.sql
npx wrangler d1 execute aragocor --local -y --file schema.sql
npx wrangler d1 execute aragocor --local -y --file seed-demo.sql
npx wrangler d1 migrations apply aragocor --local              # records the migrations
npx wrangler dev --port 8788
```

`npm test` runs the Worker in Node against a D1 stand-in (`test/smoke.mjs`), no
wrangler needed, and `npx wrangler deploy --dry-run` checks the configuration
without uploading anything.

## Porting notes (Express → Workers)

- Passwords: PBKDF2-SHA256 (WebCrypto) instead of scrypt — iterations sized
  to the Workers CPU budget; the seed generator writes matching hashes.
- D1 has no interactive transactions: flows validate first, then group
  dependent writes into atomic `batch()` calls; document numbers retry once
  on a UNIQUE collision instead of relying on a transaction.
- Backup is a JSON export (there is no database file to stream) of every
  table, in an order that restores with foreign keys on — except
  `attachments` and `sample_documents`, which hold file bytes inline and are
  left to D1 Time Travel's point-in-time restore. Document files live in R2,
  outside any database backup; the export carries their index
  (`document_files`). The smoke test fails if a table is in neither list:
  until 2026-09-27 the export had silently missed the whole documents module.
- Sign-in back-off: 8 failed attempts per IP address and username in 15
  minutes, then a 15-minute wait. The count lives in D1 (`login_attempts`),
  because each Worker instance has its own memory and a count kept there
  reset whenever a request reached a fresh instance. The username in the key
  is trimmed and lower-cased, as the account lookup reads it.
- D1 allows **1,000 queries per Worker invocation on Workers Paid** (50 on
  the Free plan), and every statement in a `batch()` counts. Lists are
  therefore built set-wise — one query per kind of fact over `json_each(?)`,
  never one per row — and the smoke test's *Query budget* section fills a
  month with 30 expenses and fails if any page's request needs more than 45,
  as a performance guard. A new list endpoint belongs in that section.
- Security headers on every API response (`nosniff`, `SAMEORIGIN` framing —
  the Documents page previews files in a frame — a strict referrer policy and
  `no-store`), and `client/public/_headers` gives the static files the same.
  Writes must come from the app's own pages (`Sec-Fetch-Site`) as JSON, which
  shuts out cross-site form posts.
- Business dates are California dates. The Worker's clock is UTC, which is
  already tomorrow after 4 or 5pm Pacific; `today()` and the helpers beside it
  in `src/validate.js` give the date there, so an evening invoice, a due date
  or a domain's "expires today" never lands a day ahead. Timestamps stay UTC.
- `/api/health` runs `SELECT 1` on D1 and names the live commit (`GIT_SHA`,
  set by the deploy): `{ ok, db, sha }`, or 503 when the query fails.
