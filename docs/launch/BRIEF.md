# Launch fixes — brief for Claude Code

Audit date 29 Sep 2026, against commit `2fe80dc`. Google Ads campaigns start **15 Oct 2026**, and real leads, quotes and invoices will flow through this system from then.

This brief turns the launch-readiness audit into work packages (WP-1 … WP-12, then A1 … A10 after launch). **Do one work package per branch and per pull request.** Each package says why it matters, what to change (with file:line at `2fe80dc`), the tests to add, and when it is done. Line numbers drift once earlier packages merge: search for the quoted code rather than trusting the number.

Supporting material in this folder:
- `notes/` — the four detailed audits (codes such as SEC-2, DATA-1, ENG-3, FE-4 are cited below), `verification.md` (an independent re-check; where it differs from an audit, it wins) and `screens-review.md`.
- `patches/` — two ready patches: `aragocor-ui-restyle-v2.patch` (WP-12) and `aragocor-documents-v2.patch` (WP-11).
- `design/` — `SPEC.md` (the decided design direction), static mock-ups and a specimen sheet.

---

## Rules for every change

1. **Production is `worker/` (Cloudflare Worker + D1 + R2) and `client/`.** The Express app in `server/` is not deployed and is now frozen: do not port changes into it. Two exceptions, because the Worker build reads them: `server/src/schema.js` is the D1 schema source (`worker/scripts/make-seed-sql.js` writes `worker/schema.sql` from it) and `server/src/*.json` configs are imported by the Worker. If a `server/test` breaks only because a shared file changed, update that test minimally and say so in the PR.
2. **Database changes.**
   - A new table, or a new `CREATE INDEX IF NOT EXISTS` on an existing column: add it to `SCHEMA` in `server/src/schema.js`. The deploy applies `schema.sql` on every run and it is idempotent.
   - A new column on an existing table: add it to the table's `CREATE TABLE` in `SCHEMA` (for fresh databases) **and** put `ALTER TABLE … ADD COLUMN …` in `worker/patches/live.sql` (for the live database). The deploy runs `schema.sql` **before** `live.sql`, so anything that depends on the new column (an index, a data update) must also go in `live.sql` in the same PR, not in `SCHEMA`. `ALTER TABLE ADD COLUMN` is not repeatable: after James deploys, open a follow-up PR that empties `live.sql` and moves any dependent index into `SCHEMA` (the pattern in `worker/DEPLOY.md`, "Updates").
   - `live.sql` currently holds two statements from 2026-09-28; both are idempotent, so leave them unless James says they have run.
3. **Query budget.** Until James confirms the Workers Paid plan is active, D1 allows 50 queries per request. Keep the smoke test's query-budget checks (`worker/test/smoke.mjs`, "Query budget") passing. Prefer one `batch()` for multi-row writes; `tx()` in `worker/src/db.js` is a no-op, so only `batch()` is atomic.
4. **Tests.** Add the tests each package lists to `worker/test/smoke.mjs` (it runs the real Worker in Node against a D1 stand-in; `cd worker && npm test` must end with `WORKER SMOKE TEST PASSED`). Run `cd client && npm test` when you touch `client/src/documents`. Run the server tests only if a shared file changed.
5. **Keep existing rules.** Money is computed on the server, never taken from the browser. Business dates come from `today()` / `addDays()` in `worker/src/validate.js` (California dates). Role checks live on the server; the UI only mirrors them. Follow the code's existing comment style (say why, in plain words).
6. **In-app help.** Any visible change to a button, rule or page also updates `client/src/help.js` (its own rule: a wrong guide is worse than none).
7. **Never** deploy, run anything against production, touch GitHub/Cloudflare settings, print or commit a secret, or delete data. Steps marked **James** are for him; list them in the PR description instead of doing them.
8. **PR description:** what changed, the tests added, any `live.sql` content (and the follow-up needed), and anything left for James.

---

## James does these (not Claude Code)

Listed so every session knows the state of things. They map to the fix list in the audit doc.

1. **Today.** GitHub → Actions → delete runs #11 and #12 ("Deploy to Cloudflare (real)") and any other run that seeded demo or real data; their logs print passwords. Everyone changes their password (key icon, foot of the menu). Then rotate the session secret: Cloudflare → Workers & Pages → aragocor → Settings → Variables and Secrets → `JWT_SECRET` → a new long random value (or `cd worker && openssl rand -hex 32 | npx wrangler secret put JWT_SECRET`); everyone signs in again. Then roll the Cloudflare API token(s): make a new one, update the repo secret, delete the old one.
2. **Today.** Cloudflare: upgrade to Workers Paid ($5 a month). Workers → aragocor → Settings → Domains & Routes: turn off Preview URLs; delete old versions if any are listed.
3. **This week.** GitHub Pro (or a company organisation on Team, which is where the repo should end up anyway) and protect `main`: pull requests only, the `test` check must pass, no force pushes.
4. **Decisions** (they unblock WP-11): metric tonne or short ton; payment terms, bank-transfer details, cheque payee, tax treatment and invoice footer wording (Nick); how the team signs in behind Cloudflare Access; retiring the shared `admin` login.
5. **Cloudflare Access** (Zero Trust, free up to 50 users), after WP-6: an application for the system's hostname allowing the team's emails; Bypass policies for `/api/inbound/*`, `/api/ads/sync`, `/api/ga4/push` and `/api/health` (they authenticate themselves or reveal nothing); a service token for the deploy's Verify step (WP-6 reads it). Test a real website lead, a Google Ads script Preview and the Google Analytics script before relying on it.
6. **Uptime monitor** (any free service) on `https://aragocor.jameslerner7.workers.dev/api/health` and `https://www.aragocorminerals.com/api/health`, alerting James and one company admin.
7. **Off-site backup storage** for WP-8: pick the destination (company Google Drive or a Backblaze B2 / S3 bucket with object lock) and create the credentials.
8. **After each merged PR:** Actions → Deploy to Cloudflare, from `main`. After a PR that fills `live.sql`: deploy, then merge its follow-up PR that empties it.
9. **After WP-9 deploys:** copy the Google Ads script again (Marketing → Google Ads → Script & settings) and paste it over the old one in Google Ads.
10. **Before the first invoice goes out:** fill in the payment details on Settings → Brand (WP-11).

---

## Before launch

Suggested order: WP-1 first (every later PR then runs the tests), then WP-2 … WP-10, WP-11 once the decisions are in, WP-12 last. WP-3 and WP-4 both touch `convertQuoteToInvoice`: do WP-4 after WP-3 merges.

### WP-1 · Deploy safety and platform config
Fix list rows 2–3 · S5, S6, S19, R7, R9, R11, R13, R14 (notes: ENG-4, ENG-6, ENG-12, ENG-13, ENG-15, ENG-17, ENG-19)

**Why.** Runs 1–25, including the go-live wipe, were deployed from AI working branches. The deploy runs no tests, carries on when the schema step fails, changes D1 before building the client, and still offers a data wipe and a demo seed that print passwords.

**Change.**
- `.github/workflows/deploy-cloudflare.yml`
  - First step: fail unless `github.ref == 'refs/heads/main'` ("Deploys run from main only"). This prevents accidents; branch protection (James, item 3) prevents misuse.
  - Remove the `seed` and `confirm_wipe` inputs and the whole "Seed data" step. Go-live is done; nothing in production should be able to wipe or reseed.
  - Schema step: delete the `else` that reports "skipped" (`:120-124`). A failed `schema.sql` must fail the run.
  - Order: checkout → `npm ci` (not `npm install`) → tests → build client → R2 bucket check → schema → `patches/live.sql` → deploy → verify.
  - A `test` job (Node 22): `npm ci && npm test` in `worker/`, `client/` and `server/`. The deploy job `needs: test`. If a suite already fails on `main` before your change, fix it when the fix is small; otherwise leave that suite out of CI with a comment saying why, and tell James in the PR.
  - Before `wrangler deploy`, record the current version id; if "Verify live" fails, run `npx wrangler rollback <that id> -y` (Cloudflare's own rollback: instant, leaves D1 and R2 alone).
- New `.github/workflows/test.yml`: the same test job on `pull_request` and on `push`.
- `worker/wrangler.toml`: `workers_dev = true` (explicit), `preview_urls = false`, and
  ```toml
  [observability]
  enabled = true
  head_sampling_rate = 1
  ```
- `worker/package.json`: `"engines": { "node": ">=22" }`.
- Delete `.github/workflows/fetch-brand.yml` (input pasted into the shell with a write token) and `brand-reference/`.
- Docs:
  - `docs/OPERATIONS.md` "A deploy went wrong": roll back with `npx wrangler rollback <version-id>` or the dashboard's Deployments → Rollback; never re-run an old run (it re-applies that commit's `live.sql`).
  - `worker/DEPLOY.md`: Time Travel is 7 days on Free and 30 on Paid (it says 30 in several places; also `worker/wipe.sql:3`); drop the published version-id list; correct "`patches/live.sql` is empty".
  - `README.md`: state that `server/` is frozen (not deployed; production logic lives in `worker/`), and fix "passwords hashed with scrypt" (the Worker uses PBKDF2).

**Done when.** The PR's own checks run the test workflow and pass; the deploy workflow has no seed inputs and stops on a non-`main` ref at its first step.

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
- `server/src/schema.js`, table `invoices`: add `customer_po TEXT` and `quote_document_id INTEGER REFERENCES documents(id)`. `worker/patches/live.sql`: the two `ALTER TABLE invoices ADD COLUMN …` statements (Rule 2).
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

**Change.**
- **Money to the cent (M3).** Everywhere an invoice total is computed, sum rounded lines: `SUM(ROUND(quantity * unit_price, 2))`. Grep `quantity * unit_price` in `worker/src` (at least `services.js:178-196` `invoiceTotals` and `invoiceStatusStatement`, `routes/invoices.js:11`, `routes/dashboard.js:27`, `notify.js:268`, `leads.js` list SQL, `routes/backup.js:157`). Status is paid when `paid >= total - 0.005`; the payment guard (`routes/invoices.js:78`) refuses only `amount > total - paid + 0.005`, and its message shows the rounded outstanding amount. Refuse to create an invoice whose total is 0. In `live.sql`, recompute every non-void invoice's status once with the same CASE.
- **One quote, one invoice (M4).** Enforce it on `invoices.quote_document_id` (from WP-3): in `live.sql`, `CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_per_quote ON invoices(quote_document_id) WHERE quote_document_id IS NOT NULL AND status != 'void';` (moved into `SCHEMA` by the follow-up PR). The "already converted" check (`documents.js:438-440`) queries `invoices`, not documents. Write the invoice, its lines and its register row in one `batch()` (lines can reference `(SELECT id FROM invoices WHERE invoice_number = ?)`); record the quote outcome and the Ads milestone only after the batch succeeds.
- **Void together (M5).** `POST /api/invoices/:id/void` (`routes/invoices.js:98-107`) also voids that invoice's issued documents in the same batch. Voiding an invoice-type document from Documents → refuse with "Void the invoice itself (Invoices → Void)". No document can be created, issued or emailed for a void invoice; hide Generate for void invoices (`client/src/pages/Invoices.jsx:278-284`).
- **No hard delete, no reused numbers (M6).** Remove `DELETE /api/invoices/:id` (`routes/invoices.js:109-118`) and its button (`Invoices.jsx:206-213`); void is the way out. Replace `nextDocNumber` (`services.js:20-28`, "highest so far + 1") for INV, EXP and SMP numbers with the counter in `worker/src/doc-numbering.js` (`doc_sequences`, compare-and-swap), seeded from the current maximum per prefix and year so existing numbers continue. Update help.js ("Fixing a mistake").
- **Payments race (M14).** Record a payment with a conditional insert in the same batch as the status update (`INSERT INTO payments … SELECT … WHERE <total> - <paid> >= ? - 0.005`) and check `changes`: 0 → 409.
- **Confirmations (M13).** Invoice Void (`Invoices.jsx:205`) and payment Delete (`:174`) ask first, naming the invoice ("Void INV-2026-0041? This can't be undone."), styled as danger buttons.
- **Line inserts (R16).** `POST /api/invoices` (`routes/invoices.js:55-60`) writes the invoice and all its lines in one batch, not one query per line (today an invoice of about 44 lines breaks the 50-query limit).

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

**Why.** Sign-in is password-only on the open internet. Failures are counted per IP address and username, so rotating addresses gets around the limit (IPv6 gives a single machine billions). Every failure scans `login_attempts` with no index: about 3,200 failures in 15 minutes use up D1's daily reads on the Free plan.

**Change.**
- `server/src/schema.js`: `CREATE INDEX IF NOT EXISTS login_attempts_first_at ON login_attempts(first_at);` (after the table at `:637`).
- `worker/src/routes/auth-routes.js`:
  - Keep the per-address counter, but bucket IPv6 addresses by /64.
  - Add a per-username counter across all addresses: 20 failures in an hour → 429 "Too many attempts on this account. Try again in an hour or ask an admin."
  - Prune old rows in the hourly cron (`worker/src/morning.js`) instead of on every failure.
  - When the username doesn't exist, still run PBKDF2 against a fixed dummy hash, so timing doesn't reveal which usernames exist.
- Password rules (`auth-routes.js:64`, `worker/src/routes/users.js:22` and `:63`): at least 12 characters, not in a short list of common passwords (ship a top-200 list in code), not containing the username. Existing passwords keep working until changed.
- Iterations (`worker/src/auth.js:9`): read `PBKDF2_ITERATIONS` from the environment (default 40000). On a successful sign-in, if the stored hash uses fewer iterations than configured, re-hash and save. James sets it to 100000 in `wrangler.toml` `[vars]` once the Paid plan is active (Workers refuses more than 100,000).
- Access-ready deploy check: in "Verify live" (`deploy-cloudflare.yml`), when secrets `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` exist, send them as `CF-Access-Client-Id` / `CF-Access-Client-Secret` headers on the health, login-probe and page requests.

**Tests.** 21 failures for one username spread across 3 addresses → 429. The index is in the generated `schema.sql`. A sign-in for a missing user runs the hash (assert via a spy or counter). A new password of 11 characters, a common one, or one containing the username → 400. With `PBKDF2_ITERATIONS=100000`, a successful sign-in on a 40000 hash rewrites it at 100000.

### WP-7 · Know when something breaks
Fix list row 9 · R3 (notes: ENG-2)

**Why.** Errors only reach `console.error` (`worker/src/index.js:139-143`); the nightly jobs leave no record (`morning.js:15-21`); `/api/health` never touches the database (`index.js:87`); Setup turns amber only after 50 hours without the website's morning check (`worker/src/setup.js:94`). Leads could stop arriving for two days with nobody told.

**Change.**
- `/api/health`: run `SELECT 1` on D1 and return `{ ok: true, db: true }`, or 503 when it fails.
- New table `error_log (id, at, method, path, status, message)`: `app.onError` records each unexpected error (message cut to 500 characters, never request bodies); keep the latest 1,000 rows (prune in the cron).
- New table `job_runs (id, job, started_at, finished_at, ok, message)`: `morningJob` wraps each job in try/catch, records a row, and one failing job never stops the next. (A `sync_runs` table exists for the GA/Ads syncs; reuse it only if it fits cleanly.)
- New notification event `system.problem` ("Something failed: server errors or a nightly job"), default on, raised at most once an hour when `error_log` gets new rows or a job fails (add it to `EVENTS` in `worker/src/notify.js`).
- `worker/src/setup.js`: new checks "No server errors in the last 24 hours" and "Every nightly job ran"; lower the website-silence threshold from 50 to 26 hours.
- Optional: if a `HEARTBEAT_URL` variable is set, call it after a night's jobs succeed (for an external monitor to alert on silence).

**Tests.** `/api/health` queries D1. A route that throws records an `error_log` row and returns the JSON 500. A failing job records `ok = 0` and the next job in the same hour still runs. Setup shows the two new checks.

### WP-8 · A copy outside Cloudflare
Fix list row 10 · R1, R2, S12 (notes: ENG-1, ENG-9, ENG-10, DATA-9, SEC-12)

**Why.** Receipt photos and sample COAs are stored in D1 and left out of every backup (`worker/src/backups.js:46`), so only 7 days of Time Travel protect them. Document files in R2 exist once. The nightly JSON copies sit in the same bucket as the documents, and the two parts are taken an hour apart, so a night marked complete can fail to restore.

**Change.**
- `docs/launch/backup-offsite.yml` (a workflow for James to place, ideally in a separate private repo only the owners can reach): daily at 11:30 UTC and on demand, `npx wrangler d1 export aragocor --remote --output=aragocor-<date>.sql` (one consistent snapshot that includes receipts and COAs) plus an rclone copy of R2's `documents/` prefix, both uploaded to the company storage James chooses. Secrets: `BACKUP_CF_API_TOKEN` (the narrowest scope that allows the D1 export), `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` (a read-only R2 token), and the destination's credentials. Never store backups as workflow artifacts. Keep 30 daily copies and the first of each month for a year.
- `worker/src/setup.js:267` and `client/src/pages/Users.jsx:191`: judge backups by the newest **complete** night (all parts present), not the newest date. `backups.js:104-110`: never keep a partial night as a month's archive.
- `worker/src/backups.js`: export `users.password_hash` as an unusable placeholder (the column is NOT NULL; `verifyPassword` rejects anything that isn't `pbkdf2:…`), so a restore means everyone sets a new password. Move the website's `inbound_key` out of `settings` and into `connection_keys` via `worker/src/keys.js` (backups already exclude it): update `leads.js:305-349` and `setup.js:225`, with a `live.sql` data move.
- `docs/OPERATIONS.md`: the off-site copy and how to restore from it; add the missing "generate `schema.sql` first" step to the restore runbook.

**Tests.** A night with only part 1 is not the latest complete backup. The backup has no real password hash and no inbound key. The existing restore round trip still passes.

### WP-9 · Google Ads page and sync
Fix list row 11 · L4, L5, optional L3 (notes: DATA-7, DATA-8; verification X2, X3)

**Why.** The card says "Google Ads, connected" even when it isn't (`client/src/components/AdsLoop.jsx:177`) and the page's banners ask people to submit spend for an approval that no longer exists (`client/src/pages/Ads.jsx:83-85`, `:373`, `:381`). The first sync sends only 30 days and overwrites a hand-typed month with part of a month; synced spend never raises the over-budget email; campaigns the sync creates have no budget, which silences that email for everyone.

**Change.**
- Wording: skip if WP-12 is already merged (the restyle patch includes it). Otherwise a title that follows the status, and "Log it in Expenses" instead of any approval wording.
- `client/src/adsScript.js:214`: when the system reports no synced days yet (add a `first_sync: true` flag to the `GET /api/ads/sync` answer), query 90 days with an explicit `segments.date BETWEEN 'YYYY-MM-DD' AND 'YYYY-MM-DD'`; otherwise `LAST_30_DAYS`.
- `worker/src/ads.js:125-132`: don't overwrite a month typed in by hand unless the synced days cover the whole month.
- After `ads.store()`, run the over-budget check (`adSpendChecked`, `worker/src/routes/marketing.js:153`) for the months touched. In `marketing.js:161`, an unbudgeted campaign raises its own "set a budget" warning instead of silencing the alert.
- Optional (L3): rename the conversion status `sent` to `uploaded`, and offer each conversion again for 7 days (order ids stop Google counting it twice).

**Tests.** September typed in at $1,500, then a sync covering 20–30 Sep → September stays $1,500. Synced spend above the month's budget raises `ads.over_budget`. A campaign created by the sync raises "set a budget". The first-sync answer carries `first_sync`.

### WP-10 · Billing address on companies
Fix list row 14 · M8 (notes: FE-4)

**Why.** The company form has no address field (`client/src/pages/Customers.jsx:52-103`), although the server stores `address` (`worker/src/routes/masters.js:221`) and the PDFs print it. "Bill to" shows only the name, contact and country.

**Change.** A multi-line "Billing address" on the company form and in the company view; optional on Samples → "+ New account" (`client/src/pages/Samples.jsx:144-149`); a warning in the quote builder and the invoice document when it's empty ("Bill to will show only the name and country — add the address on the company"). Update `help.js`.

**Tests.** Saving a company with an address returns it; invoice data returns the address lines.

### WP-11 · "How to pay", the ton unit and the new documents
Fix list rows 12–13 · M2, M7, M9, M10, M11 (notes: FE-1, FE-3, FE-10 to FE-13, DATA-17). **Wait for James's decisions** (unit; payment details).

**Why.** Invoices print a "Remittance" heading with nothing under it (`worker/src/routes/documents.js:143-144`, `remittance: []`). Documents print "tons" while the product settings say metric tonnes and the price list implies short tons. The PDFs use Times, Helvetica and Courier (Vietnamese names garble), faint 7.5 pt labels, ISO dates and columns that run together.

**Change.**
- `git apply docs/launch/patches/aragocor-documents-v2.patch`, then read `docs/launch/design/documents-and-mocks-notes.md`: it lists each template change, the font files to add under `client/public/fonts/` (Geist and Source Serif 4, OFL-licensed, from their official repositories) and what the patch does not do.
- Payment details: fields on the brand record (bank, routing, account, cheque payee, remit-to address, default terms) editable on Settings → Brand by executives, saved as a new brand version like every brand change; `invoice-data` returns them instead of `remittance: []`.
- Server guard: issuing an invoice document fails with a clear message while payment details are missing (the patch exports `paymentGaps()` for the client; enforce the same rule in the Worker's issue path).
- Unit, per James's decision. Metric: keep the maths and print "t" with "t = metric ton (2,204.6 lb)". Short ton: `LB_PER_TONNE` becomes 2000 in `worker/src/services.js:960`, the hint in `client/src/pages/Minerals.jsx:36` and `Samples.jsx:30` follow, and documents print "short ton".
- Update the 35 checks in `client/test/templates.test.jsx` that expect the old wording, and `server/test/documents.test.js:77` and `:91`.
- Render one real PDF of each template (invoice, a 40-line quote, a full data sheet) and check page 2: repeated headers, totals kept together. The patch was checked through an HTML stand-in, not the real PDF engine.

**Tests.** `client` tests pass. Issuing an invoice document without payment details → 409.

### WP-12 · The v2 look
Design direction, "Order of work" step 1 (see `docs/launch/design/SPEC.md`)

**Why.** Keep the brand (teal, bone, sand, Source Serif titles) and use it with discipline: one working typeface, red only for what is late and yours, sentence-case labels, calmer tables, readable contrast. The patch is already built.

**Change.**
- `git apply --3way docs/launch/patches/aragocor-ui-restyle-v2.patch` (30 files under `client/src`). If earlier packages touched the same files, keep their behaviour and the patch's styling.
- `cd client && npm ci && npm run build` must pass: the patch was built and checked with esbuild and React 19 in a test harness, not the repo's Vite and React 18.
- Click through as an admin, a manager and a staff user, at desktop width and at 390 px: Dashboard, Leads (list, board, insights, a company), Samples, Quotes (new quote with preview), Documents, Invoices (detail and Generate), Marketing (both tabs), Expenses, Assets, Help, every Settings page. Compare with `docs/launch/design/` and `design/restyle-notes.md`.
- The patch renames some labels ("Notifications", "Launch checklist", "Log spend"): check `help.js` names them the same way.

**Done when.** Build and tests pass; the PR includes screenshots of the Dashboard, the Leads list, the Samples list and an invoice.

---

## After launch (first month)

Short specs; expand each into its own PR when its time comes.

- **A1 · Audit trail (S8).** An `audit_log` table (at, user, ip, method, path, entity, id, before/after JSON) written by middleware on every non-GET `/api` request, plus sign-in success and failure, password and role changes, key rotations, backup downloads and customer emails. Lock paid expenses (staff can't edit; managers give a reason). `payments.created_by`. Soft-delete customers instead of `DELETE`.
- **A2 · Sessions (S7, U1).** `users.session_version` carried in the token and checked in `authRequired` (`worker/src/auth.js:86-94`, the row is already read there); bumped on sign-out-everywhere, password change, admin reset and deactivation. Cookie `__Host-token`, SameSite=Strict. Renew the cookie when more than half its 12 hours are used.
- **A3 · Security headers (S11).** A content security policy on pages and API responses (report-only for a week first; check what react-pdf needs), `Permissions-Policy`; HSTS once on the company domain.
- **A4 · Company domain and accounts (R5, R12).** Follow "Custom-domain migration checklist" at the end of `notes/engineering-and-operations.md`: bring the new address up beside the old one, then move the website, mail links and both Google scripts one at a time. Then set `workers_dev = false`.
- **A5 · D1 migrations (R6).** `migrations_dir` on the D1 binding, a baseline from `wrangler d1 export aragocor --remote --no-data`, `wrangler d1 migrations apply` in the deploy, the smoke test built from the migrations; retire `live.sql`.
- **A6 · Indexes and paging (R10).** Indexes on `invoices(customer_id)`, `documents(source_document_id)`, `invoice_items(invoice_id)`, `payments(invoice_id)`; paginate `/api/customers` and `/api/documents`; one `/api/needs-you` endpoint instead of 14 list fetches; "Showing 500 of N" where lists are capped.
- **A7 · Forms and errors (U1, U2).** `Modal` keeps a stack (Escape closes only the top one), asks before discarding a dirty form, and `beforeunload` guards open forms. An error boundary around `<Outlet/>` with a Reload button; reload on `vite:preloadError`; a 401 shows sign-in over the page instead of navigating away.
- **A8 · Accessibility (U3).** `Field` ties label and hint to its input (`useId`, `htmlFor`, `aria-describedby`); a shared `RowLink` makes list rows keyboard-openable; `Modal` traps and returns focus; a `FileButton` replaces hidden file inputs.
- **A9 · Design phase 2.** Companies, samples, quotes and invoices as pages (`/customers/:id` …), full-page builders with the preview beside the form, the grouped dashboard, card lists on phones. Targets: `docs/launch/design/mocks/` and `SPEC.md` ("Layout decisions").
- **A10 · Clean-up (R9, R11, R14, R15, U6).** Port the server tests that matter to the Worker, then remove `server/`, `Dockerfile`, `docker-compose*`, `render.yaml` and `deploy/`; correct the remaining docs and help (a test that every button named in `help.js` exists); upgrade Vite to a supported major; move the business plan and payment exports out of the repo.
