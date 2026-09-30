# Launch status

The autopilot (`AUTOPILOT.md`) keeps this file up to date in each pull request, and James reads it. To tick something off, edit this file on GitHub or tell the autopilot.

Last updated: 30 Sep 2026 (the evening of 29 Sep in California), at the end of the first autopilot session. Every package in the run order is done and live: WP-1, WP-12, WP-11, WP-2, WP-3, WP-4a, WP-4b, WP-5, WP-6, WP-7, WP-8, WP-9 and WP-10. The session secret was rotated (everyone signs in again). **The launch freeze is on:** nothing else merges before the launch on 15 Oct unless James asks. Phase 2 starts on or after 16 Oct, or when James says "Start phase 2 now".

## Session capabilities

The autopilot fills this in at the start of each session.

| Can the session… | Answer |
|---|---|
| push a new branch (or only its own)? | Only its own: `claude/confident-curie-8h25z7`, the branch the environment assigned. Used for the whole run. |
| push changes under `.github/workflows/`? | Yes: WP-1's first push carried three workflow files (confirmed 29 Sep 2026). |
| open a pull request? | Yes (the session's GitHub tools). |
| merge a pull request? | Yes: the token has push and admin rights on the repository. |
| read workflow runs, jobs and annotations? | Yes, through the REST API. Logs can't be downloaded, which is why every step annotates. |
| start a workflow? | Yes: it started "Rotate session secret" on 30 Sep 2026 ([run #1](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36666379409)). |
| run `npm ci`? | Yes, in all three packages. |

Mode: **Full.**

## Packages

States: Not started · In progress · Done · Done, with notes · Blocked · Skipped.

| # | Package | State | Pull request | Deploy run | Notes |
|---|---|---|---|---|---|
| 1 | WP-1 Deploy safety and automatic deploys | Done | [#25](https://github.com/jlerner1965/Internal_Systejm/pull/25) | [#48](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36634012115) | 29 Sep 2026. Merge `7b6394d` deployed itself: migration 0001 applied, Verify saw the commit live with `db: true`. Restore points recorded in the run: Worker version `b2ffc80c…`, D1 bookmark `00000086-…`. |
| 2 | WP-12 The v2 look | Done | [#26](https://github.com/jlerner1965/Internal_Systejm/pull/26) | [#49](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36636774150) | 29 Sep 2026. Merge `e214a8d` deployed itself and verified. The restyle patch plus small fixes; pages checked as admin, manager and staff at 1440 and 390 px (in the pull request). |
| 3 | WP-11 Documents, "How to pay", ton unit | Done | [#27](https://github.com/jlerner1965/Internal_Systejm/pull/27) | [#50](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36640465066) | 29 Sep 2026. Merge `862845d` deployed itself: migration 0002 applied, verified. **From now on an invoice document cannot be issued until Settings → Brand has the bank details** (Needs James). |
| 4 | WP-2 Customer email and upload lockdown | Done | [#28](https://github.com/jlerner1965/Internal_Systejm/pull/28) | [#51](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36642637919) | 29 Sep 2026. Merge `788d029` deployed itself and verified. The Resend key can go in now (Needs James). |
| 5 | WP-3 Quote → invoice | Done | [#29](https://github.com/jlerner1965/Internal_Systejm/pull/29) | [#52](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36644920195) | 29 Sep 2026. Merge `f25201a` deployed itself: migration 0003 applied, verified. Invoices raised from quotes now carry freight, the due date from the terms and the customer's reference. **The read-only check of already-converted invoices is due now** (Needs James). |
| 6 | WP-4a Invoice integrity, part 1 | Done | [#30](https://github.com/jlerner1965/Internal_Systejm/pull/30) | [#53](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36647257540) | 29 Sep 2026. Merge `5cb41bd` deployed itself: migration 0004 re-rated every invoice to the cent, verified. Money to the cent, the payments race closed, lines in one batch, confirmations on Void and payment Delete. **One read-only query after the deploy is due now** (Needs James). |
| 7 | WP-4b Invoice integrity, part 2 | Done | [#31](https://github.com/jlerner1965/Internal_Systejm/pull/31) | [#54](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36649323351) | 30 Sep 2026. Merge `d59263c` deployed itself: the one-invoice-per-quote index was created (no duplicate in the live data), migration 0005 applied, verified. One quote one invoice, void together, no hard delete, numbers never reused. |
| 8 | WP-5 Website lead intake | Done | [#32](https://github.com/jlerner1965/Internal_Systejm/pull/32) | [#55](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36651211465) | 30 Sep 2026. Merge `22e1dc9` deployed itself and verified. Enquiries named and matched properly, existing records never changed by the form, first-touch attribution, throttled notifications; keys on headers only, bodies capped. **Two things for James now:** the free-mail companies to split, and any other form tool sending `?key=` (Needs James). |
| 9 | WP-6 Sign-in hardening | Done | [#33](https://github.com/jlerner1965/Internal_Systejm/pull/33) | [#56](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36652932430) | 30 Sep 2026. Merge `3de7b0f` deployed itself and verified. Per-account and per-/64 sign-in limits, 12-character passwords not on the common list, 100,000 PBKDF2 rounds (each hash upgraded at its owner's next sign-in), deploy verification ready for Access. **Cloudflare Access is due now** (Needs James). |
| 10 | WP-7 Know when something breaks | Done | [#34](https://github.com/jlerner1965/Internal_Systejm/pull/34) | [#57](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36656162170) | 30 Sep 2026. Merge `7a50a7b` deployed itself: migration 0006 applied, the new tables and indexes created, verified. Server errors and every hourly job recorded, a "Something failed" alert at most once an hour, two new Setup checks, the website's silence said after 26 hours. The uptime monitor (with the optional heartbeat) can go on now (Needs James). |
| 11 | WP-8 A copy outside Cloudflare | Done | [#35](https://github.com/jlerner1965/Internal_Systejm/pull/35) | [#58](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36662554537) | 30 Sep 2026. Merge `c687c3d` deployed itself: migration 0007 applied, verified. Backups judged by the newest whole night, no password hash or inbound key in a backup, the inbound key in `connection_keys`, the restore runbook, and the off-site workflow ready for James's private repository. **The off-site copy is due now** (Needs James). |
| 12 | WP-9 Google Ads page and sync | Done, with notes | [#36](https://github.com/jlerner1965/Internal_Systejm/pull/36), fix-forward [#37](https://github.com/jlerner1965/Internal_Systejm/pull/37) | [#60](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36665845443) | 30 Sep 2026. #36 merged, but its deploy (run #59) stopped at the smoke test: a clock-dependent WP-5 test, not WP-9's code, so nothing was deployed. #37 made that test deterministic; its merge `077f257` deployed both and verified. The first sync brings 90 days, a month typed in by hand is kept until the sync has all of it, synced spend is checked against the budgets, and a campaign with no budget asks for one. **Pasting the Google Ads script again is due now** (Needs James). |
| 13 | WP-10 Billing address | Done | [#38](https://github.com/jlerner1965/Internal_Systejm/pull/38) | [#61](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36666195742) | 30 Sep 2026. Merge `6582313` deployed itself and verified. A billing address on the company form and view, and on a sample request's new account; it is the whole "Bill to" (invoices) / "Prepared for" (quotes) block, in place of the location; a warning before a quote is saved or an invoice issued without one. The addresses are typed in as people get to them (Needs James). |
| 14 | Wrap-up: rotate the session secret (overnight; everyone signs in again), final report | Done | This final-status pull request | Rotation [run #1](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36666379409) | 30 Sep 2026, 03:53 UTC (20:53 on 29 Sep in California): "Rotate session secret" started from the session and succeeded ("Session secret rotated: everyone signs in again"). Final status, summary for James in the chat, and the launch freeze. |

Phase 2 (from 16 Oct): A2, A1, A6, A7, A3, A8, A5, A10, A9, A4. None started yet.

### Asked for by James during the freeze

On 30 Sep James asked for the website's files in the system and a history of the website. Each is its own pull request, through the same loop (tests, review, merge, deploy watched).

| # | Change | State | Pull request | Deploy run | Notes |
|---|---|---|---|---|---|
| 15 | Website files on Assets: a nightly check copies every data sheet, brochure, white paper, photo, logo and video the website uses into R2; a new **Assets → From the website** tab shows them | Done | [#40](https://github.com/jlerner1965/Internal_Systejm/pull/40) | [#62](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36673022272) | 30 Sep 2026. Merge `e00ec91` deployed itself and verified (restore points: Worker version `4cf195a4…`, D1 bookmark `00000099-…`). New tables `site_files`, `site_file_versions` (in the schema; no migration). The first check runs at 12:00 UTC (5 am in California) on 30 Sep and copies 12 files; the rest (65 today, about 40 MB) follow over the next five hours. |
| 16 | Website history on Marketing: page checks with a score, changes found each night, the site's past from its repository, notes of what James changed, and enquiries and visitors beside them | Done | [#41](https://github.com/jlerner1965/Internal_Systejm/pull/41) | [#63](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36675011774) | 30 Sep 2026. Merge `95dfebe` deployed itself and verified (restore points: Worker version `66b8232b…`, D1 bookmark `0000009b-…`). New tables `site_pages`, `site_audits`, `site_changes` (in the schema; no migration). The website's past (100 pull requests, 13 audits) is added the first time the tab is opened; the first page check runs with the files check at 12:00 UTC. The live site scored 98 in testing (13 descriptions and 4 titles too long). The optional nightly GitHub sync was taken out at James's request (item 17). |
| 17 | Website history: no GitHub sync (James, 30 Sep: "no need for GitHub pull history") | Done | [#43](https://github.com/jlerner1965/Internal_Systejm/pull/43) | [#64](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36676551178) | 30 Sep 2026. Merge `abaae99` deployed itself and verified (restore points: Worker version `6acfaf0d…`, D1 bookmark `0000009d-…`). The nightly pull-request sync and its token setting are gone; the website's past up to 29 Sep stays in the history. |
| 18 | Assets: a PDF shows its first page (as Google Drive does) instead of a box saying PDF; card text easier to read (James, 30 Sep) | Done | [#45](https://github.com/jlerner1965/Internal_Systejm/pull/45) | [#65](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36679258513) | 30 Sep 2026. Merge `75fcb36` deployed itself and verified (restore points: Worker version `303f4ee5…`, D1 bookmark `000000a4-…`). pdf.js (`pdfjs-dist` 6.3, legacy build) draws first pages in the browser; its decoders and fonts are served from `/pdfjs/` (checked live). Files that cannot show a page have no preview box. |
| 19 | Delete any sample, order, shipment, invoice, quote or document whatever its status — admins only, a copy of everything kept (James, 30 Sep) | Done | [#47](https://github.com/jlerner1965/Internal_Systejm/pull/47) | [#66](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36684100428) | 30 Sep 2026. Merge `01b17cd` deployed itself and verified. New table `deleted_records` (in the schema; no migration). Users & Access → Deleted records, with Show copy. Numbers never reused. The run's page also shows a "repository not found" annotation from a post-job step; every deploy step succeeded and the health check named `01b17cd`. |
| 20 | Budgets: one fixed amount per category and site, every month; no Estimate / Needs a number (James, 30 Sep) | Done | [#48](https://github.com/jlerner1965/Internal_Systejm/pull/48) | [#67](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36685355793) | 30 Sep 2026. Merge `1a7203b` deployed itself: migration 0008 applied, verified. New tables `fixed_budgets`, `budget_changes`; each category started from its figure this month (California's), "Needs a number" there meaning no budget. Set budgets → one amount a month, every change kept. James to check the amounts (Needs James). |
| 21 | Excel / CSV import for budgets, expenses, and leads & customers, with column matching and a preview (James, 30 Sep) | Done | [#49](https://github.com/jlerner1965/Internal_Systejm/pull/49) | [#68](https://github.com/jlerner1965/Internal_Systejm/actions/runs/36691079364) | 30 Sep 2026. Merge `ad37b39` deployed itself and verified. No new tables. Import on Expenses & Budgets (spend), in Set budgets (budgets), and on Leads & customers (companies). Nothing is matched out of sight: every different category, site, source, owner and stage in the file is listed with what it becomes, and every row is shown before it is saved. Reviewed twice. |
| 22 | Review items 1–7 James approved (30 Sep): dashboard month labels and "last updated"; zero vs missing vs waiting; the greeting; the unanswered-enquiry reminder; Marketing results first; one line on Documents vs Assets; sample delivered-on and feedback-expected dates | In progress | | | Migration 0009 (two sample columns); new table `reminders_sent`. |

Parked for phase 2 (James agreed on 30 Sep, from the outside review; not built now): opportunities separate from companies; a quote's commercial terms (cost, freight, packaging, currency, margin); an accepted quote becoming an order (Orders and Shipments back only if wanted); tabs and fixed actions on the company page; saved views and clickable counts; integrations one at a time (Gmail, Google Drive, Calendar, carrier tracking, accounting sync). Not taken up: a new menu grouping, renaming Assets, moving the Google Analytics setup to Settings, a homepage per role, and a redesign of the dashboard cards.

## Needs James

These need a person: they delete something, involve passwords or accounts, or happen outside GitHub. The autopilot adds to this list as it goes.

### Before starting the autopilot (about 15 minutes)

- [x] **Delete deploy runs #11 and #12.** Done 29 Sep 2026: at James's request the autopilot deleted both through the API (their logs held the go-live passwords). Neither run exists any more.
- [ ] **Everyone changes their password** (the key icon at the foot of the menu), to 12 characters or more. Only each person can do this. The session secret was rotated on 30 Sep 2026 at 03:53 UTC (20:53 on 29 Sep in California), so everyone has to sign in again anyway: that is the moment to change it.
- [ ] **Roll the Cloudflare API token.** Before 27 Sep a token could be typed into the deploy form, which printed it in that run's log. The session's permission layer refuses it access to tokens and secrets, so this stays with James.
  1. In Cloudflare, open My Profile → API Tokens, find the token the deploy uses, and choose Roll.
  2. Straight away, paste the new value into GitHub → Settings → Secrets and variables → Actions → `CLOUDFLARE_API_TOKEN`.
  3. Do the same for `CLOUDFLARE_D1_TOKEN`, if that secret exists.
- [x] **Workers Paid plan.** Done 29 Sep 2026.

### When the autopilot reaches them

- [ ] **Companies named after a free-mail domain, to split by hand — DUE NOW (WP-5 deployed 30 Sep 2026, run #55).** Run the read-only query in [#32](https://github.com/jlerner1965/Internal_Systejm/pull/32) under "Left for James"; for each company it lists (a "gmail.com" with several people's contacts), make each person their own company on Leads & customers, and give the ad click to the one who clicked.
- [ ] **Any other form tool that sends the inbound key as `?key=` — DUE NOW (same deploy).** Since run #55 the key is accepted only as the `X-Inbound-Key` header; a Wix or Zapier form set up with `?key=` or a key in the body gets a 401. The website itself sends Vercel's token and is unaffected. Setup does not warn about this, so check once.
- [ ] **Invoices a few cents short after the cent rule — DUE NOW (WP-4a deployed 29 Sep 2026, run #53).** In the Cloudflare dashboard (D1 → aragocor → Console) run the read-only query in [#30](https://github.com/jlerner1965/Internal_Systejm/pull/30) under "Left for James". It lists any invoice that was paid to the figure the old screen showed but now reads partial by a cent or two; record the cents as a "rounding" payment, or leave it. It may well list nothing.
- [ ] **Check the invoices converted before WP-3 — DUE NOW (WP-3 deployed 29 Sep 2026, run #52).** In the Cloudflare dashboard (D1 → aragocor → Console) run the read-only query in [#29](https://github.com/jlerner1965/Internal_Systejm/pull/29) under "Left for James". It lists each invoice raised from a quote before this change beside its quote's total; one that lost its freight or due date is voided in the app and keyed again.
- [ ] **The Resend key — DUE NOW (WP-2 deployed 29 Sep 2026, run #51).** Add it on Settings → Notifications → Mail service. Optionally set the **Finance copy** address on the same page (every document emailed to a customer is blind-copied there).
- [ ] **Cloudflare Access — DUE NOW (WP-6 deployed 30 Sep 2026, run #56).** It is free for up to 50 users. Do the steps in this order, so deploys keep verifying (turned on before the two secrets exist, the next deploy's Verify is sent to the Access login page, fails, and the deploy rolls itself back):
  1. Create an Access service token, and add its ID and secret to GitHub Actions secrets as `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`.
  2. Create an Access application for `aragocor.jameslerner7.workers.dev` with two policies: Allow for the team's email addresses, and Service Auth for that token.
  3. Add Bypass for the paths that authenticate themselves: `/api/inbound/*`, `/api/ads/sync`, `/api/ga4/push` and `/api/health`.
  4. Test a real website lead, a Google Ads script Preview and the Google Analytics script.
- [ ] **An uptime monitor — can go on now (WP-7 deployed 30 Sep 2026, run #57).** Use any free service, on `https://aragocor.jameslerner7.workers.dev/api/health` and `https://www.aragocorminerals.com/api/health`, alerting James and one company admin. The system's health check tests the database (503 when it is down). After WP-7, optionally a heartbeat check too (period 1 day, grace 2 hours), its address set as the Worker secret `HEARTBEAT_URL`: it hears from the system once a day only when every nightly job ran (docs/OPERATIONS.md).
- [ ] **The off-site copy — DUE NOW (WP-8 deployed 30 Sep 2026, run #58).** Until it runs, the monthly download to Google Drive is the only copy outside Cloudflare, and receipt photos and sample COAs are only in D1 Time Travel. The steps are in `docs/OPERATIONS.md`, "Setting up the off-site copy (James, once)":
  1. Make a private GitHub repository that only the owners can reach, and put `docs/launch/backup-offsite.yml` there as `.github/workflows/backup-offsite.yml`.
  2. Pick the destination: a Google shared drive with a service account added as Content manager (secrets `GDRIVE_SERVICE_ACCOUNT_JSON` and `GDRIVE_SHARED_DRIVE_ID`), or a private Backblaze B2 or S3 bucket with versioning on (the `DEST_S3_*` secrets and the variable `DEST_S3_REGION`). Set the repository variable `DEST_KIND` to `gdrive` or `s3`.
  3. Add the other secrets: `BACKUP_CF_API_TOKEN` (this account only, D1 Read; raise it to D1 Edit only if the first run is refused for permission, knowing Edit could also change the live database), `CF_ACCOUNT_ID`, and an R2 token with Object Read on `aragocor-documents` only (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`).
  4. Run it once by hand and check that `aragocor-backups/d1/` holds today's `.sql.gz` and `aragocor-backups/documents/` the files.
- [ ] **Optional, after WP-8: the nightly copies made before 30 Sep 2026.** They still hold the password hashes and the website's inbound key; they age out within 30 days, except September's first whole night, which is kept a year. If a backup file from before then may have left the company's hands, press **New key** on Settings → Notifications (and give the new key to any other form tool that sends one), and have everyone who has not yet changed their password do so. Deleting those nights from R2 by hand is also yours to decide; the autopilot deletes nothing.
- [ ] **The Google Ads script — DUE NOW (WP-9 deployed 30 Sep 2026, run #60).** Copy it again from Marketing → Google Ads → Script & settings, and paste it over the old one in Google Ads (Tools → Bulk actions → Scripts). Its first run fetches the last 90 days. Afterwards, look at the months on the Ads page: a month typed in by hand within those 90 days is replaced by Google's own figures where the sync has every day of it (the notes stay). Expect a "Set a monthly budget" email for each campaign the sync added without a budget, at most five a day: give each a budget (Edit on the campaign) or set it to Ended.
- [ ] **Settings → Brand — DUE NOW (WP-11 deployed 29 Sep 2026, run #50).** From now on, invoice documents can't be issued until the payment details are in. Edit brand (executives), then fill in:
  - **How to pay:** bank name, routing number and account number (an invoice cannot be issued until these three are in); cheque payable to and the remit-to address (blank prints the legal name and the company address);
  - the tax note and the invoice footer wording (Nick), both optional; the default payment terms offered on new quotes;
  - **We sell by the:** metric ton (today's maths) or short ton, if AragoCor prices in short tons.

  Each save is a new brand version; documents already issued keep theirs.
- [ ] **Billing addresses — can go on now (WP-10 deployed 30 Sep 2026, run #61).** On Leads & customers, open each customer → **Edit…** → **Billing address**: the whole address, country included, one address line per line. GEO first: until then its invoices print only the name and location. Quotes and invoice documents already issued keep what they were issued with.
- [ ] **Check the budgets — can go on now (item 20 deployed 30 Sep 2026, run #67).** Expenses & Budgets → **Set budgets**, for each site: each category now has one amount a month, taken from its figure this month (a category whose figure said "Needs a number" has none). Change any that is wrong; each change is kept under **Changes**. A whole budget sheet can go in at once with **Import from Excel or CSV** in that window, once item 21 is live.
- [ ] **Retire the shared `admin` login** once everyone signs in with their own account.

### Found along the way (for James to schedule)

- [ ] **Website repeats without a name notify twice** (WP-5, found by the review of #37). A website form post with an email but no name is never recognised as a repeat: the timeline line in `worker/src/leads.js` (`inboundLead`, the `line` array) carries the email only when a name was given, and `isRepeat` needs it. Such a repeat notifies the team a second time and adds its message to the lead's ask again. The fix: put the email on the timeline line when there is no name, plus a smoke test with the cap free (the "Same again" pair's "one notification" check currently passes only because the first post takes the hour's twentieth notification). Small, but after the launch freeze begins it merges only if James asks; otherwise with phase 2.

### Optional

- [ ] **GitHub Pro, and a rule protecting `main`.** Require the Test check and block force pushes and deletion. Don't require approvals, or the autopilot can't merge its own pull requests.
- [ ] **Only if a GitHub token was pasted on Website history on 30 Sep** (the hour the sync was live, before item 17): revoke that token on GitHub. The system no longer uses the stored copy, and nothing in the app shows or sends it.

## Decisions taken by default

The autopilot adds each default it applies (see `AUTOPILOT.md`, section 5).

- **WP-11, the ton unit:** "We sell by the" defaults to the metric ton (2,204.62 lb, today's maths). James switches it on Settings → Brand if AragoCor prices in short tons.
- **WP-11, payment details:** bank, routing, account, cheque payee, remit-to address, default terms, tax note and invoice footer start empty; nothing real is in code or tests. The server refuses to issue an invoice document until the bank name, routing number and account number are in (the same three the template's `paymentGaps()` names). Cheque payee and remit-to fall back to the legal name and company address on the PDF.
- **WP-11, "Prepared by" on data sheets:** always "AragoCor Technical"; the person who typed it stays on the record only.
- **WP-6, password hashing:** 100,000 PBKDF2 iterations, the most Workers allows (`PBKDF2_ITERATIONS` in `worker/wrangler.toml`). Each existing hash is upgraded at its owner's next sign-in.
- **WP-3, the quote link on an invoice:** `invoices.quote_document_id` is a plain `INTEGER`, not the `REFERENCES documents(id)` the brief writes. A foreign key from invoices to documents would need documents restored before invoices, the reverse of the order the JSON backup exports and restores them in (the smoke test's restore-order rule fails on it). Documents are never deleted, and WP-4b's one-invoice-per-quote index goes on the same column, so the link loses nothing.
- **WP-7, the new "Something failed" alert:** on by default, as the brief asks, which on this system means ticked for new people *and*, through migration 0006, for everyone already on Settings → Notifications who hears about anything (an entry switched off, or with nothing ticked, is left alone), so somebody hears the first time something breaks. The email is technical; untick it there for anyone who does not look after the system. It comes at most once an hour, and only once mail is connected.
- **WP-9, the conversion status rename (L3):** skipped until after the launch, as the brief says: `ads_conversions.status` has a CHECK constraint, and changing it needs a table rebuild, which Rule 2 does not allow.
- **WP-9, what counts as the first sync:** no day synced yet by a script that says which days it asked for (the brief says "no synced days yet"). The live system already has days from the old script; this way the script pasted over it starts with a 90-day backfill, and a first run whose report fails is tried again. A month typed in by hand within those 90 days is replaced only where the sync has every day of it.
- **WP-9, alerts after a sync:** for this month and last only (a first sync brings 90 days, and older months are history), at most five new ones per sync, the rest with the next. Results typed in by hand are checked for their own month, whatever it is, as before.
- **WP-12, input and button outlines:** `--border-strong` stays at the SPEC's #8A948F. It is 3.13:1 on white but about 2.85:1 where a control stands on the bone page ground (search boxes and filter selects in page headers), under the 3:1 that WCAG 1.4.11 asks for control boundaries. Not a regression (the old outline was 2.21:1), so it was left as the design direction decided; a slightly darker token (about #85908B) would clear 3:1 on bone if James wants it.

## Log

- 29 Sep 2026: autopilot set up. Workers Paid is active.
- 29 Sep 2026: first session started (Full mode). Deploy runs #11 and #12 deleted at James's request. WP-1 started.
- 29 Sep 2026: WP-1 merged (#25) and deployed by itself (run #48, verified). From here every merge to `main` deploys, tests first. WP-12 started.
- 29 Sep 2026: WP-12 merged (#26) and deployed (run #49, verified). WP-11 started.
- 29 Sep 2026: WP-11 merged (#27) and deployed (run #50, verified; migration 0002 applied). Settings → Brand is due now. WP-2 started.
- 29 Sep 2026: WP-2 merged (#28) and deployed (run #51, verified). The Resend key is due now. WP-3 started.
- 29 Sep 2026: WP-3 merged (#29) and deployed (run #52, verified; migration 0003 applied). The check of already-converted invoices is due now. WP-4a started.
- 29 Sep 2026: WP-4a merged (#30) and deployed (run #53, verified; migration 0004 applied). The cents query is due now. WP-4b started.
- 30 Sep 2026: WP-4b merged (#31) and deployed (run #54, verified; the unique index created cleanly, migration 0005 applied). Nothing new for James. WP-5 started.
- 30 Sep 2026: WP-5 merged (#32) and deployed (run #55, verified). The free-mail split query and the `?key=` check are due now. WP-6 started.
- 30 Sep 2026: WP-6 merged (#33) and deployed (run #56, verified). Cloudflare Access is due now. WP-7 started.
- 30 Sep 2026: WP-7 merged (#34) and deployed (run #57, verified; migration 0006 applied). The uptime monitor, with the optional heartbeat, can go on now. WP-8 started.
- 30 Sep 2026: WP-8 merged (#35) and deployed (run #58, verified; migration 0007 applied). The off-site copy is due now. WP-9 started.
- 30 Sep 2026: WP-9 merged (#36); its deploy (run #59) stopped at a clock-dependent WP-5 test, so nothing changed live. Fix-forward #37 merged and deployed WP-9 (run #60, verified). Pasting the Google Ads script again is due now. WP-10 started.
- 30 Sep 2026: WP-10 merged (#38) and deployed (run #61, verified). Billing addresses can go in now.
- 30 Sep 2026, 03:53 UTC (20:53 on 29 Sep in California): the session secret rotated ("Rotate session secret" run #1, started from the session): everyone signs in again.
- 30 Sep 2026: wrap-up. Final status merged (docs only, no deploy). Skipped in this session: only L3 (renaming a Google Ads conversion status), as the brief says; nothing else. The launch freeze is on until 15 Oct.
- 30 Sep 2026: James asked for the website's files and its history in the system (allowed during the freeze). Item 15, website files on Assets, started.
- 30 Sep 2026: item 15 merged (#40) and deployed (run #62, verified). Item 16, website history, started.
- 30 Sep 2026: item 16 merged (#41) and deployed (run #63, verified). Both of James's website requests are live. The launch freeze stays on.
- 30 Sep 2026: James does not need the GitHub pull-request sync; item 17 took it out (#43, run #64, verified). The launch freeze stays on.
- 30 Sep 2026: item 18 (PDF previews and easier-to-read cards on Assets) merged (#45) and deployed (run #65, verified). The launch freeze stays on.
- 30 Sep 2026: James asked for deletes of any status (admins), fixed budgets, and Excel/CSV import (items 19–21). Item 19 started.
- 30 Sep 2026: item 19 merged (#47) and deployed (run #66, verified). James approved review items 1–7 (dashboard months, zero vs missing, greeting, unanswered-enquiry reminder, Marketing results first, Documents vs Assets, sample evaluation dates). Item 20 started.
- 30 Sep 2026: item 20 merged (#48) and deployed (run #67, verified; migration 0008 applied). Item 21, the Excel/CSV import, started.
- 30 Sep 2026: item 21 merged (#49) and deployed (run #68, verified). Item 22, the seven review items, started.
