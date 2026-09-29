# AragoCor internal system: data integrity and business logic audit

Scope: `worker/` (production), plus `client/` where money is computed, displayed or printed. `server/` is mentioned only where it behaves differently in a way that matters. Audited 2026-09-29, read-only.

## How this was verified

Most findings below were reproduced end to end, not just read. The real `worker/src` modules (services, documents, leads, ads, notify, backups, doc-numbering) ran in Node 22 against an in-memory `node:sqlite` database. It was built from `server/src/schema.js` and dressed up as a D1 binding, the same way `worker/test/smoke.mjs` does it. Hono was not needed because only the service modules were driven, and route guards were copied line for line where a finding depends on them. The scripts are in the scratchpad next to this file:

- `harness.mjs` builds the D1 and R2 shims. A D1 batch runs atomically, as it does on Cloudflare.
- `t1_money.mjs` covers T1–T5.
- `t2_leads_ads.mjs` covers T6–T10.
- `t3_backup_jobs.mjs` covers T11–T14.
- `t4_races.mjs` covers T15–T17.
- `t5_void.mjs` covers T18.
- `money.mjs` estimates how often the rounding problem occurs.

Run them with `node --disable-warning=ExperimentalWarning t1_money.mjs`. The output quoted below is real output from these runs.

Severity key:

- **Blocker:** must fix before the team relies on it with real data.
- **High:** fix in the first weeks.
- **Medium:** quality.
- **Low:** polish.

---

### DATA-1 Converting a quote to an invoice drops the freight and the payment terms
- Severity: **Blocker**
- Evidence:
  - The quote total includes freight. `worker/src/documents.js:173-176`: `const freight = … Number(p.freight)` then `const total = round2(subtotal + (freight || 0));`. The builder has a Freight field (`client/src/components/QuoteBuilder.jsx:99-100, 247`), and the PDF prints "Freight" and "Quoted total" (`client/src/documents/templates/Quote.tsx:189-203`).
  - Conversion copies only the lines. `documents.js:470-473`: `await batch(payload.lines.map((l) => ({ sql: 'INSERT INTO invoice_items …`. `freight` is never read.
  - There is no due date unless someone types one. `documents.js:456`: `const dueDate = opts.due_date || null;`. The dialog's "Due date" is "Optional" and blank (`client/src/pages/Quotes.jsx:64, 92`). The quote's "Net 30 from invoice date" is not carried across.
  - Google Ads is told the quote value. `documents.js:492`: `ads.milestone(customerId, 'quote_accepted', { value: quote.amount })`.
  - `server/src/documents.js:533-538` has the same defect.
- What goes wrong: T2 ran a quote for 20 t × $300 plus $1,850 freight. It was issued as QTE-2026-0001 for $7,850, accepted and converted. INV-2026-0002 came out at **$6,000**, with `due_date = null`, while Google Ads was sent a value of **$7,850**. Invoices cannot be edited (there is no PUT on `/api/invoices`), so the freight can only be recovered by voiding the invoice and keying a new one by hand. The invoice PDF says "Terms: On receipt" and shows an empty DUE line. Because there is no due date, the invoice never becomes overdue, so no reminder email is sent and it never appears in Needs you.
- Fix:
  - In `convertQuoteToInvoice`, add a "Freight" invoice line (quantity 1, unit price = `payload.freight`) whenever freight is greater than 0.
  - Parse the net days from `payload.terms`, or have the dialog prefill the due date as issue date + 30 and require it.
  - Send the invoice total as the `quote_accepted` value, or document that it deliberately includes freight.
  - Check existing converted invoices against their quotes (`notes LIKE 'Converted from quote%'`).
- Effort: S

### DATA-2 Paying the amount printed on the invoice leaves it "partial" permanently
- Severity: **Blocker**
- Evidence:
  - Status and balance use the unrounded line math. `worker/src/services.js:191-193`: `>= (SELECT IFNULL(SUM(quantity * unit_price), 0) FROM invoice_items …) - 1e-9`. The same unrounded sum is used in `invoiceTotals` (`services.js:178-181`), the invoice list (`routes/invoices.js:11`), the dashboard (`routes/dashboard.js:27`) and the sweep (`notify.js:268`).
  - The PDF prints lines rounded to cents. `worker/src/routes/documents.js:118-120`: `amount: Math.round(it.quantity * it.unit_price * 100) / 100` and `subtotal = Math.round(lines.reduce(...))`. The QuickBooks export also rounds each line (`routes/backup.js:157`).
  - The last fraction of a cent cannot be paid off. The guard `if (b.amount > total - paid + 1e-9)` (`routes/invoices.js:78`) refuses $0.01, and the form's hint shows `Outstanding: ${fmtMoney(balance)}`, which is "$0.00" (`client/src/pages/Invoices.jsx:189`).
- What goes wrong: T1 used one line, 21.35 t × $42.15. The PDF total is $899.90 and the stored total is $899.9025. After recording $899.90, the status is **partial**, a further $0.01 payment is refused, and no `customer_paid` conversion is ever recorded. The invoice then:
  - stays in receivables;
  - turns overdue after its due date, which triggers an "invoice past due" email and a Needs you line saying "$0";
  - never sends the Google Ads "Customer paid" conversion, which is the main value signal for the Oct 15 launch;
  - disagrees with QuickBooks, where the exported lines total $899.90 and the invoice is settled.

  With fractional tonnage (two decimals) and prices in cents, **46.5%** of single-line invoices end up stuck (`money.mjs`, 100k samples). Related: an invoice whose lines are all $0 can never become paid (the CASE requires a total above 0) and becomes overdue for $0.
- Fix:
  - Put the money rule in one place. Round each line to cents in SQL wherever totals are computed (`SUM(ROUND(quantity * unit_price, 2))`), or store a rounded `amount` column on `invoice_items`.
  - Compare with a half-cent tolerance: status `paid >= total - 0.005`, and the route guard `amount > total - paid + 0.005`.
  - Treat a total of 0 as paid, or refuse zero-total invoices.
  - Run a one-off recompute of every invoice's status.
- Effort: M

### DATA-3 One quote can produce two live invoices
- Severity: **High**
- Evidence:
  - The "already converted" check looks at documents, not invoices, and ignores voided ones. `worker/src/documents.js:438-440`: `SELECT id, doc_number FROM documents WHERE source_document_id = ? AND doc_type = 'invoice' AND status != 'void'`.
  - The steps are separate writes. `documents.js:461-468` inserts the invoice, `:470-473` batches the items (only this step has a compensating delete, at `:474-476`), `:479-485` runs `createDocument(...)`, then the outcome and the Ads milestone follow. `db.js:86-88`: `tx()` is a no-op.
  - `server/` differs: the same steps run inside a real `tx()` there (`server/src/documents.js:522`), so the partial-failure case is Worker-only.
- What goes wrong:
  - **T10:** a D1 error on `INSERT INTO documents` (a transient failure, the 50-query cap, a timeout) left INV-2026-0001 in Sales with no link to the quote. The quote still offered "Raise invoice" (`converted_to_number = null`), and the retry created INV-2026-0002. Result: two unpaid $7,000 invoices.
  - **T3:** a normal UI path. A manager issues the converted invoice's PDF, then voids the document with the placeholder reason the app suggests ("Superseded by a corrected invoice", `client/src/pages/Documents.jsx:157`). "Raise invoice" comes back, and converting again gives INV-2026-0003 while INV-2026-0002 stays **unpaid** in receivables.
- Fix:
  - Add `invoices.quote_document_id` with a unique index `WHERE status != 'void'`, and make the check query `invoices`.
  - Write the invoice, its items and the document row in one `batch()`. Items and the document can reference the new invoice with `(SELECT id FROM invoices WHERE invoice_number = ?)`, because the number is known before the batch.
  - Record the outcome and Ads milestone after the batch succeeds.
- Effort: M

### DATA-4 Voiding an invoice and voiding its document never affect each other
- Severity: **High**
- Evidence:
  - Voiding the invoice touches only the invoice. `worker/src/routes/invoices.js:106`: `UPDATE invoices SET status = 'void' WHERE id = ?`.
  - Voiding the document touches only the document. `worker/src/documents.js:535`: `UPDATE documents SET status = 'void' …`.
  - Emailing checks only the document. `documents.js:624`: `if (doc.status !== 'issued')`.
  - Generating a document never checks the invoice's status. `priceDocument` (`documents.js:149-159`) and the Generate button (`client/src/pages/Invoices.jsx:278-284`) are offered on every row, and the invoice PDF never prints a status (`client/src/documents/templates/Invoice.tsx`).
  - The document number is `UNIQUE` (`server/src/schema.js:430`) and an invoice document always takes the invoice's number (`documents.js:256`).
- What goes wrong:
  - **T18:** after INV-2026-0001 was voided in Sales, its document stayed **issued**, and "Email to customer" is still offered for it on the Documents page (`client/src/pages/Documents.jsx:277-278`). A void invoice (INV-2026-0002) was given a brand-new issued PDF with no "VOID" mark.
  - Going the other way (T3), voiding the document leaves the Sales invoice counted as a receivable and chased when overdue.
  - **T4:** after an invoice's document is voided, Generate offers a new draft (`client/src/components/InvoiceDocument.jsx:50`). Issuing it fails with `UNIQUE constraint failed: documents.doc_number`, which reaches the user as a bare 500. The PDF has already been written to R2 by then, leaving an orphan object.
- Fix:
  - Voiding an invoice voids its issued documents in the same batch. Voiding an invoice-type document either refuses ("void the invoice") or voids the invoice too, when it has no payments.
  - Refuse to create or issue a document for a void invoice.
  - Print "VOID" on the PDF when the status is void.
  - To regenerate an invoice document, use Reissue, or make the uniqueness `UNIQUE(doc_number) WHERE status != 'void'`.
- Effort: M

### DATA-5 Deleting an invoice hands its number out again
- Severity: **High**
- Evidence:
  - Managers can hard-delete an invoice. `worker/src/routes/invoices.js:110-118` (`DELETE FROM invoices WHERE id = ?`), exposed as a "Delete" button in `client/src/pages/Invoices.jsx:206-213`.
  - Numbers are "highest so far + 1". `worker/src/services.js:20-28`: `MAX(CAST(substr(${column}, -4) AS INTEGER)) … seq = (row?.maxSeq || 0) + 1`.
  - Expenses (`EXP-`, `services.js:568`, deleted at `routes/expenses.js:173`) and samples (`SMP-`, `services.js:972-979`, admin delete at `routes/samples.js:420-428`) use the same scheme.
  - `server/` is the same.
- What goes wrong: **T5:** INV-2026-0004 was issued as a PDF, then deleted. The next invoice was numbered **INV-2026-0004** again, while the register still holds the issued PDF with that number. The customer can now hold two different invoices with the same number. The new invoice's document can never be issued (the UNIQUE failure from DATA-4). QuickBooks already has the old INV-2026-0004 if it was exported. Expense numbers in QuickBooks `RefNumber` collide the same way.
- Fix:
  - Remove hard delete for invoices; void only. At minimum, refuse deletion once a document exists or the invoice has been exported.
  - Allocate INV, EXP and SMP numbers from a counter (`doc_sequences`, using the compare-and-swap already written in `doc-numbering.js`) so a number is never reissued.
- Effort: S to remove delete; M for the counters

### DATA-6 Website leads with no company name, or a placeholder one, are merged into one company
- Severity: **High**
- Evidence:
  - With no company, the email domain becomes the company name. `worker/src/leads.js:418`: `const companyName = name || (email ? email.split('@')[1] : null) || person;`.
  - Matching is by name first, then email. `leads.js:422-423`: `WHERE lower(name) = lower(?)`, then `WHERE lower(email) = lower(?)`.
  - The free-mail list `FREE_MAIL` (`leads.js:47`) exists but is only used for scoring.
  - A newer click replaces the stored one. `leads.js:386`: `gclid = CASE WHEN excluded.click_at IS NOT NULL THEN excluded.gclid …`.
  - `server/src/leads.js:447` is the same.
- What goes wrong: **T6:**
  - Alice (alice.reef@gmail.com, aquarium hobbyist) and Bob (bob.farms@gmail.com, 40 t for poultry, arrived from an ad click) became **one company named "gmail.com"**. It has both contacts, Alice's email as the company email, and **Bob's click as the company's click**. Every later milestone for "gmail.com" (Alice's sample, anyone's quote) is uploaded to Google against Bob's click.
  - Leads entering "N/A" and "n/a" also merged.
  - The team was notified with "gmail.com filled in the website form again".
  - A second, lesser point: first-touch UTMs are kept one field at a time (`COALESCE`, `leads.js:379-385`), so one visit's source can be stored beside another visit's campaign.
- Fix:
  - When no company is given, or the email domain matches `FREE_MAIL`, name the company after the person.
  - Treat placeholder names (n/a, na, none, -, self, individual, personal, home, private) as missing.
  - Match by email (company email, then contacts) before matching by name.
  - Replace the attribution click only when the enquiry's email matches the company's existing contact.
  - Split any existing "gmail.com"-style companies by hand.
- Effort: S–M

### DATA-7 Google Ads conversions are marked "sent" before Google has accepted them
- Severity: **High**
- Evidence:
  - The script reports every row as sent right after `upload.apply()`. `client/src/adsScript.js:201-202`: `upload.apply(); return list.map(function (c) { return c.id; });`.
  - The Worker then marks them sent, and they are never offered again. `worker/src/ads.js:148, 222`: `UPDATE ads_conversions SET status = 'sent' … WHERE status = 'pending' AND id IN (…)`.
  - The script has no way to learn which rows Google rejected.
- What goes wrong: a rejected row (for example "conversion action not found or not enabled", an expired or unknown click, a conversion time before the click) disappears from the queue as if it had worked. The Ads page counts it as sent. The only recovery is a manual "send the last 30 days again".
- **Unverified:** that `apply()` hands the file off asynchronously, with row results only visible under Bulk actions → Uploads. Google's reference page could not be fetched here. The code-side fact is verified: nothing checks the outcome.
- Fix:
  - Rename the state to "uploaded".
  - Keep each conversion eligible for re-upload for 7 days after its first upload; this is safe because order ids let Google de-duplicate.
  - Have the script read Google's offline-conversion diagnostics (the `offline_conversion_upload_*_summary` report resources) and post failures back to Setup.
- Effort: M

### DATA-8 Google Ads sync: the first sync overwrites hand-entered months, and synced spend never raises the over-budget email
- Severity: **High**
- Evidence:
  - The script sends only the last 30 days. `client/src/adsScript.js:214`: `DURING LAST_30_DAYS`.
  - The rollup recomputes whole months from whatever days are stored and overwrites the month's row. `worker/src/ads.js:125-132`: `ROUND(SUM(d.cost), 2) … ON CONFLICT (campaign_id, month) DO UPDATE SET … cost = excluded.cost`.
  - The over-budget email runs only when a person saves a month by hand. `worker/src/routes/marketing.js:124`: `after: (row, c) => adSpendChecked(...)`.
  - It is skipped whenever any campaign lacks a budget (`marketing.js:161`: `totals.unbudgeted > 0`), and campaigns the sync creates have none (`ads.js:111-115`).
- What goes wrong: **T8:** September was typed in at $1,500. The first sync on Oct 20 set September to **$550** (Sep 20–30 only); the person's note was kept. A sync-created "Generic aragonite" campaign spent $1,710 in October with no budget, and **0 over-budget emails** were raised. The same overwrite happens again whenever the script stops for more than 30 days.
- Fix:
  - Have the script send 90 days on its first run.
  - In the rollup, do not overwrite a month the stored days do not fully cover (`MIN(date) > month-01`) while a hand-entered row exists.
  - Call the over-budget check at the end of `ads.store()` for the months touched.
  - Treat an unbudgeted campaign as its own warning ("set a budget") instead of silencing the alert.
- Effort: M

### DATA-9 Nightly backups: a "complete" night may not restore, partial nights look healthy, and some data is never backed up
- Severity: **High**
- Evidence:
  - Parts are taken an hour apart. `worker/src/backups.js:51-52` (`PART_SIZE = 30`, 50 tables, so `PARTS = 2`); `morning.js:20` runs part 1 at 10:00 UTC and part 2 at 11:00. Each table is a separate `SELECT *` (`backups.js:57-58`).
  - Health checks and pruning go by date only, not by completeness: `setup.js:267` (`latestBackup: stored[0]?.day`), `setup.js:173` (`age > 2`), `client/src/pages/Users.jsx:172, 190`, and `backups.js:104-110` (the first-of-month backup kept for a year is chosen by date alone).
  - Some tables are left out. `backups.js:46` `NOT_IN_BACKUP` includes `attachments` (receipt photos) and `sample_documents` (COAs). `backups.js:8-9` says Time Travel covers them for "7 days on the Free plan". `worker/DEPLOY.md:8` says "30-day".
  - Nightly JSON goes to the same R2 bucket as the document files (`backups.js:69, 76`), and nothing copies the document files (the PDFs) anywhere.
- What goes wrong:
  - **T11:** a website lead arrived at 03:30 California time, between the two parts. Its `customers` row is not in part 1, but its `lead_details` and activity rows are in part 2. The night is listed as `"complete": true`, yet `backup-to-sql` output fails with **`FOREIGN KEY constraint failed`**.
  - If part 1 fails (nothing in the code retries a failed hour), the night is partial but Setup shows "done" and no banner appears. A partial 1st of the month becomes that month's year-long archive.
  - A receipt or COA lost more than 7 days ago cannot be recovered at all.
  - Deleting or losing the bucket loses both the documents and every backup.
  - After a JSON restore, the empty `notifications` table makes the sweep re-send every overdue, unanswered or expiring item once, and the Ads and GA script keys have to be set up again (expected, but not in the restore runbook's checklist).
- Fix:
  - Take one consistent export. A nightly GitHub Action running `wrangler d1 export --remote` (a single SQL snapshot that includes the blob tables), stored outside the document bucket, is simplest.
  - Failing that, have part 2 export child rows only when their parent was in part 1, or make `backup-to-sql` drop dangling rows and report them.
  - Count a night only when all parts exist, in Setup, on Users and in `keepDays`.
  - Move receipts and COAs to R2 (the README's own follow-up) and copy R2 to a second place.
  - Correct DEPLOY.md.
- Effort: M–L

### DATA-10 Samples can be closed as "trial order" or "spec approved" without ever shipping
- Severity: Medium
- Evidence:
  - `worker/src/services.js:1128`: `if (!['approved', 'pulled', 'shipped'].includes(sample.status))`, then `:1152`: `if (outcome === 'trial_order') await bumpPipelineStage(sample.customer_id, 'customer');`.
  - The route is open to staff (`routes/samples.js:380`), and the UI offers every outcome while a sample is approved, pulled or shipped (`client/src/pages/Samples.jsx:262, 496-507`).
- What goes wrong: T14: staff closed an approved sample that was never pulled or shipped as `trial_order`. The account became **Customer**, which drops it from going-cold nudges and puts it in "customers by source" in Insights.
- Fix: allow `spec_approved` and `trial_order` only from `shipped`; before shipping, allow only `no_response` or `rejected`. Filter the outcome list the same way in the UI.
- Effort: S

### DATA-11 A returning or "not a fit" company that writes in again gets no next step and stays closed
- Severity: Medium
- Evidence: `worker/src/leads.js:433-441`. For an existing company, `lead_details` is written only if there is no row yet, and then with a hard-coded `source: 'website'`. There is no `next_step`, no reopen, and `ask` is not updated.
- What goes wrong: T7: "Delta Water Co" was closed as "Too small". It then wrote "Now we need 500 t/month", and the result was `closed_reason: "Too small", next_step: null, ask: "first"`. Going-cold, the digest and Needs you all skip it, so only the one "lead.new" email tells anyone. If a first intake fails halfway (these are separate writes) and the website retries, the lead is saved as `source: 'website'` even when it came from an ad, and it gets no "Reply to their enquiry" step.
- Fix:
  - On every enquiry, set a next step of "Reply to their enquiry" dated today, unless an earlier one is already due.
  - Append the message to `ask`.
  - Reopen a closed lead, or notify its owner.
  - Use source `ads` when a click came.
  - Batch the intake writes.
- Effort: S–M

### DATA-12 Undoing an outcome, deleting a payment or voiding does not undo stage changes or Ads conversions
- Severity: Medium
- Evidence:
  - Undo only deletes the outcome row. `worker/src/documents.js:522-527`: `clearOutcome` runs `DELETE FROM quote_outcomes …` and nothing else.
  - Nothing in `ads.js` ever removes or retracts a conversion.
  - Deleting a payment recomputes the status only (`routes/invoices.js:94`).
  - The count of won quotes includes voided quotes. `leads.js:36-37`: `quotes_won` has no `d.status` filter.
- What goes wrong: T9: staff recorded "Accepted" ($2,500) by mistake and a manager pressed Undo. The pipeline stayed **Customer** and the $2,500 "Quote accepted" conversion stayed queued for Google. The same applies when a payment that made an invoice "paid" is deleted, or a won deal's invoice is voided. Voided accepted quotes keep adding 20 points to the lead score.
- Fix:
  - On Undo or on un-paying, delete the matching `ads_conversions` row while it is still pending. If it was already sent, record it for a retraction (Google conversion adjustments).
  - Recompute the stage rather than only ever raising it.
  - Add `d.status = 'issued'` to `quotes_won`.
- Effort: M

### DATA-13 Simultaneous edits: check-then-write races
- Severity: Medium
- Evidence:
  - Payments: the balance is checked, then `addPayment` writes later (`routes/invoices.js:77-86`).
  - Samples: status changes use unconditional updates, for example `UPDATE samples SET status = 'pulled' … WHERE id = ?` (`services.js:1099-1102`) and the close at `:1146-1149`.
  - `reserveNumber` can allocate before losing the `doc_number IS NULL` race (`documents.js:336-338`).
  - `putObject` computes the next version from `MAX(version)` (`documents.js:264-281`), so two concurrent reissues write the same R2 key.
  - `api.js` removes same-tab double clicks, but not two people or two tabs.
- What goes wrong:
  - T15: two managers recorded the same $5,000 wire at the same moment. **Both were accepted: $10,000 paid on a $5,000 invoice.**
  - T17: a racing pull and close left a sample `status: pulled` with `outcome: no_response` and a `closed_at` date.
  - T16: two Issue clicks on one quote burned QTE-2026-0002.
  - A losing reissue can overwrite the R2 object the winning version's index row points to.
- Fix:
  - Make every state change conditional (`… WHERE id = ? AND status = ?`) and check `changes`.
  - Put the balance check inside the payment `INSERT … SELECT … WHERE total - paid >= ?`, in the same batch.
  - Add a random suffix to R2 keys.
- Effort: M

### DATA-14 Logged spend can be edited or deleted after it is paid or exported, with no record of the change
- Severity: Medium
- Evidence:
  - `worker/src/routes/expenses.js:108-132`: staff can edit their own entries and managers any entry. `services.js:585-598` (`updateExpense`) has no lock for paid or exported entries.
  - Managers can delete any entry (`routes/expenses.js:166-175`).
  - Expense numbers are reused after a delete (see DATA-5).
- What goes wrong: an expense marked paid and imported into QuickBooks can later have its amount or date changed, or be deleted. Re-exporting the month then no longer matches QuickBooks, and nobody can see what changed. `late_submission` is not recomputed when the date changes.
- Fix:
  - Lock paid entries: staff cannot edit them, and managers must give a reason, which is written to an `expense_changes` audit table (old and new values, who, when).
  - Replace deletion of logged spend with a reversing entry.
  - Use a counter for EXP numbers.
- Effort: M

### DATA-15 Invoice PDF line math does not add up when quantities or prices have more than 2 decimals
- Severity: Medium
- Evidence:
  - `client/src/documents/templates/Invoice.tsx:80-81`: quantity printed with `maximumFractionDigits: 2`.
  - `Invoice.tsx:77-78` and `Quote.tsx:94`: unit price printed with 2 decimals.
  - The line amount uses full precision (`routes/documents.js:118`).
  - QuickBooks `ItemRate` uses `x.unit_price.toFixed(2)` (`routes/backup.js:157`).
- What goes wrong: a line of 22.675 t × $38.50 prints "22.68 × 38.50 = 872.99", which a reader checks as $873.18. A per-lb price of $0.1875 prints as "0.19".
- **Unverified:** whether QuickBooks recomputes or rejects the line when Qty × Rate ≠ Amount.
- Also on the PDF: the remittance section is empty (`routes/documents.js:144`, `remittance: []`), so customers are not told how to pay.
- Fix: limit quantities to 3 decimals and prices to 4 at entry, and print them at that precision (the QuickBooks `ItemRate` too). Fill in the remittance lines before invoices go to customers.
- Effort: S

### DATA-16 A few business dates are UTC dates
- Severity: Low
- Evidence:
  - `worker/src/documents.js:488, 511`: `decided_at … date('now')` (UTC).
  - `leads.js:28` (`touches_14d`), `leads.js:130, 214-223` (Insights windows).
  - The quote PDF's issue date is the drafting date from the form (`QuoteBuilder.jsx:104`), not the date it was issued.
  - Most of the system does use `today()`.
- What goes wrong: a quote answered at 6pm California time is recorded as answered tomorrow, which shifts "days to answer" and period counts by one. A quote drafted Monday and issued Thursday says Monday.
- Fix: use `today()` for `decided_at`, and render `issueDate` at issue time.
- Effort: S

### DATA-17 Sample material is valued using metric tonnes while prices are per short ton
- Severity: Low
- Evidence:
  - `worker/src/services.js:960`: `const LB_PER_TONNE = 2204.62;`. `:966-969`: `sampleDeduction`, used for the QuickBooks export value at `routes/backup.js:115`.
  - The product definitions say "40 bags = 1 short ton" and "$7.50/bag equals … $300/t" (`server/src/seed.js:65, 166`).
- What goes wrong: every bulk sample line in the QuickBooks expenses CSV is about 9.3% low. A 50 lb sample of bulk at $260 is exported at $5.90 instead of $6.50.
- Fix: confirm the unit with the team. If it is short tons, use 2,000 lb and label the unit "short ton".
- Effort: S

### DATA-18 Documentation contradicts the code on whether sample pulls move stock
- Severity: Low
- Evidence:
  - The code moves no stock (`worker/src/services.js:1094-1102`), and the in-app help agrees ("stock is not adjusted", `client/src/help.js:191`; README.md:87).
  - These say it does: README.md:290 ("deducts stock through a movement tagged `sample`"), `docs/QUICKBOOKS.md:22`, `server/src/schema.js:302`, `docs/sample-program.md:31`, `docs/sample-program-implementation.md:13`.
  - The movement-delete error message still refers to sample movements (`routes/inventory.js:113`).
- What goes wrong: the bookkeeper is told the QuickBooks sample lines have matching stock deductions, and they do not. The dashboard's stock-on-hand value is overstated by every pulled sample.
- Fix: correct the five documents and the error message.
- Effort: S

### DATA-19 Requests whose D1 query count grows with their input (50-query cap on the Free plan)
- Severity: Low
- Evidence:
  - Creating an invoice inserts one line per query, not in a batch (`worker/src/routes/invoices.js:55-60`). That is about 6 + N queries, so it fails at around 44 lines. The clean-up delete can then also hit the cap and leave a partial invoice.
  - `allocateDocNumber` runs 3 queries for every number already taken (`doc-numbering.js:71`).
  - The notifications sweep is capped at 12 items; with a 40-item backlog it used **44 of 50** queries (T13), so a small change could break it.
  - Everything else checked is flat: the digest is bounded by team size, going-cold uses 3 statements, a backup part at most 30, and the Ads and GA syncs about 8 each.
- Fix:
  - Write the invoice and its lines in one `batch()`, with lines referencing `(SELECT id FROM invoices WHERE invoice_number = ?)`, and cap the number of lines.
  - Jump `seqTaken` straight to `MAX + 1`.
  - Drop the redundant once-check inside `notify()` for sweep items (their SELECT already excludes raised ones).
- Effort: S

### DATA-20 Missing guards on deleting and discarding
- Severity: Low
- Evidence:
  - Drafts can be neither deleted nor voided (`documents.js:532` voids issued documents only), and the digest counts every draft quote forever (`hub.js:255`).
  - The customer delete check (`routes/masters.js:226-236`) ignores quotes and documents, and the delete cascades `ads_conversions` and attribution (`server/src/schema.js:832`).
  - The product delete check (`masters.js:100-108`) ignores samples and invoice lines (so the delete fails with a raw foreign-key 500) and quotes.
- What goes wrong:
  - Abandoned draft quotes nag every manager's morning digest indefinitely.
  - Deleting a company that has an issued quote orphans the quote, which can then never be converted, and erases its Ads history.
  - Deleting a product used only in quotes makes those quotes fail to convert.
- Fix: add a "Discard draft" action, and extend the in-use checks.
- Effort: S

### DATA-21 Switched-off modules, the retired approval machinery and `wipe.sql`
- Severity: Low
- Evidence:
  - The orders API (hidden in the UI) still accepts writes that contradict live invoices: `routes/orders.js:106` (revert a confirmed order to draft), `:68-86` (edit a draft), `:107` (cancel). None of them checks for the invoice raised from the order.
  - The expense list still calculates the retired approval tiers and escalation for every row (`services.js:467-517`).
  - `worker/patches/live.sql:2` re-approves any "pending" expense on every deploy.
  - `worker/wipe.sql` misses 25 tables (`lead_details`, `document_files`, `asset_files`, `comments`, `tasks`, `ads_*`, …). With foreign keys enforced, its `DELETE FROM documents` and `DELETE FROM users` fail.
- What goes wrong:
  - A direct API call can revert or cancel an invoiced order, leaving the invoice live.
  - The approval tiers are harmless today but confuse anyone reading the API responses.
  - The go-live "seed: real" path would stop partway through its wipe. **Unverified:** whether D1 rolls back the part already done.
- Fix: return 410 for the switched-off write routes, or add invoice checks to them. Remove the tier and escalation calculation from the list. Empty `live.sql`. Generate `wipe.sql` from the schema, children first.
- Effort: S

---

## Checked and found correct

- **Sample pull and stock.** Worker and `server/` agree: a pull moves no stock (only the documents disagree, DATA-18).
- **The retired expense-approval routes.** They are gone from the Worker, and nothing on the live path writes `pending` or votes.
- **Conversion time format.** `2026-09-28 14:05:00+0000` (`ads.js:93`) matches Google's documented "yyyy-MM-dd HH:mm:ss+z" import format. Any offset is accepted, not only the account's own time zone ([Google Ads Help 7014069](https://support.google.com/google-ads/answer/7014069?hl=en)).
- **Morning jobs are isolated by hour** (`morning.js:15-21`).
  - The digest is de-duplicated over 20 hours (`hub.js:311`).
  - The sweep catches up at 21:00 using NOT EXISTS plus a once-check.
  - Going-cold spacing comes from `lead_nudges`.
  - 15:00 UTC is 8am in summer and 7am in winter, as documented.
  - A failed digest or backup part is not retried that day.
- **Invoice money is never taken from the browser.** Invoice lines cannot be edited after creation, so an issued invoice PDF cannot drift from its record, apart from the rounding in DATA-2.

## Things done well

1. **Double clicks.** `client/src/api.js:1-17` shares one in-flight request between identical writes, so a same-tab double click never records a payment, invoice or sample twice.
2. **Document numbering.** Numbers are handed out only at issue, using a compare-and-swap on `doc_sequences` (`worker/src/doc-numbering.js:64-81`), with the year taken in California time. `reserveNumber` hands out the number before the PDF is drawn, and a retry reuses it (`documents.js:333-341`). An invoice document carries its invoice's own number instead of a second identifier.
3. **Payments.** A payment and its effect on the invoice status are written in one batch (`services.js:247-253`), and deleting a payment does the same (`routes/invoices.js:94`). Overpayment is refused on the server (`routes/invoices.js:78`).
4. **Document amounts.** The amount a quote or invoice document commits to is calculated on the server from its own lines (`documents.js:148-181`). The browser's figure is never trusted.
5. **California business dates.** They are centralised in `validate.js:17-57` and used for overdue invoices, tasks, samples and domains, the California year in numbering, and backup day keys.
6. **Google Ads loop mechanics.**
   - One conversion per company per milestone, enforced by a UNIQUE index (`server/src/schema.js:845`).
   - Stable order ids (`ads.js:90`), so a re-sent conversion is not counted twice.
   - A one-day wait after the click (`ads.js:87`).
   - An entire sync is stored in one batch (`ads.js:209-229`).
   - Search terms are kept when Google's report fails (`adsScript.js:53`, `ads.js:217`).
   - iOS clicks (gbraid/wbraid) are skipped with a stated reason.
   - The script waits a day after creating conversion actions.
7. **D1 query budget.** Fan-outs are single `json_each` statements, and the sweep and going-cold job are capped. The Google Analytics push validates its input strictly (exact dimensions, date spans, duplicates, a 4 MB cap) and its writes are idempotent upserts.
8. **CSV exports.** Cells that would run as spreadsheet formulas are neutralised. Void invoices are left out of the QuickBooks invoice export and the payment schedule.
