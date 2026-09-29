# Launch fixes — brief for Claude Code

Audit date 29 Sep 2026, against commit `2fe80dc`. Google Ads campaigns start **15 Oct 2026**, and real leads, quotes and invoices will flow through this system from then.

**Updated 29 Sep 2026:** the Workers Paid plan is active, and the packages now run on autopilot: Claude Code builds, tests, merges and deploys them itself, in the order and the way `AUTOPILOT.md` sets out, and records progress in `STATUS.md`.

This brief turns the launch-readiness audit into work packages (WP-1 … WP-12, then A1 … A10 after launch). **Do one work package per pull request.** Each package says why it matters, what to change (with file:line at `2fe80dc`), the tests to add, and when it is done. Line numbers drift once earlier packages merge: search for the quoted code rather than trusting the number.

Supporting material in this folder:
- `notes/` — the four detailed audits (codes such as SEC-2, DATA-1, ENG-3, FE-4 are cited below), `verification.md` (an independent re-check; where it differs from an audit, it wins) and `screens-review.md`.
- `patches/` — two ready patches: `aragocor-ui-restyle-v2.patch` (WP-12) and `aragocor-documents-v2.patch` (WP-11).
- `design/` — `SPEC.md` (the decided design direction), static mock-ups and a specimen sheet.

---

## Rules for every change

1. **Production is `worker/` (Cloudflare Worker + D1 + R2) and `client/`.** The Express app in `server/` is not deployed and is now frozen: do not port changes into it. Two exceptions, because the Worker build reads them: `server/src/schema.js` is the D1 schema source (`worker/scripts/make-seed-sql.js` writes `worker/schema.sql` from it) and `server/src/*.json` configs are imported by the Worker. If a `server/test` breaks only because a shared file changed, update that test minimally and say so in the PR.
2. **Database changes.** WP-1 sets up this mechanism. Until it merges, `worker/patches/live.sql` is the only way to change the live database, and WP-1 retires it.
   - **New table, or any index** (including an index on a column a migration adds): add it to `SCHEMA` in `server/src/schema.js`. Every deploy applies the generated `schema.sql`, which is idempotent (`IF NOT EXISTS`), after the migrations.
   - **New column on an existing table, or a one-off data fix the package asks for:** add a new file to `worker/migrations/`, named with the next number (for example `0004_invoice_po.sql`). Add a new column to the table's `CREATE TABLE` in `SCHEMA` as well, with the same type and default, for fresh databases. If a migration needs a new table (to move data into it, say), create the table in that migration too (`CREATE TABLE IF NOT EXISTS`, matching `SCHEMA`), because migrations run first.
   - **How migrations run:** each one runs once on the live database (`wrangler d1 migrations apply`, recorded in D1's `d1_migrations` table), before `schema.sql`. No follow-up pull request is needed.
   - **Migrations only add:** tables, columns, rows, and one-off fixes of values that are safe to run twice. Never `DROP`, rename, or delete business rows.
     - A failed deploy rolls the Worker back but leaves migrations applied, so the previous version must keep working with them.
     - A CHECK constraint can't change additively (SQLite would need a table rebuild). If a package seems to need that, skip that item and put it under "Needs James".
     - Never edit, rename or delete a migration that has merged: wrangler tracks them by file name. Add a new one.
   - **Rehearsal:** `cd worker && npm run check:migrations` rehearses the next deploy, and CI runs it on every pull request. See WP-1 for what it checks.
   - **Databases built from `schema.sql`** already have every migration's changes (a restore, or a new environment). Before their first deploy, record every migration as applied: `npm run migrations:mark-applied` in `worker/` prints the SQL. Otherwise the deploy replays them and fails on "duplicate column".
3. **Query budget.** The Workers Paid plan is active (since 29 Sep 2026), so D1 allows 1,000 queries per request instead of 50. Keep the smoke test's budget checks (`worker/test/smoke.mjs`, "Query budget", 45 per request) as a performance guard, and raise one only with a reason in the pull request. Prefer one `batch()` for multi-row writes; `tx()` in `worker/src/db.js` is a no-op, so only `batch()` is atomic.
4. **Tests.** Add the tests each package lists to `worker/test/smoke.mjs` (it runs the real Worker in Node against a D1 stand-in; `cd worker && npm test` must end with `WORKER SMOKE TEST PASSED`). Run `cd client && npm test && npm run build` when you touch `client/`. Run the server tests only if a shared file changed, and `npm run check:migrations` in `worker/` whenever you add a migration.
5. **Keep existing rules.** Money is computed on the server, never taken from the browser. Business dates come from `today()` / `addDays()` in `worker/src/validate.js` (California dates). Role checks live on the server; the UI only mirrors them. Follow the code's existing comment style (say why, in plain words).
6. **In-app help.** Any visible change to a button, rule or page also updates `client/src/help.js` (its own rule: a wrong guide is worse than none).
7. **Production and secrets.** Production changes only by merging to `main`; the deploy workflow does the rest. From a session:
   - run only the local wrangler commands that `CLAUDE.md` allows;
   - never print or commit a secret;
   - never delete data;
   - never change GitHub or Cloudflare settings.

   Under the autopilot, Claude Code merges its own pull requests once their checks pass (`AUTOPILOT.md`). Steps only a person can do go under "Needs James" in `STATUS.md`, and in the pull request description.
8. **Pull request description:** what changed, the tests added, each migration and what it does to live data, and anything left for James.

---

## James does these (not Claude Code)

The live checklist, with links and exact steps, is "Needs James" in `STATUS.md`. In short:

- **Before the autopilot starts:** delete deploy runs #11 and #12 (their logs hold the go-live passwords), have everyone change their password, and roll the Cloudflare API token. The Workers Paid plan is done (29 Sep 2026).
- **As the autopilot reaches them:**
  - the Resend key, after WP-2;
  - Cloudflare Access, after WP-6;
  - an uptime monitor;
  - off-site backup storage, after WP-8;
  - pasting the Google Ads script into Google Ads again, after WP-9;
  - payment details and the ton unit on Settings → Brand, as soon as WP-11 deploys (invoice documents can't be issued until then);
  - retiring the shared `admin` login.
- **Optional:** GitHub Pro and a rule protecting `main` (Test check required, no force pushes, no required approvals).

Deploys, the database changes, the password-hashing setting, turning off Preview URLs and rotating the session secret are no longer on this list: the autopilot does them through the pipeline.

---

## Before launch

The run order is in `AUTOPILOT.md`, section 2: WP-1, WP-12, WP-11, WP-2, WP-3, WP-4a, WP-4b, WP-5 … WP-10. WP-3 and WP-4 both touch `convertQuoteToInvoice`, so WP-4 comes after WP-3.

### WP-1 · Deploy safety and automatic deploys
Fix list rows 2–3 · S5, S6, S19, R3 (health part), R6 (first half), R7, R9, R11, R13, R14 (notes: ENG-2, ENG-4, ENG-6, ENG-12, ENG-13, ENG-15, ENG-17, ENG-19)

**Why.** Runs 1–25, including the go-live wipe, were deployed from AI working branches. The deploy has five problems:
- it runs no tests;
- it carries on when the schema step fails;
- it changes D1 before building the client;
- it still offers a data wipe and a demo seed that print passwords;
- every deploy is a manual click, and every database change needs a second pull request to empty `live.sql`.

That last point is what stops the rest of the work running unattended. This package makes deploys automatic and safe, and able to undo themselves.

**Change.**

*Both workflows.* Set `defaults: run: shell: bash`, so a failing command anywhere in a pipe fails its step. Every failing step writes a one-line reason as an annotation (`echo "::error title=<step>::<reason>"`), such as the failing assertion, the SQL error or the HTTP status. A cloud session can read annotations through the API but often can't download logs. Never put a secret or a request body in an annotation.

*New `.github/workflows/test.yml` ("Test").* It runs on `pull_request`, and the deploy can call it (`workflow_call`).
- One job, `test`, on Node 22. Check out with `fetch-depth: 0`.
- `npm ci` in `worker/`, `client/` and `server/`, then `npm test` in all three, `npm run build` in `client/`, and `npm run check:migrations` in `worker/`.
- A suite passes only if it exits 0. The Worker suite must also print `WORKER SMOKE TEST PASSED`.
- If the `client` or `server` suite already fails on `main`, fix it when the fix is small. Otherwise leave it out with a comment saying why, and note it in `STATUS.md`. The Worker smoke test, the client build and the migration rehearsal are never left out.

*`.github/workflows/deploy-cloudflare.yml`.*
- **Triggers:** `push` to `main`, ignoring pushes that change only `docs/**`, `**/*.md` or `worker/ROTATE_SESSION_SECRET`; plus `workflow_dispatch` with no inputs, for a manual re-deploy of `main`. Drop `run-name` (it reads the removed input). Keep `concurrency: deploy-cloudflare`, without cancelling a run in progress.
- **Jobs:** job `test` uses `./.github/workflows/test.yml`; job `deploy` has `needs: test`. The first step of `deploy` fails unless `github.ref == 'refs/heads/main'` ("Deploys run from main only").
- **Remove the wipe and seed path:** the `seed` and `confirm_wipe` inputs, the "Seed data" step, and the go-live branch of "Session secret". Delete `worker/wipe.sql`, and `worker/scripts/randomize-passwords.js` if nothing else uses it. Go-live is done: nothing in the pipeline may wipe, reseed or print a password again.
- **Order:** checkout → `npm ci` → build client → R2 bucket check → restore points → migrations → schema → session secret (set it only if missing) → deploy → verify → rollback (only on failure).
- **Tokens:** every D1 step uses `secrets.CLOUDFLARE_D1_TOKEN || secrets.CLOUDFLARE_API_TOKEN`, as today.
- **Restore points:** before anything touches D1, record the Worker version that is live now, and the D1 Time Travel bookmark (`npx wrangler d1 time-travel info aragocor --json`). Write both to the job summary and as a notice annotation. If either can't be read, fail the run there, before any change.
- **Migrations:** `npx wrangler d1 migrations apply aragocor --remote`. It skips its confirmation prompt in CI and applies only the files D1's `d1_migrations` table doesn't list yet.
- **Schema:** `schema.sql` as today, but a failure fails the run. Delete the `else` that reports "skipped" (`:120-124`).
- **Deploy:** `npx wrangler deploy --var GIT_SHA:${{ github.sha }}`, as a step with an `id`, so the health check can say which commit is live.
- **Verify:** use `APP_URL` from `wrangler.toml`, not a URL found in the deploy log. It fails whenever it can't check; there is no "exit 0" path any more.
  1. Wait, for up to 2 minutes, until `/api/health` reports this run's SHA with `db: true`.
  2. Then run the login probe with a username that can't exist, unique to the run (`verify-probe-<run id>`), and expect the clean 401 message. Never probe a real account: once WP-6 limits failures per username, probing `admin` would lock it and fail good deploys.
  3. Then check the page shell (`<!doctype html>`).
- **Rollback:** a separate step that runs on failure or cancellation once the deploy step has started: `if: ${{ (failure() || cancelled()) && steps.<deploy id>.outcome != 'skipped' }}`.
  - It runs `npx wrangler rollback <the recorded version id>`, always with that id; check the pinned wrangler's `--help` for its non-interactive flags.
  - Its annotation says: "Rolled back to <id>. D1 restore point, only if data was damaged: `wrangler d1 time-travel restore aragocor --bookmark=<b>`".
  - Rolling back code doesn't undo migrations, which is why they only add.

*`/api/health` (`worker/src/index.js:87`).* It runs `SELECT 1` on D1 and returns `{ ok: true, db: true, sha }`, where `sha` is `GIT_SHA` (or `"dev"` when unset), or 503 when the query fails. This moves forward the health part of WP-7, so every later deploy checks the database.

*D1 migrations, replacing `live.sql` and its follow-up pull requests.*
- Use `worker/migrations/`, wrangler's default `migrations_dir` for the `DB` binding, and say so in a comment in `wrangler.toml`.
- The first file is `0001_carry_over_live_sql.sql`, holding the two statements now in `worker/patches/live.sql`; both are safe to run again. Then delete `worker/patches/live.sql` and its deploy step.
- `worker/scripts/check-migrations.mjs` (`npm run check:migrations`) uses `node:sqlite`, with no npm packages. It rehearses the next deploy, starting from the schema at the base commit (the live database may differ until A5):
  1. Find the base: `HEAD^1` on `pull_request` (the merge commit's first parent), `github.event.before` on `push`, `HEAD^1` for a manual run, and `origin/main` when run locally. If the base can't be resolved, fail; never skip.
  2. Generate the base's `schema.sql` into a temporary directory (never `worker/schema.sql`), and build a database from it.
  3. Apply, in order, every migration file the base doesn't have.
  4. Apply this commit's `schema.sql`.
  5. Build a second database from this commit's `schema.sql` alone, and compare the two, ignoring column order. Compare the columns (name, type, not-null, default), the indexes (name, columns, unique, partial `WHERE`) and each table's CHECK clauses. Any difference fails and names the table and column. This catches a column added to `SCHEMA` without a migration.
  6. Fail if a migration file that exists at the base was changed, renamed or deleted.

  Any error fails the check, with an annotation naming the file and the statement.
- `worker/scripts/mark-migrations-applied.mjs` (`npm run migrations:mark-applied`) prints the `INSERT INTO d1_migrations (name) …` statements for every migration file, for a database built from `schema.sql` (Rule 2).
- Update `worker/DEPLOY.md` ("Updates"), and Rule 2 above if what you built differs from it.

*New `.github/workflows/rotate-session-secret.yml` ("Rotate session secret").*
- It runs on `workflow_dispatch`, and on a push to `main` that changes `worker/ROTATE_SESSION_SECRET`. That one-line file holds the date of the last rotation, so the autopilot can rotate without permission to start workflows.
- It runs from `main` only, in the same concurrency group as the deploy, and runs `openssl rand -hex 32 | npx wrangler secret put JWT_SECRET` in `worker/`. The job summary says "Session secret rotated: everyone signs in again". The value is never printed.
- Don't add `worker/ROTATE_SESSION_SECRET` in this package: adding the file counts as a change, and would rotate on merge. The wrap-up creates it.

*`worker/wrangler.toml`.*
- `workers_dev = true` (explicit) and `preview_urls = false`.
- Observability on:
  ```toml
  [observability]
  enabled = true
  head_sampling_rate = 1
  ```
- Update the cron comment: Workers Paid allows 1,000 queries per invocation, but keep one job per hour anyway.

*`worker/package.json`.* `"engines": { "node": ">=22" }`, and the `check:migrations` and `migrations:mark-applied` scripts.

*Delete* `.github/workflows/fetch-brand.yml` (it pasted input into the shell with a write token) and `brand-reference/`.

*Docs.*
- `docs/OPERATIONS.md`, "A deploy went wrong":
  - A failed or cancelled deploy rolls itself back. If the run's Rollback step didn't succeed, roll back in the Cloudflare dashboard (Workers → aragocor → Deployments → Rollback).
  - To go back further, use the dashboard or a revert pull request.
  - A database restore uses the bookmark in the run's summary (`wrangler d1 time-travel restore`; 30 days on Workers Paid). Then run Deploy to Cloudflare on `main`, so migrations newer than the restore point are applied again.
  - Never re-run an old deploy run.
- `worker/DEPLOY.md`: deploys run automatically from `main`; how migrations work; Time Travel keeps 30 days (Workers Paid since 29 Sep 2026). Drop the go-live section and the published version-id list, and correct the `live.sql` text.
- `README.md`: `server/` is frozen (not deployed; production logic lives in `worker/`), and passwords are hashed with PBKDF2, not scrypt.

**Tests.** `/api/health` runs a D1 query and returns `db: true` and the SHA; with the D1 stand-in made to fail, it returns 503.

**Done when.**
- The pull request's own Test check runs and passes, including the rehearsal of `0001`.
- **Self-test the checks** on this pull request. Neither of these counts as a failed round.
  1. Push one commit that breaks a smoke assertion. Confirm the Test check fails with a readable annotation, then revert it.
  2. Push one commit that adds a column to `SCHEMA` without a migration. Confirm the rehearsal fails and names it, then revert it.
- The deploy workflow has no seed inputs, stops on a non-`main` ref, and needs the test job.
- After merge, the push to `main` starts the deploy by itself, `0001` is applied, and Verify passes with `/api/health` reporting the merge commit's SHA.

### WP-2 · Customer email and upload lockdown
Fix list row 4 · S2, S14, U9 (notes: SEC-1, SEC-14, FE-24, verification "Missed" #2)

**Why.** Any signed-in user can upload a PDF as an *issued* document linked to any invoice, and email any issued document to up to 10 addresses from the company's sender, with the Reply-To set to whatever email is on their profile. A staff upload linked to an invoice also replaces the real invoice PDF in the manager's Invoices → Generate dialog. Once the Resend key is in, that is a ready-made fake-invoice route. Do this before James adds the key.

**Change.**
- `worker/src/routes/documents.js:158` — `POST /:id/email`: `requireRole('manager')`.
- `worker/src/documents.js` `emailDocument` (`:622`): refuse anything but system-generated types (`quote`, `invoice`, `tds`) with 409 "Only documents the system generated can be emailed from here". Refuse an invoice document whose invoice is void.
- Reply-To (`senderOf`, `:577`, and `:649`): use the sender's profile email only when it is on the company's domain (take it from the brand's company email, `info@aragocorminerals.com`); otherwise use that company email. Update the wording in `client/src/components/EmailDocument.jsx` (it currently says replies go to the system address).
- Optional finance copy: a setting `document_email_bcc` on Settings → Notify (manager); when set, every customer send is BCC'd there. `sendMail` in `worker/src/notify.js:74` takes `cc` but not `bcc`: add it.
- `worker/src/routes/documents.js:199` — `POST /upload`: staff may still file documents, but `linked_type = 'invoice'` needs a manager; check that the linked record exists (400 otherwise).
- `worker/src/routes/attachments.js:76`: staff attach only to their own expenses; invoice attachments are manager-only.
- `worker/src/routes/people.js:8`: a stricter email check that rejects quotes, angle brackets, commas and spaces (today `"x"<billing@attacker.example>` passes).
- `client/src/components/InvoiceDocument.jsx:50`: the invoice's document is the newest non-void row with `doc_type === 'invoice'`, never an uploaded file.
- Client: show "Email to customer" only to managers (Documents, Quotes, Invoices). Update `help.js`.

**Tests.** Staff `POST /api/documents/:id/email` → 403. Manager emailing an uploaded document → 409. A manager whose profile email is `billing@attacker.example` sends → the Resend payload's `reply_to` is `info@aragocorminerals.com`. Staff upload with `linked_type: 'invoice'` → 403; upload linked to a missing id → 400. Profile email `"x"<billing@attacker.example>` → 400. After a staff upload linked to an invoice, `invoice-data`/Generate still returns the real invoice document.

**Done when.** A manager can still email an issued quote, invoice or data sheet; nobody else can send anything from the company's address.

### WP-3 · Quote → invoice carries freight, terms and reference
Fix list row 5 · M1, M11 (notes: DATA-1, FE-2, FE-15)

**Why.** `convertQuoteToInvoice` (`worker/src/documents.js:431-495`) copies only `payload.lines`. A quote for $6,000 of goods plus $1,850 freight ($7,850) became a $6,000 invoice with no due date, while Google Ads was told $7,850. Invoices can't be edited, so the only recovery is void and re-key.

**Change.**
- `server/src/schema.js`, table `invoices`: add `customer_po TEXT` and `quote_document_id INTEGER REFERENCES documents(id)`. A migration in `worker/migrations/` with the two `ALTER TABLE invoices ADD COLUMN …` statements (Rule 2).
- `convertQuoteToInvoice`:
  - Add a "Freight" line (quantity 1, unit price `payload.freight`) when freight > 0.
  - Due date: `opts.due_date` if given; otherwise from the quote's terms (`/net\s*(\d+)/i` on `payload.terms` → issue date + N days with `addDays`); if neither, 400 "Set a due date".
  - Store `customer_po = payload.reference` and `quote_document_id = quote.id`.
  - Stop writing "Converted from quote …" into `notes` (notes print on the customer's PDF); the link is `quote_document_id`.
  - The Ads `quote_accepted` value must equal the new invoice's total (goods + freight).
- `worker/src/routes/documents.js` invoice data (`:95-145`): `poNumber` from `inv.customer_po`, not `inv.order_number` (that is AragoCor's own order number).
- `client/src/pages/Quotes.jsx` convert dialog (`:64-92`): due date prefilled from the quote's terms, and required.
- In the PR description, give James this read-only check for invoices already converted:
  ```sql
  SELECT i.invoice_number, i.issue_date, i.due_date, d.doc_number AS quote, d.amount AS quote_total,
         (SELECT SUM(quantity * unit_price) FROM invoice_items WHERE invoice_id = i.id) AS invoice_total
  FROM invoices i JOIN documents d ON d.doc_number = substr(i.notes, 22)
  WHERE i.notes LIKE 'Converted from quote %';
  ```

**Tests.** A quote of 20 t × $300 plus $1,850 freight, "Net 30 from invoice date", reference "PO-778" → invoice total 7,850, due date issue + 30, `customer_po` "PO-778", `quote_document_id` set, Ads value 7,850, no "Converted from" note.

### WP-4 · Invoice integrity
Fix list row 6 · M3, M4, M5, M6, M13, M14, R16 (notes: DATA-2, DATA-3, DATA-4, DATA-5, DATA-13, DATA-19, FE-9)

**Why.** Paying the printed total can leave an invoice "partial" for ever or be refused outright; one quote can produce two live invoices; voiding an invoice leaves its PDF live (and emailable); deleting an invoice hands its number out again; two people can record the same payment twice.

**Split into two pull requests.**
- **WP-4a:** money to the cent (M3), the payments race (M14), line inserts in one batch (R16), confirmations (M13).
- **WP-4b:** one quote, one invoice (M4), void together (M5), no hard delete and no reused numbers (M6).

**Change.**
- **Money to the cent (M3).** Everywhere an invoice total is computed, sum rounded lines: `SUM(ROUND(quantity * unit_price, 2))`. Grep `quantity * unit_price` in `worker/src` (at least `services.js:178-196` `invoiceTotals` and `invoiceStatusStatement`, `routes/invoices.js:11`, `routes/dashboard.js:27`, `notify.js:268`, `leads.js` list SQL, `routes/backup.js:157`). Status is paid when `paid >= total - 0.005`; the payment guard (`routes/invoices.js:78`) refuses only `amount > total - paid + 0.005`, and its message shows the rounded outstanding amount. Refuse to create an invoice whose total is 0. In a migration, recompute every non-void invoice's status once with the same CASE (safe to run twice).
- **One quote, one invoice (M4).** Enforce it on `invoices.quote_document_id` (from WP-3; the live database has the column by now, so this goes in `SCHEMA`): `CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_per_quote ON invoices(quote_document_id) WHERE quote_document_id IS NOT NULL AND status != 'void';`. If the deploy fails on this index, the live data holds two live invoices for one quote (possible only between the WP-3 and WP-4b deploys). The autopilot stops, and James voids the duplicate in the app. The "already converted" check (`documents.js:438-440`) queries `invoices`, not documents. Write the invoice, its lines and its register row in one `batch()` (lines can reference `(SELECT id FROM invoices WHERE invoice_number = ?)`); record the quote outcome and the Ads milestone only after the batch succeeds.
- **Void together (M5).** `POST /api/invoices/:id/void` (`routes/invoices.js:98-107`) also voids that invoice's issued documents in the same batch. Voiding an invoice-type document from Documents → refuse with "Void the invoice itself (Invoices → Void)". No document can be created, issued or emailed for a void invoice; hide Generate for void invoices (`client/src/pages/Invoices.jsx:278-284`).
- **No hard delete, no reused numbers (M6).** Remove `DELETE /api/invoices/:id` (`routes/invoices.js:109-118`) and its button (`Invoices.jsx:206-213`); void is the way out. Replace `nextDocNumber` (`services.js:20-28`, "highest so far + 1") for INV, EXP and SMP numbers with the counter in `worker/src/doc-numbering.js` (`doc_sequences`, compare-and-swap), seeded from the current maximum per prefix and year so existing numbers continue. Update help.js ("Fixing a mistake").
- **Payments race (M14).** Record a payment with a conditional insert in the same batch as the status update (`INSERT INTO payments … SELECT … WHERE <total> - <paid> >= ? - 0.005`) and check `changes`: 0 → 409.
- **Confirmations (M13).** Invoice Void (`Invoices.jsx:205`) and payment Delete (`:174`) ask first, naming the invoice ("Void INV-2026-0041? This can't be undone."), styled as danger buttons.
- **Line inserts (R16).** `POST /api/invoices` (`routes/invoices.js:55-60`) writes the invoice and all its lines in one batch, not one query per line (today an invoice of about 44 lines breaks the 50-query limit). The smoke test counts each statement of a batch against its budget of 45, so insert all the lines with one statement: `INSERT … SELECT … FROM json_each(?)`.

**Tests.** 21.35 t × $42.15: paying the printed $899.90 → paid. 22.675 t × $45: paying the printed $1,020.38 → accepted and paid. Voiding a converted invoice's PDF does not make the quote convertible again. A failure injected after the invoice insert leaves no orphan invoice and the quote converts exactly once. Voiding an invoice voids its document; emailing it → 409; generating a document for a void invoice → 409. `DELETE /api/invoices/:id` no longer exists; after a void, the next invoice gets a new number. Two simultaneous $5,000 payments on a $5,000 invoice → one 201, one 409. A 60-line invoice is created within the query budget. The audit's reproductions are described in `notes/data-and-money.md` (T1–T18).

### WP-5 · Website lead intake
Fix list row 7 · L1, L2, S9, S10 (notes: DATA-6, DATA-11, SEC-8, SEC-9)

**Why.** `inboundLead` (`worker/src/leads.js:409-460`) names a company after the email domain when no company is given, then matches by name first. Two unrelated Gmail enquiries became one company, "gmail.com", and one person's ad click became the whole company's, so everyone's milestones would be credited to it. The public form also fills blank fields and adds contacts on an existing customer from whatever a visitor types, and emails the team on every submission with no throttle. A closed or returning company that writes in again gets no next step.

**Change** (in `inboundLead` unless noted):
- Company name: the given name, unless it is a placeholder (trimmed, any case: `n/a`, `na`, `none`, `-`, `--`, `self`, `individual`, `personal`, `home`, `private`, `test`); otherwise the email domain unless it matches `FREE_MAIL` (`leads.js:47`); otherwise the person's name (last resort: the email address).
- Matching order: company email = email; then a contact with that email (its company); then exact company name, only when a real company name was given. Never match on a free-mail domain.
- Existing company: do not change its fields or add contacts from the public form. Record what was submitted on the timeline, marked "from the website form, unverified". New company: create it as today.
- Attribution (`SAVE_ATTRIBUTION_SQL`, `:374-390`): replace the stored ad click only when the enquiry's email matches the company's email or one of its contacts. Keep first-touch UTMs as one set: write them only when the row has no UTM values yet.
- Every enquiry: set the next step "Reply to their enquiry" for today unless an earlier one is already due; append the message to `ask` with its date; if the lead was closed as not a fit, reopen it and add "Reopened: wrote in again" to the timeline; source `ads` when a click came.
- Throttle: the same email and message within 24 hours is recorded but not notified again; at most 20 `lead.new` notifications an hour, then one summary ("N more website enquiries in the last hour").
- `worker/src/routes/inbound.js:33-42`: accept the key from the header only (not `?key=` or the body) and check the token or key before reading the body; cap the body at 64 KB (reuse `capped()` from `routes/ga4.js`). Same for `routes/ads.js:18-25` (header only, 4 MB cap).
- Put the intake's writes in batches where the order allows.

**Tests.** Two Gmail enquiries (one with an ad click) → two companies named after the people, each with its own click. Company "N/A" → named after the person. A visitor typing an existing customer's name with a new email → no new contact, no changed fields, one timeline line. A closed company writing again → reopened with today's next step. The same email and message twice within 24 hours → one notification. `?key=` on `/api/inbound/lead` → 401. A 200 KB body → 413.
Give James a read-only query in the PR listing companies whose name is a free-mail domain, to split by hand.

### WP-6 · Sign-in hardening, and ready for Cloudflare Access
Fix list rows 2 and 8 · S3, S4 (notes: SEC-3, SEC-4, SEC-10)

**Why.** Sign-in is password-only on the open internet. Failures are counted per IP address and username, so rotating addresses gets around the limit (IPv6 gives a single machine billions). Every failure scans `login_attempts` with no index: on the Free plan, about 3,200 failures in 15 minutes used up D1's daily reads. Workers Paid lifts that ceiling, but the scan still costs every failed sign-in more than it should.

**Change.**
- `server/src/schema.js`: `CREATE INDEX IF NOT EXISTS login_attempts_first_at ON login_attempts(first_at);` (after the table at `:637`).
- `worker/src/routes/auth-routes.js`:
  - Keep the per-address counter, but bucket IPv6 addresses by /64.
  - Add a per-username counter across all addresses: 20 failures in an hour → 429 "Too many attempts on this account. Try again in an hour or ask an admin."
  - Prune old rows in the hourly cron (`worker/src/morning.js`) instead of on every failure.
  - When the username doesn't exist, still run PBKDF2 against a fixed dummy hash, so timing doesn't reveal which usernames exist.
- Password rules (`auth-routes.js:64`, `worker/src/routes/users.js:22` and `:63`): at least 12 characters, not in a short list of common passwords (ship a top-200 list in code), not containing the username. Existing passwords keep working until changed.
- Iterations (`worker/src/auth.js:9`): read `PBKDF2_ITERATIONS` from the environment, default 100000, and set `PBKDF2_ITERATIONS = "100000"` in `wrangler.toml` `[vars]`. The Workers Paid plan is active and its CPU allowance covers it; Workers refuses more than 100,000. On a successful sign-in, if the stored hash uses fewer iterations than configured, re-hash and save (hashes are `pbkdf2:<iterations>:<salt>:<hash>`).
- Access-ready deploy check: in "Verify" (`deploy-cloudflare.yml`), when secrets `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` exist, send them as `CF-Access-Client-Id` / `CF-Access-Client-Secret` headers on the health, login-probe and page requests. The login probe keeps its made-up username from WP-1, so the new per-username limit never counts a real account.

**Tests.** 21 failures for one username spread across 3 addresses → 429. The index is in the generated `schema.sql`. A sign-in for a missing user runs the hash (assert via a spy or counter). A new password of 11 characters, a common one, or one containing the username → 400. With `PBKDF2_ITERATIONS=100000`, a successful sign-in on a 40000 hash rewrites it at 100000.
Say in `STATUS.md` that Cloudflare Access can now go on ("Needs James").

### WP-7 · Know when something breaks
Fix list row 9 · R3 (notes: ENG-2)

**Why.** Errors only reach `console.error` (`worker/src/index.js:139-143`); the nightly jobs leave no record (`morning.js:15-21`); `/api/health` never touches the database (`index.js:87`; WP-1 fixes this part); Setup turns amber only after 50 hours without the website's morning check (`worker/src/setup.js:94`). Leads could stop arriving for two days with nobody told.

**Change.**
- `/api/health` already runs `SELECT 1` on D1 (WP-1). Keep it that way.
- New table `error_log (id, at, method, path, status, message)`: `app.onError` records each unexpected error (message cut to 500 characters, never request bodies); keep the latest 1,000 rows (prune in the cron).
- New table `job_runs (id, job, started_at, finished_at, ok, message)`: `morningJob` wraps each job in try/catch, records a row, and one failing job never stops the next. (A `sync_runs` table exists for the GA/Ads syncs; reuse it only if it fits cleanly.)
- New notification event `system.problem` ("Something failed: server errors or a nightly job"), default on, raised at most once an hour when `error_log` gets new rows or a job fails (add it to `EVENTS` in `worker/src/notify.js`).
- `worker/src/setup.js`: new checks "No server errors in the last 24 hours" and "Every nightly job ran"; lower the website-silence threshold from 50 to 26 hours.
- Optional: if a `HEARTBEAT_URL` variable is set, call it after a night's jobs succeed (for an external monitor to alert on silence).

**Tests.** A route that throws records an `error_log` row and returns the JSON 500. A failing job records `ok = 0` and the next job in the same hour still runs. Setup shows the two new checks.

### WP-8 · A copy outside Cloudflare
Fix list row 10 · R1, R2, S12 (notes: ENG-1, ENG-9, ENG-10, DATA-9, SEC-12)

**Why.** Receipt photos and sample COAs are stored in D1 and left out of every backup (`worker/src/backups.js:46`), so only D1 Time Travel protects them (30 days now that Workers Paid is on, and inside the same Cloudflare account). Document files in R2 exist once. The nightly JSON copies sit in the same bucket as the documents, and the two parts are taken an hour apart, so a night marked complete can fail to restore.

**Change.**
- `docs/launch/backup-offsite.yml` (a workflow for James to place in a separate private repo that only the owners can reach, so the backup credentials stay out of this repository, which AI sessions can reach): daily at 11:30 UTC and on demand, `npx wrangler d1 export aragocor --remote --output=aragocor-<date>.sql` (one consistent snapshot that includes receipts and COAs) plus an rclone copy of R2's `documents/` prefix, both uploaded to the company storage James chooses. Secrets: `BACKUP_CF_API_TOKEN` (the narrowest scope that allows the D1 export), `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` (a read-only R2 token), and the destination's credentials. Never store backups as workflow artifacts. Keep 30 daily copies and the first of each month for a year.
- `worker/src/setup.js:267` and `client/src/pages/Users.jsx:191`: judge backups by the newest **complete** night (all parts present), not the newest date. `backups.js:104-110`: never keep a partial night as a month's archive.
- `worker/src/backups.js`: export `users.password_hash` as an unusable placeholder (the column is NOT NULL; `verifyPassword` rejects anything that isn't `pbkdf2:…`), so a restore means everyone sets a new password.
- Move the website's `inbound_key` into `connection_keys` via `worker/src/keys.js`, which backups already exclude. Update `leads.js:305-349` and `setup.js:225`.
  - The data move is a migration that only copies the key (`INSERT … ON CONFLICT DO NOTHING`) and leaves the `settings` row alone, so a rolled-back Worker still finds it.
  - The new code reads and writes only `connection_keys`, and the backup export skips the old `settings` row.
  - Clearing that row waits for A10.
- `docs/OPERATIONS.md`, the restore runbook:
  - the off-site copy and how to restore from it;
  - the missing "generate `schema.sql` first" step;
  - "record every migration as applied" (`npm run migrations:mark-applied`, Rule 2) before the restored database's first deploy;
  - a way back in, since restored passwords are placeholders: a script prints the `UPDATE` that sets one admin's password from a fresh hash, James runs it, and that admin resets the others.

**Tests.** A night with only part 1 is not the latest complete backup. The backup has no real password hash and no inbound key. The existing restore round trip still passes.

### WP-9 · Google Ads page and sync
Fix list row 11 · L4, L5; L3 waits until after the launch (notes: DATA-7, DATA-8; verification X2, X3)

**Why.** The card says "Google Ads, connected" even when it isn't (`client/src/components/AdsLoop.jsx:177`) and the page's banners ask people to submit spend for an approval that no longer exists (`client/src/pages/Ads.jsx:83-85`, `:373`, `:381`). The first sync sends only 30 days and overwrites a hand-typed month with part of a month; synced spend never raises the over-budget email; campaigns the sync creates have no budget, which silences that email for everyone.

**Change.**
- Wording: WP-12 runs earlier and its patch already fixes the title and the approval wording. Check that it did; if anything is left, the title follows the status, and "Log it in Expenses" replaces any approval wording.
- `client/src/adsScript.js:214`: when the system reports no synced days yet (add a `first_sync: true` flag to the `GET /api/ads/sync` answer), query 90 days with an explicit `segments.date BETWEEN 'YYYY-MM-DD' AND 'YYYY-MM-DD'`; otherwise `LAST_30_DAYS`.
- `worker/src/ads.js:125-132`: don't overwrite a month typed in by hand unless the synced days cover the whole month.
- After `ads.store()`, run the over-budget check (`adSpendChecked`, `worker/src/routes/marketing.js:153`) for the months touched. In `marketing.js:161`, an unbudgeted campaign raises its own "set a budget" warning instead of silencing the alert.
- Skip L3 (renaming the conversion status `sent` to `uploaded`) before the launch. `ads_conversions.status` has a CHECK constraint (`server/src/schema.js:841`), and changing it needs a table rebuild, which Rule 2 doesn't allow.

**Tests.** September typed in at $1,500, then a sync covering 20–30 Sep → September stays $1,500. Synced spend above the month's budget raises `ads.over_budget`. A campaign created by the sync raises "set a budget". The first-sync answer carries `first_sync`.
Add "paste the Google Ads script into Google Ads again" to "Needs James" in `STATUS.md` as due.

### WP-10 · Billing address on companies
Fix list row 14 · M8 (notes: FE-4)

**Why.** The company form has no address field (`client/src/pages/Customers.jsx:52-103`), although the server stores `address` (`worker/src/routes/masters.js:221`) and the PDFs print it. "Bill to" shows only the name, contact and country.

**Change.** A multi-line "Billing address" on the company form and in the company view; optional on Samples → "+ New account" (`client/src/pages/Samples.jsx:144-149`); a warning in the quote builder and the invoice document when it's empty ("Bill to will show only the name and country — add the address on the company"). Update `help.js`.

**Tests.** Saving a company with an address returns it; invoice data returns the address lines.

### WP-11 · "How to pay", the ton unit and the new documents
Fix list rows 12–13 · M2, M7, M9, M10, M11 (notes: FE-1, FE-3, FE-10 to FE-13, DATA-17). This no longer waits for James's decisions: the unit and the payment details become settings that he fills in on Settings → Brand.

**Why.** Invoices print a "Remittance" heading with nothing under it (`worker/src/routes/documents.js:143-144`, `remittance: []`). Documents print "tons" while the product settings say metric tonnes and the price list implies short tons. The PDFs use Times, Helvetica and Courier (Vietnamese names garble), faint 7.5 pt labels, ISO dates and columns that run together.

**Change.**
- `git apply docs/launch/patches/aragocor-documents-v2.patch`, then read `docs/launch/design/documents-and-mocks-notes.md`. It lists each template change, the font files to add under `client/public/fonts/`, and what the patch does not do. The fonts are Geist and Source Serif 4, both OFL-licensed; get them from their official repositories (github.com/vercel/geist-font, github.com/adobe-fonts/source-serif) or an npm package that ships the same files.
- Payment details: fields on the brand record, editable on Settings → Brand by executives and saved as a new brand version like every brand change. The fields are bank, routing, account, cheque payee, remit-to address, default terms, an optional tax note and an optional invoice footer. Leave them empty; never put real bank details in code or tests. `invoice-data` returns them instead of `remittance: []`.
- Server guard: issuing an invoice document fails with a clear message while payment details are missing (the patch exports `paymentGaps()` for the client; enforce the same rule in the Worker's issue path).
- Unit: a setting on Settings → Brand, "We sell by the", defaulting to metric ton.
  - Metric ton keeps today's maths, and documents print "t" with "t = metric ton (2,204.6 lb)".
  - Short ton uses 2,000 lb per ton: `LB_PER_TONNE` in `worker/src/services.js:960` reads the setting through one helper, the hints in `client/src/pages/Minerals.jsx:36` and `Samples.jsx:30` follow, and documents print "short ton".
- Update the 35 checks in `client/test/templates.test.jsx` that expect the old wording, and `server/test/documents.test.js:77` and `:91`.
- Render one real PDF of each template (invoice, a 40-line quote, a full data sheet) and check page 2: repeated headers, totals kept together. The patch was checked through an HTML stand-in, not the real PDF engine. If you can turn the PDFs into images, look at them.
- As soon as WP-11 deploys, tell James in the chat, and mark the Settings → Brand item in "Needs James" as due now: from then on, invoice documents can't be issued until the payment details are in.

**Tests.** `client` tests pass. Issuing an invoice document without payment details → 409. With the unit set to short ton, documents print "short ton" and the conversions use 2,000 lb.

### WP-12 · The v2 look
Design direction, "Order of work" step 1 (see `docs/launch/design/SPEC.md`). It runs second, right after WP-1, while the patch still applies cleanly.

**Why.** Keep the brand (teal, bone, sand, Source Serif titles) and use it with discipline: one working typeface, red only for what is late and yours, sentence-case labels, calmer tables, readable contrast. The patch is already built.

**Change.**
- `git apply --3way docs/launch/patches/aragocor-ui-restyle-v2.patch` (30 files under `client/src`). If earlier packages touched the same files, keep their behaviour and the patch's styling.
- `cd client && npm ci && npm run build` must pass: the patch was built and checked with esbuild and React 19 in a test harness, not the repo's Vite and React 18.
- If you can run the app locally (`wrangler dev` with a local D1 loaded from the files `worker/scripts/make-seed-sql.js` writes, plus a headless browser), check the pages as an admin, a manager and a staff user, at desktop width and at 390 px. Look at the screenshots yourself; don't commit them. The pages are:
  - Dashboard; Leads (list, board, insights, a company); Samples; Quotes (new quote with preview);
  - Documents; Invoices (detail and Generate); Marketing (both tabs); Expenses; Assets; Help;
  - every Settings page.

  Compare them with `docs/launch/design/` and `design/restyle-notes.md`. If you can't run the app, say so in the pull request.
- The patch renames some labels ("Notifications", "Launch checklist", "Log spend"): check `help.js` names them the same way.

**Done when.** Build and tests pass, and the pull request lists which pages were checked and how.

---

## After launch (first month)

Short specs. The autopilot runs them from 16 Oct in the order given in `AUTOPILOT.md`, section 8, writing a short plan at the top of each pull request.

- **A1 · Audit trail (S8).** An `audit_log` table (at, user, ip, method, path, entity, id, before/after JSON) written by middleware on every non-GET `/api` request, plus sign-in success and failure, password and role changes, key rotations, backup downloads and customer emails. Lock paid expenses (staff can't edit; managers give a reason). `payments.created_by`. Soft-delete customers instead of `DELETE`.
- **A2 · Sessions (S7, U1).** `users.session_version` carried in the token and checked in `authRequired` (`worker/src/auth.js:86-94`, the row is already read there); bumped on sign-out-everywhere, password change, admin reset and deactivation. Cookie `__Host-token`, SameSite=Strict. Renew the cookie when more than half its 12 hours are used.
- **A3 · Security headers (S11).** A content security policy on pages and API responses (report-only for a week first; check what react-pdf needs), `Permissions-Policy`; HSTS once on the company domain.
- **A4 · Company domain and accounts (R5, R12).** Follow "Custom-domain migration checklist" at the end of `notes/engineering-and-operations.md`: bring the new address up beside the old one, then move the website, mail links and both Google scripts one at a time. Then set `workers_dev = false`. The domain and account steps are James's; the autopilot starts on the code side only once he says the domain is ready.
- **A5 · Migrations, part 2 (R6).** WP-1 moved changes to existing tables into `worker/migrations/`. Finish the job:
  - Add a baseline migration that matches the live schema. Check it against the live database from a workflow that compares table and column names only, never data. On the live database the baseline is recorded as applied (Rule 2), never run.
  - Build the smoke test's database from the baseline plus the migrations.
  - Keep `SCHEMA` only if something still needs it.
- **A6 · Indexes and paging (R10).** Indexes on `invoices(customer_id)`, `documents(source_document_id)`, `invoice_items(invoice_id)`, `payments(invoice_id)`; paginate `/api/customers` and `/api/documents`; one `/api/needs-you` endpoint instead of 14 list fetches; "Showing 500 of N" where lists are capped.
- **A7 · Forms and errors (U1, U2).** `Modal` keeps a stack (Escape closes only the top one), asks before discarding a dirty form, and `beforeunload` guards open forms. An error boundary around `<Outlet/>` with a Reload button; reload on `vite:preloadError`; a 401 shows sign-in over the page instead of navigating away.
- **A8 · Accessibility (U3).** `Field` ties label and hint to its input (`useId`, `htmlFor`, `aria-describedby`); a shared `RowLink` makes list rows keyboard-openable; `Modal` traps and returns focus; a `FileButton` replaces hidden file inputs.
- **A9 · Design phase 2.** Companies, samples, quotes and invoices as pages (`/customers/:id` …), full-page builders with the preview beside the form, the grouped dashboard, card lists on phones. Targets: `docs/launch/design/mocks/` and `SPEC.md` ("Layout decisions").
- **A10 · Clean-up (R9, R11, R14, R15, U6).**
  - Port the server tests that matter to the Worker.
  - Move what the Worker and `make-seed-sql.js` still import from `server/` into `worker/`: `schema.js`, `seed.js`, `db.js` and the JSON configs.
  - Then remove `server/`, `Dockerfile`, `docker-compose*`, `render.yaml` and `deploy/`.
  - Correct the remaining docs and help, with a test that every button named in `help.js` exists.
  - Upgrade Vite to a supported major.
  - Clear the old `inbound_key` row from `settings` (WP-8), in a migration.
  - The business plan and payment exports (`docs/AragoCor_Minerals_Business_Plan.*`, `docs/exports/`) leave the repo only once James confirms he has them elsewhere. They stay in the Git history either way, so list that under "Needs James".
