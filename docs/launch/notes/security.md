# AragoCor internal system — security & access-control audit (launch readiness)

Date: 2026-09-29 · Scope: `worker/` (production), `server/` only where it differs in a way that matters, the two GitHub workflows, `client/` for rendering sinks and headers.

**How this was done.** I read `worker/src/index.js`, `auth.js`, all 29 files in `worker/src/routes/`, and the modules they call (`leads.js`, `notify.js`, `hub.js`, `documents.js`, `vault-store.js`, `backups.js`, `keys.js`, `website-token.js`, `ads.js`, `ga4.js`, `setup.js`, `morning.js`, `validate.js`, `db.js`, and the relevant parts of `services.js`). I also read `wrangler.toml`, `deploy-cloudflare.yml`, `fetch-brand.yml`, the seed/password scripts, the schema, `client/public/_headers`, `sw.js`, and grepped the client for HTML/URL sinks. I made **no requests to production** and changed nothing in the repo. The GitHub API was used read-only to list workflow run titles; I did not open any run log. A few pure functions were copied into `scratchpad/probe.mjs` and run on Node 22 (chat allowlist, CSV escaping, header building, back-off keys).

## Severity overview

| # | Finding | Severity | Effort |
|---|---|---|---|
| SEC-1 | Any signed-in user can email a forged "issued" document to anyone, from the company's own address | Blocker | S |
| SEC-2 | Live credentials (and possibly a Cloudflare token) sit in GitHub Actions logs; nothing forces a change | Blocker (Low once fixed) | S |
| SEC-3 | Password-only sign-in on the open internet; back-off is per IP, so rotating addresses walks around it | High | S / M |
| SEC-4 | Anyone can switch the system off until 5pm Pacific, website leads included (Free-plan quotas) | High | S |
| SEC-5 | No audit trail; money records can be changed or deleted without a trace | High | M |
| SEC-6 | One workflow run, or the CI token, can erase the live data and every backup | High | M |
| SEC-7 | Sessions can't be ended; the cookie can be overwritten from sibling workers | Medium | S |
| SEC-8 | The public form writes into existing customers and emails everyone on every submission | Medium (High if the website has no bot check) | S–M |
| SEC-9 | Machine keys: accepted in the URL, stored in backups, a leaked key does lasting damage | Medium | S |
| SEC-10 | Old Worker versions probably still answer at public version URLs against live data | Medium (Unverified) | S |
| SEC-11 | No Content-Security-Policy; no HSTS or Permissions-Policy | Medium | S / M |
| SEC-12 | Backups are plaintext JSON with password hashes and the inbound key, stored beside documents under predictable names | Medium | S |
| SEC-13 | Staff can read everyone's mailed notifications, including morning digests | Low | S |
| SEC-14 | Staff can attach files to any expense or invoice; uploads link to any record | Low | S |
| SEC-15 | Chat-webhook allowlist admits attacker-owned endpoints and follows redirects | Low | S |
| SEC-16 | A file named in non-Latin script, or with a line break, cannot be downloaded | Low | S |
| SEC-17 | Switched-off modules still take staff writes that change the dashboard | Low | S |
| SEC-18 | The Express server, if ever deployed, starts with the README passwords | Low | S |
| SEC-19 | `fetch-brand.yml` puts its input straight into the shell | Low | S |

---

## Findings

### SEC-1 Any signed-in user can email a forged "issued" document to anyone, from the company's own address
- Severity: Blocker
- Evidence:
  - `worker/src/routes/documents.js:199-202`: `router.post('/upload', …)` has no role check. `worker/src/documents.js:380-382` stores it as `VALUES ('uploaded', …, 'issued', …)`, and `input.linked_type ?? null, input.linked_id ?? null` come straight from the request, so an upload can be linked to any invoice or customer.
  - `worker/src/routes/documents.js:158`: `router.post('/:id/email', …)` has no role check. `documents.js:627-631` accepts any ten addresses. `:649` sets `replyTo: sender.email`, and `:577-580` takes that sender email from the user's own profile.
  - `worker/src/routes/people.js:24`: `router.put('/me', …)` lets a user set any email, with no verification. The check at `people.js:8` even accepts `"x"<billing@attacker.example>` (probe).
- What goes wrong: With Andrew's staff account, or any account whose password was guessed or phished, the steps are:
  1. Set the profile email to billing@attacker.example.
  2. Upload a doctored PDF titled "Invoice INV-2026-0012" and link it to the real invoice. It is stored as an *issued* document with no manager sign-off, and the register shows the real customer and invoice number beside it.
  3. Email it to the customer's accounts-payable address with "our bank details have changed."

  The mail leaves as "Andrew … at AragoCor Minerals <system@aragocorminerals.com>", through Resend on the company's verified domain, and replies go to the attacker. Step 2 is optional: any genuine issued invoice can also go to any address with any cover text. The only traces are a `document_emails` row and a timeline line, seen after the money has moved.
- Fix:
  - Only managers can email documents. Alternatively, staff can send only to addresses already listed as contacts for that customer.
  - Only generated types that went through `/issue` (quote, invoice, TDS) can be emailed. Refuse `doc_type = 'uploaded'`.
  - Reply-To must be a verified address on @aragocorminerals.com. Refuse other profile emails, or verify them with a link.
  - On upload, check that `linked_type`/`linked_id` exist, and don't let staff link an upload to an invoice.
  - BCC every customer send to a finance mailbox, and write it to the audit log (SEC-5).
- Effort: S (M if email verification is added)

### SEC-2 Live credentials sit in GitHub Actions logs; nothing forces them to be changed
- Severity: Blocker. Drops to Low once the Fix steps are done.
- Evidence:
  - `.github/workflows/deploy-cloudflare.yml:151-159` (and `:173-181` for demo) writes every new password to `$GITHUB_STEP_SUMMARY` and to the log (`echo "CREDENTIALS_BEGIN" … echo "$CREDS"`), with no masking.
  - `worker/DEPLOY.md:104`: "Run 12's log still holds the go-live passwords." A read-only GitHub API listing today shows run #12, "Deploy to Cloudflare (real)", 2026-08-24T19:55Z, success, still present. Run #11 (real, failed) is also present. I did not open either log.
  - `worker/DEPLOY.md:21-25`: before 2026-09-27 a Cloudflare API token could be typed into the run form, and it "printed in plain text in that run's log … should be rolled." Unverified whether any run did this, or whether the token was rolled: I didn't read the logs.
  - `worker/src/setup.js:189-195`: "Nobody signs in with a starter password" is a manual tick by an admin. Nothing detects or forces a change, and there is no must-change flag at sign-in.
  - Order of steps at `deploy-cloudflare.yml:146-149`: `seed-real.sql` is loaded first, carrying hashes of `admin123`, `donald123`… (`worker/scripts/make-seed-sql.js:46-58`, `:111`). Only then is `passwords.sql` applied. If anything fails between the two, the README passwords (`README.md:54-61`) are live on real data, and `JWT_SECRET` is not yet rotated (that happens later, at `:220-223`).
- What goes wrong: Anyone with read access to the private repo can open run #12 and sign in as `admin` or an executive, as long as that person never changed the go-live password — and Setup cannot tell. That includes collaborators and any GitHub App or AI-coding integration granted Actions read. If an older run holds a Cloudflare token, the same reader has D1, R2 and Workers edit on the account: every record, every document, every backup, and code deploys. Default retention keeps run #12 until about 2026-11-22.
- Fix:
  1. Delete runs #11 and #12, and every run from before 2026-09-27 that may have taken a typed token.
  2. Roll the Cloudflare token(s) anyway.
  3. Have every user change their password, then rotate `JWT_SECRET`. Sessions survive a password change (SEC-7).
  4. Add a `must_change_password` flag, set by the seed and by admin reset, and enforce it at sign-in.
  5. Stop printing credentials. Either create users with no usable password and have an admin set them in the app, or apply the seed and the passwords in one `wrangler d1 execute`.
  6. Remove the `real` reseed path now that live data exists.
- Effort: S

### SEC-3 Password-only sign-in on the open internet; the back-off is per IP, so rotating addresses walks around it
- Severity: High
- Evidence:
  - `worker/src/routes/auth-routes.js:39-40`: ``const key = `${ip}|${username.trim().toLowerCase()}` `` counts failures per IP address and username only; there is no per-account limit. In the probe, five addresses from one IPv6 /64 gave five separate counters.
  - `worker/src/auth.js:3-5` says "per-account lockout behavior" carries the risk, but no per-account lockout exists.
  - The only password rule is length ≥ 8 (`auth-routes.js:64`, `users.js:22`, `users.js:63`). There is no common-password check and no forced change after an admin reset.
  - `auth.js:9`: `const ITERATIONS = 40000;` (PBKDF2-SHA256). OWASP recommends 600,000. Cloudflare's WebCrypto refuses more than 100,000 ("Pbkdf2 failed: iteration counts above 100000 are not supported").
  - `auth-routes.js:45` skips PBKDF2 when the user doesn't exist, so the reply is measurably faster. That reveals which usernames exist, but the usernames are first names and are in the README anyway.
  - There is no MFA, and the entire API is public (`index.js:87-94`).
- What goes wrong: One cheap VPS has 2^64 IPv6 addresses. A bot rotating through them gets 8 guesses per address per 15 minutes against `donald`, `amit`, `admin`… — in practice unlimited, capped only by the daily Worker quota. A user who chose "Aragocor2026!" or any breached password will be found. A backup file that leaks (SEC-12) can be cracked offline cheaply at 40k iterations.
- Fix:
  - Put Cloudflare Access in front (see "Perimeter" below). That alone removes anonymous sign-in and adds MFA through the identity provider.
  - In the app:
    - Add a per-username failure counter that ignores IP (for example 20 failures an hour → slow down or 429 for that account, and email the person; no permanent lockout).
    - Count IPv6 addresses by /64.
    - Require at least 12 characters and check against a common-password list.
    - Force a password change after an admin reset.
  - Raise PBKDF2 to 100,000 iterations (Workers Paid has the CPU) and re-hash on the next successful login; `verifyPassword` already reads the iteration count per hash.
  - Run a dummy hash when the username doesn't exist, so timing gives nothing away.
- Effort: S (in-app changes), M (Access)

### SEC-4 Anyone on the internet can switch the system off until 5pm Pacific, website leads included
- Severity: High
- Evidence:
  - The app runs on Workers Free and D1 Free (`wrangler.toml:28-36`; the code budgets for "50 queries per invocation on the Free plan").
  - Cloudflare's published Free limits: 100,000 Worker requests a day, then Error 1027. D1 allows 5M rows read and 100,000 rows written a day; after that, "you will not be able to run queries against D1."
  - `worker/src/routes/auth-routes.js:24`: every failed sign-in runs `DELETE FROM login_attempts WHERE first_at < ?`. `server/src/schema.js:637-641` has no index on `first_at`, so each failure scans the whole table, and D1 counts scanned rows as reads.
- What goes wrong: Send about 3,200 sign-in attempts with random usernames within 15 minutes. The table grows to 3,200 rows, the full scans add up to about n²/2 ≈ 5M reads, and D1 stops answering until 00:00 UTC. From then on every page and `POST /api/inbound/lead` fail, so paid ad clicks produce no leads. Even without that trick, 100,000 requests to any `/api` path does the same. These numbers are computed from the code and Cloudflare's published limits, not load-tested. Separately (outside this audit): `invoices.customer_id`, `invoice_items.invoice_id` and `payments.invoice_id` have no index either, so list pages already scan those tables once per row as data grows.
- Fix:
  - Move to Workers Paid ($5/month). It has no daily request cap, bills D1 monthly, gives 30-day Time Travel, and has the CPU for 100k PBKDF2.
  - Add an index on `login_attempts(first_at)`, or prune in the hourly cron instead of on every failure.
  - Cloudflare Access keeps anonymous traffic off the Worker entirely. On a custom domain, add a WAF rate-limit rule on `/api/auth/login` and `/api/inbound/*`.
  - Ask the website to queue and retry a lead when the Worker returns 5xx or 1027 (Unverified whether it does today; separate repo).
- Effort: S

### SEC-5 No audit trail; money records can be changed or deleted without a trace
- Severity: High
- Evidence:
  - `worker/src/routes/expenses.js:108-115`: staff can edit their own entry at any status, including after it is marked paid.
  - `worker/src/services.js:585-597` overwrites `date, vendor, category, amount, …` with no lock and no history. The `expenses` table has no `updated_by` (`server/src/schema.js:184-203`).
  - Payments don't record who entered them (`schema.js:150-159`, `services.js:249`).
  - Deletes are hard deletes: `invoices.js:90-96` (payments), `invoices.js:110-119` (invoices), `masters.js:73` (customers and other master data, cascading to contacts, timeline and lead details).
  - Sign-ins: only failures are counted, and the row is deleted on success (`auth-routes.js:45-49`), so there is no record of who signed in.
  - One shared `admin` account (`README.md:61`), whose actions can't be attributed to a person.
  - `docs/LAUNCH.md:48-51` still tells the team that capital spend routes to Donald AND Amit, but `services.js:566-583` marks every logged expense approved immediately.
- What goes wrong: Andrew logs $450 for ads and Nick marks it paid. Andrew later changes it to $4,500 and a different vendor. The budget meters and the next QuickBooks export follow, and nothing shows the old figure or who changed it. A manager's session, or a stolen one, can delete a payment or an unpaid invoice, leaving no record of who did it. After an incident there is no log of who signed in, from where, or when.
- Fix:
  - Add an `audit_log` table (at, user_id, ip, method, path, entity, id, before/after JSON). Write to it from a middleware on every non-GET under `/api`, and explicitly for sign-in success and failure, password and role changes, key rotations, backup downloads and customer emails. Include it in backups.
  - Lock expenses once paid: staff can no longer edit them, and managers must give a reason.
  - Add `created_by` to payments.
  - Void or soft-delete invoices, payments and customers instead of hard-deleting them.
  - Retire the shared `admin` account.
  - Correct `LAUNCH.md`.
- Effort: M

### SEC-6 One workflow run, or the CI token, can erase the live data and every backup
- Severity: High
- Evidence:
  - `deploy-cloudflare.yml:8-13` and `:144-149`: `seed: real` plus a typed `WIPE` runs `wipe.sql` against production.
  - `:24-30`: the secrets are repository-level (no `environment:` with required reviewers). So any branch's copy of the workflow can use `CLOUDFLARE_API_TOKEN`, which has Workers, D1 and R2 edit (`worker/DEPLOY.md:13-16`).
  - `worker/src/backups.js:76`: nightly backups go into the same bucket (`VAULT`) as the documents.
  - `backups.js:46`: `attachments` and `sample_documents` — the receipt photos and COAs — are in no backup at all.
  - D1 Time Travel is 7 days on the Free plan (`backups.js:9`, Cloudflare docs), but `DEPLOY.md:8` and `wipe.sql:3` promise 30.
- What goes wrong: Anyone or anything with write access to the repo can run the go-live wipe — a collaborator, an AI coding session with push rights, a stolen GitHub token. Or they can push a branch whose workflow deletes the D1 database and the R2 bucket, taking the data and its backups together. A deletion noticed after 7 days loses every receipt photo and COA for good.
- Fix:
  - Create a GitHub Environment `production` with a required reviewer (an AragoCor executive), limited to `main`.
  - Give the deploy step a token with Workers Scripts edit only; keep D1 and R2 admin tokens out of GitHub.
  - Delete the `real` reseed path.
  - Copy backups off the Cloudflare account weekly, using write-only credentials or object lock. Include attachments and the R2 documents.
  - Workers Paid gives 30-day Time Travel.
  - Correct the documentation.
- Effort: M

### SEC-7 Sessions can't be ended; the cookie can be overwritten from sibling workers
- Severity: Medium
- Evidence:
  - The token holds only `{uid, exp}` and lasts 12 hours (`auth.js:53-57`). `authRequired` checks that the user still exists and is active, nothing more (`:86-94`). Role changes and deactivation therefore take effect at once, which is good.
  - Logout only clears the cookie (`auth-routes.js:54-57`). A password change (`:69`) or an admin reset (`users.js:64`) only rewrites the hash, so existing sessions keep working.
  - The cookie is ``token=…; HttpOnly; Path=/; SameSite=Lax; …; Secure`` (`auth.js:110`), with no `__Host-` prefix. The parser at `auth.js:82` takes the first `token=` it finds.
- What goes wrong:
  - After the SEC-2 passwords are changed, a session an intruder already holds keeps working for up to 12 hours.
  - "Sign out" on a shared PC doesn't kill a copied cookie.
  - Another Worker under jameslerner7.workers.dev is same-site. If one of them (a client site, a prototype) has an XSS bug, it can set `token=<attacker session>; Domain=jameslerner7.workers.dev; Path=/api`. The browser sends that cookie first, so the victim ends up working inside the attacker's account.
- Fix:
  - Add a `session_version` column to users, carry it in the token, and compare it in `authRequired`. The user row is already read there, so this costs no extra query.
  - Increment it on logout ("sign out everywhere"), password change, admin reset and deactivation.
  - Rename the cookie `__Host-token` and set SameSite=Strict. This SPA's API calls are same-origin, so Strict works.
- Effort: S

### SEC-8 The public form writes into existing customers and emails everyone on every submission
- Severity: Medium. High if the website has no bot check (Unverified: separate repo).
- Evidence:
  - `worker/src/leads.js:418-423` matches an existing customer by `lower(name)` or by email.
  - `:435-437` then fills that customer's blank name, email and phone. `:443-445` adds a contact with whatever email was submitted. `:442` with `:386-389` replaces the company's Google Ads click.
  - `:452-456` sends `notify('lead.new', …)` on every submission, with the visitor's text quoted, from the company sender and to the team chat (`notify.js:109`, `:211`).
  - `routes/inbound.js:40-47` has no throttle, no dedupe window and no daily cap.
  - Customer email and document sends share one Resend account with the website (`notify.js:26-27`). Resend's free plan allows 100 emails a day; which plan AragoCor is on is Unverified.
  - `documents.js:604-613` offers every contact's email as a recipient when sending a document.
- What goes wrong:
  - A visitor types an existing customer's name and "please send invoices to accounts@lookalike.com." The system adds that contact to the real customer and mails the team the request under the customer's name. The next invoice email then offers that address as a recipient.
  - A bot submitting 50 times uses up a 100-a-day Resend quota (with two recipients). After that, quotes and invoices emailed to customers fail for the rest of the UTC day.
  - Each lead writes about 12 rows, counting against D1's 100,000 a day.
- Fix:
  - When a form submission matches an existing company, add a timeline note only. Don't fill fields or create contacts.
  - Mark contacts created by the form as "unverified (website)" in the recipient picker.
  - Cap inbound leads (for example 30 an hour) and switch to one summary email beyond that. Drop a repeat of the same email and message within 24 hours.
  - Label mail bodies "text from a website visitor — unverified."
  - On the website: Turnstile, or a honeypot plus a minimum time-to-submit.
- Effort: S–M

### SEC-9 Machine keys: accepted in the URL, stored in backups, and a leaked key does lasting damage
- Severity: Medium
- Evidence:
  - The inbound key is accepted from a header, the query string or the body: `routes/inbound.js:33` `c.req.header('X-Inbound-Key') || c.req.query('key') || b?.key`. The Ads key is also accepted from the query string (`routes/ads.js:18` `|| c.req.query('key')`), even though the Ads script sends the header (`client/src/adsScript.js:63`).
  - The inbound key is stored in `settings` (`leads.js:305-309`, `:340-349`), and `settings` is exported in every nightly backup (`backups.js:25`). That contradicts `keys.js:1-4` and README:120 ("never in a backup").
  - `routes/inbound.js:41-42` reads the whole JSON or multipart body *before* checking the key, with no size cap. `routes/ads.js:25` reads its body with no cap either. The GA route does cap it (`routes/ga4.js:9`, `:24-41`).
  - `ads.js:148` marks any conversion ids it is sent as "sent", and ids are sequential.
  - `ads.js:111-115` creates a campaign for every name sent, up to 5,000 per push (`:173`). `marketing.js:107-110` then refuses to delete any campaign that has results.
  - After the website moved to Vercel's signed token, the key alone still creates leads (`inbound.js:35-36`); Setup only stops *reporting* it (`setup.js:46-51`).
- What goes wrong:
  - The Ads key is visible to anyone with access to scripts in the Google Ads account (an agency, a contractor). With it, one POST with `sent: [1..1000]` marks every waiting conversion as uploaded. Won business then never reaches Google, while the Ads page says it did.
  - Another push plants 5,000 fake "active" campaigns with results that the app won't let anyone delete. About 20,000 rows per push also uses up D1's daily write allowance in a handful of requests.
  - The inbound key creates leads and emails at will, skipping the website's own checks.
  - The GA key overwrites 13 months of analytics.
- Fix:
  - Accept keys from the header only.
  - Move `inbound_key` to `connection_keys`, which backups already exclude.
  - Check the key or token *before* reading the body, and cap bodies (reuse `capped()`: about 64 KB for inbound, 4 MB for ads).
  - In `ads.store`, only mark ids that were in the last `pending()` answer, and cap new campaigns per run.
  - Rotate keys when people leave. Consider Access service tokens for the three machine paths.
- Effort: S

### SEC-10 Old Worker versions probably still answer at public version URLs against live data
- Severity: Medium. Unverified: I didn't request these URLs.
- Evidence:
  - `worker/wrangler.toml` sets neither `workers_dev` nor `preview_urls`. Per Cloudflare, version URLs follow `workers_dev` (on by default), "are publicly available", are created by every `wrangler deploy`, and use that version's configuration and resources — the same D1 and R2.
  - `worker/DEPLOY.md:179-196` publishes the full version ids (a4988952-…, 20325ba5-…, 534d7e92-…, 462fa86d-…, ab0794c6-…, f02f77c6-…, fd71f59c-…) that `<version-prefix>-aragocor.jameslerner7.workers.dev` URLs are built from.
- What goes wrong: Those builds predate the D1-backed sign-in back-off (`DEPLOY.md:198-200`). The comment at `auth-routes.js:9-11` says the earlier in-memory count "never really held anyone back." An attacker can guess passwords against an old version's `/api/auth/login`, against the live users table. Fixes shipped now — and Access on the main hostname — don't cover those URLs.
- Fix:
  - Set `preview_urls = false`, and `workers_dev = false` once a custom domain is live.
  - Check the dashboard (Workers → aragocor → Settings → Domains & Routes) and delete old versions.
  - Stop publishing version ids.
- Effort: S

### SEC-11 No Content-Security-Policy; no HSTS or Permissions-Policy
- Severity: Medium
- Evidence: API responses get `nosniff`, `SAMEORIGIN`, a referrer policy and `no-store` (`worker/src/index.js:43-48`); static files get nosniff, SAMEORIGIN and the referrer policy (`client/public/_headers:1-4`). Neither sets a CSP, HSTS or Permissions-Policy (repo-wide grep found none).
- What goes wrong:
  - Today React's escaping is the only thing stopping XSS. One future `dangerouslySetInnerHTML`, markdown renderer or dependency bug would run script that can call every API as the signed-in user.
  - HSTS: workers.dev is covered by the `.dev` preload list, but a custom `.com` domain is not, so a first visit over http:// can be intercepted.
  - Stored files are framed on the Documents page with no sandbox.
- Fix:
  - Add to both `_headers` and the API middleware: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; frame-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`.
  - Ship it as Report-Only for a week first; what react-pdf needs is Unverified.
  - On API responses use `default-src 'none'`. Add `CSP: sandbox` on non-PDF file downloads.
  - Set `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`.
  - On a custom domain: HSTS of at least 6 months with includeSubDomains, Always Use HTTPS, and TLS 1.2 minimum.
- Effort: S (M including CSP testing)

### SEC-12 Backups are plaintext JSON with password hashes and the inbound key, stored beside documents under predictable names
- Severity: Medium
- Evidence:
  - `backups.js:11-12` exports `users` whole, including `password_hash`, and `:25` exports `settings`, including `inbound_key`.
  - Backups are stored as `backups/<day>/part-N-of-M.json` (`:74`, `:83`) in the documents bucket, and documents as `documents/<id>/v<n>.<ext>` (`vault-store.js:26-28`).
  - Admins download backups as plain JSON (`routes/backup.js:17-32`, `:40-48`).
  - The bucket is private today: the workflow creates it with defaults and the code never makes a public URL. Its current dashboard setting is Unverified.
- What goes wrong: A backup left on an executive's laptop contains every customer, price and invoice, plus all password hashes, which are weak offline at 40k iterations. If anyone ever turns on the bucket's public r2.dev URL — for example to serve logos to the website — every document and every backup can be downloaded by guessing the obvious names.
- Fix: Drop `password_hash` and the inbound key from exports (a restore sets new passwords). Use a separate, never-public bucket for backups, and random object names for documents. Encrypt downloaded backups.
- Effort: S

### SEC-13 Staff can read everyone's mailed notifications, including morning digests
- Severity: Low
- Evidence: `routes/notify.js:125-127` (`GET /log`) has no role check. `notify.js:171-179` stores every hub mail — mentions, tasks — in full, and `hub.js:318` stores each person's digest. The inbox itself is correctly per-user (`routes/inbox.js:9-15`).
- What goes wrong: Andrew reads Donald's digest (his tasks, follow-ups and unread inbox titles) and mention mails meant for Nick.
- Fix: Make the log manager-only, or leave out person-addressed events.
- Effort: S

### SEC-14 Staff can attach files to any expense or invoice; uploads link to any record
- Severity: Low
- Evidence: `routes/attachments.js:76-80` lets any user post to any expense or invoice. Every logged expense is "approved", so `:30-33` prevents anyone from ever removing it, even an admin. `documents.js:382` leaves upload links unchecked.
- What goes wrong: A staff member adds a misleading "receipt" to someone else's paid expense, or to a manager-only invoice, and it can never be removed.
- Fix: Allow attachments only on your own expense, or for managers; make invoice attachments manager-only; check that links exist.
- Effort: S

### SEC-15 Chat-webhook allowlist admits attacker-owned endpoints and follows redirects
- Severity: Low
- Evidence: `notify.js:102-107` allows any `*.logic.azure.com`, any `*.powerplatform.com`, and all of discord.com; the probe accepted `https://prod-27.westus.logic.azure.com/...`. `:147-150` calls `fetch(url, …)`, which follows redirects.
- What goes wrong: A manager session, or an intruder holding one, points the channel at a Logic App or Discord webhook they control. From then on every lead, quote decision and team post (`notify.js:109`) streams out, and it continues after the password is changed.
- Fix: Use `redirect: 'error'`, email all managers whenever the webhook changes, show its host on the page, and write it to the audit log.
- Effort: S

### SEC-16 A file named in non-Latin script, or with a line break, cannot be downloaded
- Severity: Low
- Evidence: `routes/documents.js:186`, `attachments.js:58` and `samples.js:178` build `filename="${name}"` directly from the uploaded name. In the probe, `报价单.pdf` threw "Cannot convert argument to a ByteString", and a name containing CR/LF gave "invalid header value." This was on Node 22; workerd follows the same Fetch rule (Unverified on workerd). `vault-store.js:35` stores the same name in R2 metadata.
- What goes wrong: A customer's COA named "质检报告.pdf" returns a 500 on every view. For the vault, it may even fail at upload (Unverified which).
- Fix: Send `filename="<ASCII fallback>"; filename*=UTF-8''<percent-encoded>`, and strip control characters on upload.
- Effort: S

### SEC-17 Switched-off modules still take staff writes that change the dashboard
- Severity: Low
- Evidence:
  - The switched-off pages "still answer" (`README.md:83-86`).
  - Staff can still write to them: `inventory.js:66`, `:85`, `production.js:39`, `shipments.js:56`, `:62`, `:77`.
  - Those writes feed the "stock on hand & value" and "production this month" tiles (`dashboard.js:8-18`, `:53-54`).
  - The role checks match the README table, and orders and invoicing from orders stay manager-only (`orders.js:62-128`), so no current rule is bypassed.
- What goes wrong: Stray entries change the executives' dashboard, and there is no visible page on which anyone would notice them.
- Fix: While a module is switched off, return 410 for its writes (one flag per module).
- Effort: S

### SEC-18 The Express server, if ever deployed, starts with the README passwords
- Severity: Low (production runs the Worker)
- Evidence:
  - `server/src/seed.js:684` defaults to demo mode, and `server/src/index.js:7-9` prints admin/admin123 and the rest.
  - `docker-compose.yml:12-15` sets `COOKIE_SECURE=0` and `SEED_DEMO=1`.
  - `server/src/app.js:55` parses up to 40 MB of JSON on every `/api` route before any auth.
  - The sign-in back-off is in memory (`server/src/routes/auth-routes.js:11`).
  - `docs/HOSTING.md:22` still calls a VM running this server "recommended."
- What goes wrong: Someone follows HOSTING.md for a second site or a fallback, and admin/admin123 works on the internet.
- Fix: Require an explicit seed mode and random passwords, default the Secure cookie on, apply the large JSON limit only to upload routes — or mark `server/` as a test mirror only.
- Effort: S

### SEC-19 `fetch-brand.yml` puts its input straight into the shell
- Severity: Low
- Evidence: `.github/workflows/fetch-brand.yml:25` `URL="${{ inputs.url }}"`, in a job holding a `contents: write` token.
- What goes wrong: Only someone who can already dispatch workflows can exploit it, so the gain is small; still, crafted input runs in the shell with a write token.
- Fix: Pass the input through `env:`, as `deploy-cloudflare.yml` already does.
- Effort: S

---

## Routes missing a check I'd expect

Every write route in `worker/src/routes/` was reviewed. Role checks elsewhere match the README roles table. Object-level checks are present where they matter:
- expenses: owner, or manager (`expenses.js:113`)
- comments: author, or manager (`comments.js:45`, `:57`)
- timeline entries: author, or manager (`leads.js:47`)
- tasks: whoever asked, the assignee, or a manager (`tasks.js:90`)
- inbox: own items only (`inbox.js`)
- profile: own, or admin (`people.js:24-26`)
- backups: admin (`backup.js:15-48`)
- script and inbound keys: manager (`ads.js:36`, `marketing.js:209`, `notify.js:143`)
- Resend key, GA key file, chat webhook: never returned to anyone

The gaps:

1. `POST /api/documents/:id/email` (`documents.js:158`): no role check, and recipients are free (SEC-1).
2. `POST /api/documents/upload` (`documents.js:199`): creates an *issued* document; `linked_type`/`linked_id` unchecked (SEC-1, SEC-14).
3. `PUT /api/people/me` (`people.js:24`): email unverified, but used as Reply-To on customer mail (SEC-1).
4. `PUT /api/expenses/:id` (`expenses.js:108`): staff can edit their own entry after it is paid (SEC-5).
5. `POST /api/attachments/:type/:id` (`attachments.js:76`): any user, on any expense or invoice (SEC-14).
6. `GET /api/notify/log` (`notify.js:125`): any user reads other people's mail (SEC-13).
7. Switched-off modules — `POST /api/inventory/movements`, `/transfer`, `POST /api/production`, `POST|PUT /api/shipments`, `/status`: still live for staff (SEC-17).
8. `POST /api/documents` (`documents.js:195`): `linked_id` and `source_document_id` unchecked (minor).

By design, every signed-in user can read every document, vault file, attachment and sample document by sequential id ("View all modules"). Don't put HR or banking documents in the vault.

## Perimeter: Cloudflare Access (Zero Trust Free, up to 50 users)

**Recommended before Oct 15.** Access stops anonymous traffic at Cloudflare before the Worker runs. That addresses SEC-3 and most of SEC-4, and adds MFA through the identity provider: Google Workspace or Microsoft 365 if AragoCor has one, otherwise Access's email one-time PIN.

- **Where.** Put the app on a custom domain in a Cloudflare zone. The aragonite* domains are already on Cloudflare; aragocorminerals.com's DNS sits with Vercel. Then set `workers_dev = false` and `preview_urls = false`, otherwise the workers.dev and version URLs stay a way around Access (SEC-10). Access can be switched on for workers.dev with one click, but whether path-level bypass works on a workers.dev hostname is Unverified.
- **Policies.**
  - One application for the hostname: Allow the 6 users plus James.
  - More-specific applications for the three machine paths:
    - `api/inbound/*` — the website, Zapier and the like
    - `api/ads/sync` — the Google Ads script
    - `api/ga4/push` — the Apps Script
  - Prefer **service tokens** over Bypass for these paths. Both Google scripts can send `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers through `UrlFetchApp`, and so can the website's Vercel function; the Worker still checks the Vercel token and the keys behind them. Bypass only `api/inbound/lead`, and only if a form tool can't send headers.
  - Leave the rest of `/api/ads/*` protected.
- **What breaks, and the remedy:**
  1. The deploy workflow's "Verify live" step (`deploy-cloudflare.yml:244-257`: health, login probe, SPA shell) gets a redirect. Give it a service token as a repository secret.
  2. When an Access session expires mid-use, `fetch('/api/…')` is redirected cross-origin to `<team>.cloudflareaccess.com`. The browser reports a CORS failure rather than a 401, so pages show generic errors until a reload. Make the Access session longer than the app's 12-hour cookie, and have `client/src/api.js` reload the page on a network error.
  3. Installed PWA: the service worker only handles navigations (`client/public/sw.js:35-38`), so it is unaffected apart from its install fetch, which retries on the next visit. On iPhones the standalone app keeps its own cookies, so the login (an OTP email) happens inside the app — test this on each person's phone.
  4. Links in notification emails pass through the Access login first, then land on the right page.
  5. The Sec-Fetch-Site / JSON-only middleware is unaffected.
- **Optional.** Verify the `Cf-Access-Jwt-Assertion` header in the Worker, to refuse anything that didn't come through Access.

## Audit trail — what exists today

- **Who did it is recorded on:** documents (created_by, voided_by, revisions and customer emails with the sender); sample steps (each step's `*_by`); and the last editor only on domains, links, asset files, web reports, campaigns, ad results, lead details, notify recipients, settings and keys. Brand edits keep every version.
- **Nothing is recorded on:**
  - expenses — no editor, edits overwrite in place
  - customers — no editor
  - payments — no recorder
  - invoice deletions
  - contact changes
  - deletions of any kind, all hard deletes
  - sign-ins — none logged; failures live for 15 minutes
  - backup downloads
  - key rotations — only the last `updated_by` is kept
- **Recovery:** D1 Time Travel (7 days on Free) and the nightly R2 JSON backups (30 days, plus monthly copies for a year). Without a change log you can't tell what to restore. See SEC-5 for the fix.

## Done well

- **SQL.** Every query is parameterized. Dynamic identifiers come only from code constants: `crudRouter` parse functions return fixed keys (`masters.js:35-58`). Search escapes `%` and `_` (`search.js:10`), and lists use `json_each`, not string-built `IN (...)`.
- **Role checks.** Enforced on the server for every write reviewed and consistent with the README table. Role and active status are re-read on every request (`auth.js:90-91`), so a demotion or deactivation takes effect immediately.
- **Website token check.** `website-token.js` is careful:
  - RS256 only, `kid` required, `crit` refused
  - exact issuer, audience and subject, plus the team and project ids, which can't be renamed or taken
  - `exp` required, with 60 seconds of skew
  - keys fetched only from the configured issuer, RSA of at least 2048 bits
  - re-fetch rate-limited with backoff, 2-second timeout, fails closed
- **Outside-service keys.** The Resend key, GA key file and chat webhook are write-only: never returned to a browser (`notify.js:188-195`, `setup.js:259`, `documents.js:616`) and excluded from backups (`backups.js:46`). All generated keys are 192-bit random and compared in constant time. The GA push body is size-capped.
- **Output handling.**
  - No `dangerouslySetInnerHTML`; React escapes all rendered text.
  - Stored links are scheme-checked by `parseLink`, with embedded logins refused.
  - Mail is plain text only (no HTML injection), and its links come from `APP_URL`, not the Host header.
  - CSV exports neutralize `= + - @ Tab CR` (probe-checked); XLSX cells are inline strings.
  - The login return path refuses `//` (`Login.jsx:18`).
- **Uploads.** An allowlist of formats, with the Content-Type chosen by the server (no HTML or SVG), plus `nosniff` and `SAMEORIGIN` on every API response. Size caps apply, and paths are stripped from filenames. Document amounts are computed on the server; documents are voided, never deleted.
- **CSRF.** The Sec-Fetch-Site check plus JSON-only bodies refuse cross-site and same-site writes. No GET has a harmful side effect, and no CORS headers are sent.
- **Deploy workflow hygiene.** Wiping needs a typed `WIPE`; free-text input is passed through `env`; the default token has read-only permissions; `JWT_SECRET` was rotated at go-live; accounts got random passwords.

## Unverified (and why)

- Whether users changed their go-live passwords, and whether any old run logged a typed Cloudflare token or that token was rolled: I didn't open run logs.
- Who has read access to the repo and its Actions: the collaborators API was blocked by this environment's proxy.
- The website's bot protection and retry behaviour: separate repo.
- AragoCor's Resend plan and quota.
- The R2 bucket's public-access setting: dashboard only.
- Whether old version URLs answer: I made no production requests.
- Whether Access path-level bypass works on a workers.dev hostname.
- What CSP react-pdf needs.
- workerd's behaviour for non-Latin-1 header values: tested on Node 22 only.
- The SEC-4 figures: computed from the code and Cloudflare's published limits, not load-tested.

## Docs that overstate protections

| Doc says | Code does |
|---|---|
| README.md:521-523 "passwords hashed with scrypt" | The Worker uses PBKDF2 at 40k iterations |
| auth.js:3-5 "per-account lockout" | No per-account lockout exists |
| DEPLOY.md:8, wipe.sql:3 "30-day Time Travel" | 7 days on the Free plan |
| README.md:120, keys.js:3-4 "never in a backup" | The inbound key is in every backup |
| LAUNCH.md:48-51 approval tiers | Spend is approved as soon as it is logged |

## Sources for platform facts

- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 pricing and row accounting](https://developers.cloudflare.com/d1/platform/pricing/)
- [D1 limits (Time Travel 7 days on Free)](https://developers.cloudflare.com/d1/platform/limits/)
- [Workers version / preview URLs](https://developers.cloudflare.com/workers/configuration/previews/)
- [PBKDF2 100,000-iteration cap on Workers (payloadcms#18274)](https://github.com/payloadcms/payload/issues/18274)
- [Resend account quotas](https://resend.com/docs/knowledge-base/account-quotas-and-limits)
