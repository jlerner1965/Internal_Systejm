# Deploying the Worker to Cloudflare

The `worker/` directory is a full port of the Express server to Cloudflare
Workers + D1 (same routes, same rules, same demo data), plus the built React
client served as static assets. It exists so the system can run 24/7 on
Cloudflare's free plan — which permits business use, needs no credit card,
and has no server to maintain. Data lives in D1 (SQLite) with Cloudflare's
30-day point-in-time Time Travel on top of the in-app JSON backup button.

## What the operator provides

One Cloudflare API token (from a free account):
Dashboard → My Profile → API Tokens → Create Token → template
**"Edit Cloudflare Workers"** → make sure Permissions include rows
**Account · D1 · Edit** and **Account · Workers R2 Storage · Edit** (add them if
the template didn't) → Create Token.

The **Deploy to Cloudflare** action reads the token from repository secrets
only: GitHub → Settings → Secrets and variables → Actions →
`CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_D1_TOKEN`, if the database permission
sits on a second token). Until 2026-09-27 the action also took a token typed
into the run form; GitHub does not mask those, so the token printed in plain
text in that run's log. The inputs are gone. A token that was ever passed that
way should be rolled (Cloudflare → My Profile → API Tokens → Roll) and the
secret updated.

R2 needs a payment method on the account even though the free tier covers this
usage comfortably (10 GB storage, and no egress charges at all). Without the
bucket the Worker still serves every other module; only document downloads fail,
and they fail with a message naming the missing binding rather than a stack
trace.

## Deploy steps (run from `worker/`)

```bash
export CLOUDFLARE_API_TOKEN=...           # the token; never commit it

npx wrangler whoami                       # confirms token + account id

# 0. Document storage (first time only)
# Document bytes live in R2, not D1: presentations and scanned contracts do not
# belong in a database row. D1 keeps only the index (document_files).
npx wrangler r2 bucket create aragocor-documents

# 1. Database (first time only)
npx wrangler d1 create aragocor           # copy database_id into wrangler.toml
node scripts/make-seed-sql.js             # schema.sql + seed-demo.sql
npx wrangler d1 execute aragocor --remote -y --file schema.sql
npx wrangler d1 execute aragocor --remote -y --file seed-demo.sql

# 2. Client + Worker
npm run build --prefix ../client
npx wrangler deploy
# If no workers.dev subdomain is registered yet, register one:
#   curl -X PUT -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
#     https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/workers/subdomain \
#     -d '{"subdomain":"<name>"}'
# then `npx wrangler deploy` again.

# 3. Session signing secret (auto-redeploys)
openssl rand -hex 32 | npx wrangler secret put JWT_SECRET

# Notifications (Settings → Notify) go out as mail through resend.com once a
# key is set. A manager normally pastes it on that page (Mail service), with
# the address to send as; a secret set here wins over the page. Until either
# exists, notifications are logged in the app, not sent. APP_URL, for the
# links in each mail, is a var in wrangler.toml.
npx wrangler secret put RESEND_API_KEY   # optional — the page is the usual way

# Google Analytics (Marketing → Website) fills itself in each morning once a
# service account key is set. In Google Cloud (console.cloud.google.com):
#   1. make or pick a project; APIs & Services → Library → enable the
#      "Google Analytics Data API" (without it every pull answers 403);
#   2. IAM & Admin → Service accounts → Create (no roles needed), then
#      Keys → Add key → JSON — a file downloads. If Google says key creation
#      is disabled, an organization admin has to lift the policy
#      iam.disableServiceAccountKeyCreation for this project.
# In Google Analytics → Admin → Property access management, add the account's
# email (…@….iam.gserviceaccount.com) as Viewer. Then upload the file on
# Marketing → Website (Upload the key file) — or, to keep it out of the
# database, set it here, which wins over the page. The property id
# (Admin → Property details, AragoCor's is 555034543) is preset by
# patches/live.sql and editable on the page.
npx wrangler secret put GA_SERVICE_ACCOUNT_JSON < service-account.json   # optional

# 4. Verify
curl https://aragocor.<subdomain>.workers.dev/api/health
```

## Go-live (replacing practice data with real data)

Automated: run the **Deploy to Cloudflare** GitHub Action with
`seed: real` and `confirm_wipe: WIPE` (done 2026-08-24, run 12, before the
confirmation existed). Without the typed WIPE the run stops at its first step,
before anything touches the database: the live system holds real records now,
and one pick in a dropdown should not be able to erase them. It wipes every table (`wipe.sql`,
child-first; the old state stays restorable for ~30 days via D1 Time
Travel), loads `seed-real.sql` — the six real accounts and the documented
master data only, zero stock and zero transactions — randomizes all six
passwords (printed once in the run log between `CREDENTIALS_BEGIN/END` and
in the run summary), and rotates `JWT_SECRET` so every pre-go-live session
is signed out. Anyone who can read the repository can read that log, so once
the passwords are handed over and changed, delete the run (Actions → the run
→ ⋯ → Delete workflow run). Run 12's log still holds the go-live passwords.

Manual clean-start alternative (admin account only, no master data):

```bash
SEED_DEMO=0 ADMIN_PASSWORD='<choose one>' node scripts/make-seed-sql.js
npx wrangler d1 execute aragocor --remote -y --file wipe.sql
npx wrangler d1 execute aragocor --remote -y --file seed-clean.sql
```

After either path: sign in, change passwords (key icon, bottom of the
sidebar), and enter opening stock balances from a physical count as
`adjust` movements.

## Updates

Edit code → `npm run build --prefix ../client` (if the client changed) →
`npx wrangler deploy`. Schema changes need an `ALTER TABLE` run via
`wrangler d1 execute aragocor --remote` before the deploy — the pipeline's
mechanism for this is `patches/live.sql`: fill it with the migration, run the
**Deploy to Cloudflare** action (`seed: skip` for a data-preserving update),
and empty the file in a follow-up commit once applied (runs 9 and 14 set the
pattern).

A **new table** needs no patch. `schema.sql` is all `CREATE ... IF NOT EXISTS`
and the schema step applies it on every run, so a table the live database has
never had is created by the next deploy and nothing else is touched. That is
how the Asset Locker's `domains` and `asset_links` arrive: run the action with
`seed: skip`, and check the schema step printed `schema applied`. It prints
"skipped" on any failure (usually a token without D1 permission), and then the
tables are not there yet.
`patches/live.sql` stays for changing tables that already exist (a new column,
a rebuilt CHECK) and for data.

**The documents module is live** as of run 27 (2026-09-02). It took two runs, and
the reason is worth keeping: run 26 applied the schema and the data patch but its
Worker deploy failed, because R2 was not switched on for the Cloudflare account
at all (`Please enable R2 through the Cloudflare Dashboard [code: 10042]`). That
is an account setting, not a token scope — no API token can create a bucket until
someone enables R2 at dash.cloudflare.com → R2 Object Storage (it asks for a
payment method; the free tier, 10 GB with no egress charges, covers this usage
comfortably). Once R2 was on and `aragocor-documents` existed, run 27 deployed
unchanged code and wrangler reported the binding it had refused before:

```
env.DB (aragocor)                D1 Database
env.VAULT (aragocor-documents)   R2 Bucket
env.ASSETS                       Assets
```

The vault step now recognises 10042 and stops the run there, before the schema
and patch steps mutate D1 for a Worker that cannot ship — so that ordering cannot
repeat. `patches/live.sql` is empty and stays that way.

Applied so far: run 9 (data patch), run 12 (go-live wipe + real seed),
run 14 (April–July historical actuals), **run 19 (2026-08-25: the
policy-v1.1 / Plan-module migration** — expenses rebuild with drafts +
capital flag, per-site budgets with source statuses, plan tables, Phase 2
intake drafts, and the recorded data corrections; 38 queries, applied
atomically, pre-patch state restorable ~30 days via D1 Time Travel at
bookmark `0000001d-00000011-000050d2-0276eaea…`). The migration SQL is in
this file's git history (commit a426898) and was validated end-to-end
against a local replica of the live database (schema + go-live seed +
run-14 actuals); the July 2026 reconciliation in
`docs/JULY-2026-RECONCILIATION.md` was produced from that patched replica.

**Run 26 (2026-09-02: the documents-module migration)** — brand config
version 1 and the `doc_sequences` priming, 2 queries, 2 rows written, on
top of the schema step's 33 tables; pre-patch state restorable ~30 days
via D1 Time Travel at bookmark
`00000031-0000000d-000050da-7c7b1cae1819d36659c13df8605b6e33`. The
migration SQL is in this file's git history (the commit that empties
`patches/live.sql`). That run's Worker deploy failed on R2; **run 27**
shipped the same commit successfully once R2 was enabled, and verified
live (health, the 401 login probe, and the SPA shell). Worker version
a4988952-c921-4362-ba25-dfe2ae3b93c8.

**Runs 28–30 (2026-09-27)** — run 28 shipped the Asset Locker: the schema
step created `domains` and `asset_links` (53 queries, 5 rows written, 35
tables after), with no patch and the seed skipped on 6 user rows. Worker
version 20325ba5-8acd-4911-9bf7-1fae03c658be. Run 29 shipped the complete
JSON backup and changed nothing in the database (0 rows written). Worker
version 534d7e92-d2d3-45bc-9c31-c00e6025b2a0. Run 30 shipped Needs you and
Help & guides, again with 0 rows written. Worker version
462fa86d-04cf-454a-bc14-c0835f14535b.

**Runs 31–33 (2026-09-27)** — run 31 shipped Marketing: the schema step
created `web_reports`, `ad_campaigns` and `ad_results` (56 queries, 9 rows
written, 38 tables after), with no patch and the seed skipped on 6 user rows.
Worker version ab0794c6-dfa8-4f60-b291-cb1ae68976ba. Run 32 shipped the design
pass (phone top bar, Export menus, readable tables) and run 33 the dashboard
redesign; neither changed the schema. Worker versions
f02f77c6-58b3-4a5d-9b57-f455d31be5bb and fd71f59c-6a14-4bfc-9df8-66b4ed939a9a.

**The launch-readiness release** adds one table, `login_attempts` (the
sign-in back-off, below), which the schema step creates like any other: 39
tables after. No patch, and no data changes.

## Local development

```bash
echo 'JWT_SECRET=local-dev-secret' > .dev.vars
node scripts/make-seed-sql.js
npx wrangler d1 execute aragocor --local -y --file schema.sql
npx wrangler d1 execute aragocor --local -y --file seed-demo.sql
npx wrangler dev --port 8788
```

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
- D1 allows **50 queries per Worker invocation on the Free plan** (1,000 on
  Paid), and every statement in a `batch()` counts. Lists are therefore built
  set-wise — one query per kind of fact over `json_each(?)`, never one per
  row — and the smoke test's *Query budget* section fills a month with 30
  expenses and fails if any page's request needs more than 45. A request
  over the cap fails outright, so a new list endpoint belongs in that
  section.
- Security headers on every API response (`nosniff`, `SAMEORIGIN` framing —
  the Documents page previews files in a frame — a strict referrer policy and
  `no-store`), and `client/public/_headers` gives the static files the same.
  Writes must come from the app's own pages (`Sec-Fetch-Site`) as JSON, which
  shuts out cross-site form posts.
- Business dates are California dates. The Worker's clock is UTC, which is
  already tomorrow after 4 or 5pm Pacific; `today()` and the helpers beside it
  in `src/validate.js` give the date there, so an evening invoice, a due date
  or a domain's "expires today" never lands a day ahead. Timestamps stay UTC.
