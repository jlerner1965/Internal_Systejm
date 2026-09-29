# Prompts for Claude Code, in order

One Claude Code session per prompt, on this repository. Paste the whole block. After each pull request: review it, merge it, then run **Deploy to Cloudflare** from `main` (GitHub → Actions).

If a pull request says it put something in `worker/patches/live.sql`: deploy it first, then run **Follow-up after a database change** (at the end) before starting the next prompt.

Target dates are from the fix list in the audit doc.

---

## 0 · Baseline check (optional, before WP-1)

```
Read docs/launch/README.md and docs/launch/BRIEF.md. Don't change anything.
Run npm ci and npm test in worker/, client/ and server/, and tell me which suites pass on main today and what fails, with the error.
```

## 1 · WP-1 Deploy safety (by 1 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-1 (Deploy safety and platform config) only, on a new branch named launch/wp-1-deploy-safety.
It changes .github/workflows (a main-only deploy with no seed options, a test job the deploy needs, a new test workflow for pull requests), worker/wrangler.toml, worker/package.json and the docs, and deletes .github/workflows/fetch-brand.yml and brand-reference/.
There is no smoke test to add for this one: the new test workflow must run and pass on this pull request itself. If a test suite already fails on main, handle it the way the brief says.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 2 · WP-2 Customer email lockdown (by 6 Oct, before the Resend key goes in)

```
Read docs/launch/BRIEF.md and do work package WP-2 (Customer email and upload lockdown) only, on a new branch named launch/wp-2-email-lockdown.
Only managers may email documents, only documents the system generated can be emailed, replies go to a company address, and staff uploads can't be linked to invoices. Put the new tests in worker/test/smoke.mjs next to the "Documents to customers" section.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 3 · WP-3 Quote → invoice (by 6 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-3 (Quote → invoice carries freight, terms and reference) only, on a new branch named launch/wp-3-quote-to-invoice.
It adds customer_po and quote_document_id to the invoices table: add them to SCHEMA in server/src/schema.js and put the two ALTER TABLE statements in worker/patches/live.sql, as Rule 2 says. Put the read-only SQL check for invoices already converted from quotes in the pull request description.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

After it merges: deploy, then run **Follow-up after a database change**.

## 4a · WP-4 Invoice integrity, part 1 (by 9 Oct)

```
Read docs/launch/BRIEF.md and do the first half of work package WP-4 (Invoice integrity) only, on a new branch named launch/wp-4a-money:
money to the cent (rounded line totals everywhere, the half-cent tolerance, refusing zero-total invoices, and the one-off status recompute in worker/patches/live.sql), the payments race, writing an invoice and its lines in one batch, and the confirm dialogs for Void and payment Delete.
Leave "one quote, one invoice", "void together" and "no hard delete / numbering" for the second half.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

After it merges: deploy, then run **Follow-up after a database change**.

## 4b · WP-4 Invoice integrity, part 2 (by 9 Oct; needs WP-3 and 4a merged and deployed)

```
WP-3 and WP-4a are merged and deployed. Read docs/launch/BRIEF.md and do the second half of work package WP-4 (Invoice integrity) only, on a new branch named launch/wp-4b-invoices:
one quote makes one invoice (the partial unique index on invoices.quote_document_id goes in worker/patches/live.sql; the invoice, its lines and its register row written in one batch), voiding an invoice voids its documents, no documents for void invoices, no hard delete of invoices, and INV/EXP/SMP numbers from the doc_sequences counter so a number is never reused.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

After it merges: deploy, then run **Follow-up after a database change**.

## 5 · WP-5 Website lead intake (by 9 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-5 (Website lead intake) only, on a new branch named launch/wp-5-lead-intake.
No merging on blank, placeholder or Gmail-style company names; the public form never edits an existing customer; an ad click only moves with the same contact; every enquiry gets a next step and reopens a closed lead; duplicate and burst alerts are capped; machine keys only in headers, checked before the body is read, with size limits.
Put the read-only query that lists companies named after a free-mail domain in the pull request description, so I can split them by hand.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 6 · WP-6 Sign-in hardening (by 12 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-6 (Sign-in hardening, and ready for Cloudflare Access) only, on a new branch named launch/wp-6-sign-in.
Add the login_attempts index, a per-account limit across addresses, IPv6 /64 buckets, pruning in the hourly cron, a dummy hash for unknown users, the 12-character password rule, re-hashing driven by a PBKDF2_ITERATIONS variable (leave it at 40000 for now; I'll raise it once the Paid plan is on), and Cloudflare Access service-token headers in the deploy's Verify step when those secrets exist.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 7 · WP-7 Monitoring (by 12 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-7 (Know when something breaks) only, on a new branch named launch/wp-7-monitoring.
A health check that queries D1, an error_log table fed by the error handler, a job_runs record for every nightly job with failures isolated, a system.problem notification at most once an hour, two new Setup checks, and the website-silence threshold lowered to 26 hours. The new tables go in SCHEMA only (new tables need nothing in live.sql).
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 8 · WP-8 Off-site backups (by 12 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-8 (A copy outside Cloudflare) only, on a new branch named launch/wp-8-backups.
Write the off-site backup workflow to docs/launch/backup-offsite.yml (not .github/workflows; I'll install it where the credentials live), with clearly marked placeholders for the storage destination. In the app: Setup and the backup banner judge by the newest complete night, exports carry no password hashes and no inbound key (move the inbound key to connection_keys, with the data move in worker/patches/live.sql), and fix the restore runbook in docs/OPERATIONS.md.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

After it merges: deploy, then run **Follow-up after a database change**.

## 9 · WP-9 Google Ads page and sync (by 12 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-9 (Google Ads page and sync) only, on a new branch named launch/wp-9-google-ads.
Fix the "Google Ads, connected" title and the approval wording (skip this part if the v2 restyle from WP-12 is already merged), make the Ads script's first sync send 90 days, don't overwrite hand-typed months, and run the over-budget check after every sync, with its own warning for campaigns that have no budget. Skip the optional "uploaded" rename.
Say in the pull request that I must copy the Ads script into Google Ads again after this deploys.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 10 · WP-10 Billing address (by 13 Oct)

```
Read docs/launch/BRIEF.md and do work package WP-10 (Billing address on companies) only, on a new branch named launch/wp-10-billing-address.
A multi-line billing address on the company form and in the company view, optional on the sample request's new-account form, and a warning in the quote builder and the invoice document when it's missing.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 11 · WP-11 "How to pay", ton unit and new documents (by 13 Oct; after the decisions)

Replace `[METRIC TONNE or SHORT TON]` before pasting.

```
Read docs/launch/BRIEF.md and do work package WP-11 ("How to pay", the ton unit and the new documents) only, on a new branch named launch/wp-11-documents.
Our decision: we price per [METRIC TONNE or SHORT TON]. Payment details will be entered by an executive on Settings → Brand: build the fields, the invoice-data mapping and the server guard, but put no real bank details in code or tests.
Apply docs/launch/patches/aragocor-documents-v2.patch first, then follow docs/launch/design/documents-and-mocks-notes.md, including the font files and the test updates.
Follow "Rules for every change" in the brief. Run npm test in worker/ and client/ (and server/ if you changed it) until they pass.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

## 12 · WP-12 The v2 look (by 14 Oct, after the others)

```
Read docs/launch/BRIEF.md and do work package WP-12 (The v2 look) only, on a new branch named launch/wp-12-restyle.
Apply docs/launch/patches/aragocor-ui-restyle-v2.patch with git apply --3way; where it conflicts with earlier launch work, keep that work's behaviour and the patch's styling. Then run npm ci and npm run build in client/ and fix anything the real Vite build rejects.
If you can run the app, attach screenshots of the Dashboard, the Leads list, the Samples list and an invoice to the pull request; if you can't, say so and list what I should check by hand.
Follow "Rules for every change" in the brief. Run npm test in worker/ and client/ until they pass.
Then open a pull request that lists what changed, the tests you added, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets. If the brief doesn't match the code, stop and ask me instead of guessing.
```

---

## Follow-up after a database change

Use after WP-3, WP-4a, WP-4b and WP-8 (and any other pull request that filled `worker/patches/live.sql`), once it is deployed. Replace the number.

```
The database change from pull request #[NUMBER] is deployed.
On a new branch named launch/empty-live-sql, empty worker/patches/live.sql and move anything from it that must stay (for example an index) into SCHEMA in server/src/schema.js, as Rule 2 in docs/launch/BRIEF.md says.
Run npm test in worker/ until it passes, then open a pull request. Don't deploy.
```

## After launch (A1 to A10)

Replace the item and its name. These specs are short, so ask for a plan first.

```
Read docs/launch/BRIEF.md and do item A1 (Audit trail) from "After launch" only, on a new branch named launch/a1-audit-trail.
Its spec is short: plan it first, show me the plan here, and wait for my OK before writing code.
Follow "Rules for every change" in the brief. Run npm test in worker/ (and client/ or server/ if you changed them) until it passes.
Then open a pull request that lists what changed, the tests you added, anything you put in worker/patches/live.sql and the follow-up it needs, and anything left for James.
Don't deploy, don't touch production or GitHub/Cloudflare settings, and never print or commit secrets.
```
