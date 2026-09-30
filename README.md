# AragoCor Minerals — Internal System

A complete internal management system for AragoCor Minerals LLC, modeled on the
Stockton, CA aragonite processing operation and designed to be **fully
transferable to additional U.S. sites** (per the operating model). It covers
inventory & warehouses, sales & customers, operations & logistics, and an
**expense authorization module implementing the Expense Authorization &
Approval Policy v1.0**.

**Live:** https://aragocor.jameslerner7.workers.dev — on Cloudflare (Workers,
with data in D1 and document files in R2), deployed from `main` by the
**Deploy to Cloudflare** GitHub Action. See [docs/HOSTING.md](docs/HOSTING.md)
and [worker/DEPLOY.md](worker/DEPLOY.md). **Keeping it running** — what runs by
itself and when, what to connect once, what to do when something looks wrong,
and how to get everything back: [docs/OPERATIONS.md](docs/OPERATIONS.md).
**Settings → Setup** in the app checks each connection live (`server/src/setup.js`,
mirrored in the Worker; `GET /api/setup`) — email, alert recipients, website
leads arriving since the key last changed, Google Analytics (by the Google
script or a key file, and whether the script has gone quiet), the Google Ads
script and what it finds in the account (the four conversion actions by their
exact names, near misses named, auto-tagging — the script makes whichever are
missing, secondary, and turns auto-tagging on), nightly backups, the team's
emails — each done, needing a look, or still to do, with how and where; the
one step it cannot see, starter passwords, an admin confirms.

It installs like an app on a phone or a computer (a web manifest and a small
service worker in `client/public`, which keeps no copy of pages or data — it
only shows an offline page when there is no network). Every night a copy of
everything is made by itself — into R2 on Cloudflare (`worker/src/backups.js`,
a part an hour from 10:00 UTC), or a database file in `DATA_DIR/backups` on
the Express server (`server/src/backups.js`) — kept 30 days, and the first of
each month for a year; Users & Access lists them for download, and
`worker/scripts/backup-to-sql.js` turns one back into SQL for a restore.

Built with **React (Vite)** on a **Cloudflare Worker** (`worker/`: the API,
D1 for the data, R2 for document files), deployed from `main` by GitHub
Actions. `server/` is the old Express version of the API: it is **not
deployed and is frozen** — production logic lives in `worker/` — except that
`server/src/schema.js` (the database schema) and the `server/src/*.json`
configs are still read by the Worker build. The Express app still runs on
plain **Node.js ≥ 22.5**, with no external database and no native modules.

## Quick start

```bash
npm run setup     # installs server + client dependencies
npm run build     # builds the web UI
npm start         # starts everything at http://localhost:4000
```

On first start the system creates `server/data/aragocor.db` and seeds it with
demo data mirroring the Stockton operation (April–August payment-schedule
figures, GEO offtake, LSI/Transhold vendors, the pending equipment queue).

**Demo logins** — change every password after first sign-in (key icon, bottom
of the sidebar):

| Login | Password | Role | Maps to |
|---|---|---|---|
| `donald` | `donald123` | admin | Executive approver (policy §4) |
| `amit` | `amit123` | admin | Executive approver (policy §4) |
| `shane` | `shane123` | manager | Site Lead — Stockton |
| `nick` | `nick123` | manager | Finance approver |
| `andrew` | `andrew123` | staff | Marketing (submits expenses) |
| `admin` | `admin123` | admin | System administrator |

To start from a clean slate, stop the server and delete `server/data/`.

**Hosting for the whole team:** see [docs/HOSTING.md](docs/HOSTING.md) — a
ready-made Render blueprint (`render.yaml`), Docker/`docker-compose.yml` for
Railway/VPS/office PC, backups, and the go-live checklist.

### Development mode (hot reload)

```bash
npm run dev:server    # API on :4000
npm run dev:client    # UI on :5173 (proxies /api to :4000)
```

## Modules

**The menu** — the system is the sales and marketing hub, and the menu says
so: *Sales & marketing* (Customers, Samples, Documents, Invoices, Marketing)
and *Spend* (Expenses & Budgets). At its foot, below a rule: Assets,
Help & guides, and **Settings** (Products & prices, Brand, and Users & Access
for admins), closed until someone opens it or is on one of its pages. The
operations pages — Stock & Movements, Production, Shipments, Equipment, Sites,
Warehouses — and Plan & payment schedule and Sales Orders are switched off,
not removed: they still answer at their old addresses with their data intact,
and one line in `client/src/components/Layout.jsx` brings any of them back. A
sample pull no longer moves stock; it records the lot and values the material
at list price for the QuickBooks export, so a pull is never refused for want
of a stock count.

**Dashboard** — opens on **Needs you**: what is waiting on whoever is signed
in — expenses and documents awaiting their vote, sample requests to approve,
samples to pull or ship, their own drafts, follow-ups on their own samples and
the ones out over 30 days to close with an outcome, and for managers invoices
past their due date and domains about to lapse — each line linking to exactly
those items, late ones first, with one-click starts for the everyday jobs
(submit an expense, request a sample, file a document). Below it, **the
company at a glance**: headline tiles that each open their page — stock on
hand & value, production this month, open orders, outstanding receivables
(and how many are overdue), shipments in transit, samples in the pipeline and
the expense-approval queue. A tile turns red only for a late **Needs you**
line of its own, so red means late and the viewer's to act on — nobody sees
red for approvals or receivables their role cannot touch. Then two columns:
the production and sample-conversion charts (last 6 months, each led by its
headline figure); beside them low stock, active shipments and recent stock
movements. On a phone the columns become one, short lists first. Every late
sample, whoever it is waiting on, is on Samples under **Overdue**.

**Notify** (Settings → Notify) — nothing in the system waits for an approval
vote. When something happens that a team member asked to hear about — a new
lead, a sample request (or one left waiting over a day), a quote sent,
accepted or unanswered for a week, spend logged at or over an editable review
figure, Google Ads spend past what was budgeted, an invoice past due, a domain
about to lapse — they get an email, and every notification is logged on the
page with who it went to and whether it was sent. Mail goes through Resend:
a manager pastes the key on the page (**Mail service**) and can change the
address it is sent as; `RESEND_API_KEY` / `NOTIFY_FROM` on the server win when
set, and `APP_URL` (a var in `wrangler.toml`) makes the links in each mail.
Keys set in the app live in `connection_keys` (`src/keys.js`): written, used,
never sent back to a browser and never in a backup. Without a key
notifications are logged rather than sent, so the flow can be watched first. The time-based
checks run every morning (a Worker cron; every six hours on Express) and raise
each thing once. `server/src/notify.js` and `worker/src/notify.js` hold the
event list and wording, kept the same in both.

**Help & guides** — the guide lives in the app, not only in this repo: a
start for each role, how every page works (using the real button names), how
to undo a mistake, and a glossary of the terms the system uses. Every page
header has **How this page works**, which opens that page's entry. The content
is one file, `client/src/help.js` — when a button or a rule changes, change it
there too.

**The team hub** — where the team talks and hands work to each other, next
to the work itself (`hub.js` on both backends). Every sample, quote and
document, invoice, spend entry and campaign has a **Discussion** and
**Tasks**; a company's discussion is its timeline. Typing `@` and a name
completes a teammate (`@username`, or `@Firstname` when only one person has
it): they get it in their **Inbox** and by email (if their profile has an
address), and whoever is already in the conversation — earlier voices, and
the people the record belongs to — gets the reply in their Inbox. **Tasks**
(`/tasks`) are given to a teammate or kept for yourself, with a due date and
optionally a record; the person given one is told and mailed, whoever asked
hears when it is done, and due tasks show in **Needs you**. The **Team board**
(`/team`) is updates for everyone, with replies, beside the team directory
(title, email and phone from each person's **profile**). The menu counts
unread items and tasks due. A **morning digest** email (8am California, the
Worker's hourly cron slot 15:00 UTC) lists each person's tasks due or late,
their lead follow-ups due, what waits for a manager and what is unread — only
on days there is something; it can be turned off on the profile. Events can
also go to the team's **chat channel** (Slack, Google Chat, Microsoft Teams or
Discord incoming webhook, set on Settings → Notify), each with a link back
into the system. Tables: `comments`, `tasks`, `inbox_items`, `user_profiles`.
Every fan-out is one statement however many people it reaches, because D1
counts each statement against 50 per request on the Free plan; the smoke
test holds a team post, a comment, the digest and each morning job under
that.

**Search everything** — one box at the top of every page (`/` or Ctrl+K
from anywhere) finds a company, a document or quote, a sample, a file, a
link, a domain, spend or a guide page by any word in it, grouped and capped
at six a group, and Enter opens the first hit (`GET /api/search?q=`, two
letters or more; each page reads `?q=` into its own search box). The
dashboard's **What's happening** panel (`GET /api/dashboard/feed`) is the
newest lines on every company's timeline — a lead arriving, a sample
requested, a quote sent or answered, a call logged.

**Assets** (the asset locker, in the code and the API) — everything the
company reaches for, in one place. *Files*: the logo files, product photos,
website images, brochures, certificates — each added on a shelf (Brand,
Website, Product photos, Sales material, Certifications, or one you name)
with a name, an owner, tags for search and notes. The bytes go through the
Documents vault as an uploaded file (versioned, backed up, open from Documents
too; `asset_files` is the shelf, `POST|PUT|DELETE /api/locker/files`), so
replacing a file keeps the old one as a version, and taking a file off a shelf
leaves it in Documents. Images preview on the shelf; **Copy link** gives an
address any signed-in colleague can open, for a message instead of an
attachment.
*Domains*: every domain AragoCor owns, with its registrar, DNS host, expiry
date, auto-renew and who holds the registrar login. A pasted web address is
reduced to its domain (`https://www.AragoCorMinerals.com/about` →
`aragocorminerals.com`), so the same domain cannot be listed twice. Renewal
status is computed from the dates, and managers' **Needs you** warns when a
domain has expired, expires within 30 days with auto-renew off, or has passed
its auto-renew date with no new date recorded (a declined card is how auto-renew
fails). *Links*: a library of links to where things live — the RFP tracker,
the audit history, shared folders — on free-text category shelves, each with an
owner and notes. Every entry is clickable, so a link must be http(s): a
`javascript:` or `data:` link is refused, and so is one with a login embedded
in it. The locker records who holds a login, never the password. Everyone can
look; anyone adds and edits files and links; deleting, and anything about a
domain, is a manager's.

**Inventory** — product catalog (**Settings → Products & prices**: bulk /
super sacks / 50 lb bags / fines, each with price and low-stock threshold),
warehouses (**Settings → Warehouses**), current stock by warehouse, and a full
movement ledger (receipts, issues, adjustments, transfers). Stock
can never go negative — every issue is validated against the ledger.

**Leads & customers** — every company the sales work runs through, from
first contact to customer, on one list. A lead is a company at its first
stage with what makes it qualified: where it came from (the website form, a
sample request, a trade show, a referral, outreach, ads), what it asked for,
who owns it and what happens next, with a date that shows in the owner's
**Needs you**. The stage moves by itself — a sample request makes it
Sampling, a spec approval or a trial order moves it on — and **Not a fit**
closes it with the reason, keeping the history. Each company has a
timeline: calls, emails, meetings and notes anyone logs, website forms as
they arrive, and the system's own moves. Anyone adds a company; managers
delete. The lead fields live beside the customers table (`lead_details`,
`customer_activities`) so the live table needed no rebuild.

*The sales engine* (`server/src/leads.js`, `hub.js`, `documents.js`, mirrored
in the Worker). Every open lead carries a **score** out of 100 — hot from 60,
warm from 35 — from its source, a company email and a named contact, what it
asked for, samples asked for, in hand or passed, a quote waiting, recent
touches (anything but the system's own lines), a dated or overdue next step,
and how long it has been quiet; the company view lists every point
(`leadScore`). The list reads it from one query (`LIST_SQL`), so the page is
still one request. **Board** lays the pipeline out by stage, hottest first,
with each column's quoted value; **Mine** and the orders (next step, hottest,
quietest, name) work on list and board alike. A lead **going cold** — an
owner, not closed or a customer, no touch for 14 days and nothing planned —
lands in the owner's inbox once a fortnight at most (`goingCold`,
`lead_nudges`; the Worker runs it at 16:00 UTC), in their morning digest and
in Needs you. **Insights** (`GET /api/customers/insights?days=`) sets out
what turns into business over a period: quotes won and lost with the reasons
sorted by their words into price, freight, spec, timing and competitor, why
companies were not a fit, what samples led to, which sources and markets
become customers, the median days from first contact to first invoice — and
the few things worth acting on, in plain words. An issued quote, invoice or
data sheet can be **emailed to the customer** (`POST
/api/documents/:id/email`): the file as issued, attached; from the person's
name at the configured sender address, replies to their own address; each
send kept in `document_emails` and a sent one noted on the company's
timeline. Without a mail key nothing pretends to go: the page offers the file
and a prefilled message for the person's own email app. The sweep also
raises **The Google Ads connection stops syncing** once each time the script
misses two days.

**The website form** — `POST /api/inbound/lead`, as JSON or a plain form
post: `company`, `name`, `email`, `phone`, `message`, `segment`, `website`.
It creates the lead, or matches an existing company by its email, then by a
contact's email, then by the exact company name when a real one was typed
(never a name made from gmail.com), files what they wrote on its timeline
marked unverified, sets "reply to their enquiry" as the next step, and emails
whoever ticked *a new lead arrives* (the same message twice in a day once;
twenty an hour, then one note). An existing company's record is never changed
by the public form. The company website
proves who it is with the short-lived token Vercel signs for each run of its
functions (OIDC), sent as `Authorization: Bearer …`; it is checked against the
keys Vercel publishes for the team (`website-token.js` in both backends: RS256
only, keys kept an hour, fetched again at most once a minute — and while
Vercel fails, 5 s after a failure, then longer — anything unexpected
refused). Only production deployments of the Vercel project
aragocor-buddy-finder are trusted — a preview is built from any branch — so
there is no key to copy into Vercel.
An `INTERNAL_LEADS_KEY` left there from before still lets in anything that can
read it, previews included: a request with the website's token and that key
too is noted as `vercel+key`, and Setup asks for the key to be deleted on
Vercel and replaced with **New key** — as it also does while the key is older
than the website's first signed request. Once the website has come in signed,
nothing sent with the key alone speaks for it.
`WEBSITE_OIDC_ISSUER`, `WEBSITE_OIDC_AUDIENCE` and `WEBSITE_OIDC_SUBJECTS`
(comma-separated) change who is trusted by name; `WEBSITE_OIDC_OWNER_ID` and
`WEBSITE_OIDC_PROJECT_IDS` by the team and project ids, which a rename keeps
and nobody else can take. Setup also warns when the website's morning check
has not come in for 26 hours. Any other form tool that can send a
web request uses the key shown on Settings → Notify, sent as the
`X-Inbound-Key` header (never in the URL or the body), which can be rotated on
the page; the body is read only once the caller is known, and up to 64 KB.
`POST /api/inbound/check`, with the token or the header key, creates nothing: the website's daily health check calls it, so Setup
ticks *Website leads arrive* without a test lead. Only a signed check is
noted — the key alone could be anyone's who read it on Vercel. Deploy this
system before the website stops sending the key: an older one refuses a lead
that carries only the token, and answers the check with its sign-in wall,
which the website's health check reads as `out of date`.
The company website (aragocor-site) also sends where the lead came from:
the first visit's `utm_*` tags, `landing_page` and `referrer`, and the latest
Google Ads click (`gclid`, or `gbraid` / `wbraid`) with `click_at` — its
pages keep them for 90 days. They are stored per company in
`lead_attribution` (first touch kept, a newer click replaces the old one),
shown as **Came from** on the company, and a lead from an ad click is marked
from Google Ads — which is what lets won business be reported back to Google
Ads.

**Sales** — invoices (created from an accepted quote or standalone), payments
with automatic unpaid/partial/paid status and overdue flags. Sales orders are
switched off with the operations pages.

**Samples** — the sample program (Andrew), per
[docs/sample-program.md](docs/sample-program.md): trial quantities to
prospects by market segment, `requested → approved → pulled → shipped →
closed`, with every rule enforced server-side. ≤ 50 lb of a standard grade
auto-approves; larger or specialty requests need a manager, who cannot
decide their own. A pull records the lot and deducts stock through a
movement tagged `sample` (never counted as sales); shipping requires an
attached COA and tracking number and schedules follow-ups at +7/+14/+30
days; closing requires an outcome — spec approved, trial order (linked to
its sales order), rejected with a coded reason, or no response — and
success advances the account's pipeline stage. Accounts/contacts can be
created inline with a request. The dashboard tracks overdue steps
(1-day SLAs), shipped-without-outcome, follow-ups due, and the monthly
sample-to-order conversion funnel; pulled material exports to QuickBooks
as Marketing lines (see [docs/QUICKBOOKS.md](docs/QUICKBOOKS.md)).

**Documents** — the branded document system
([docs/document-system-spec.md](docs/document-system-spec.md)): a versioned
brand record (palette, type, logo constraints, company block) that every
template reads, so no document hardcodes a color or an address. Phase 1 ships
invoice generation end to end — Generate on an invoice maps the Sales record
into the template, previews the PDF in the browser (rendered client-side, no
headless browser), then a manager issues it — that is the sign-off, no vote in between — and it
stores the file and writes the register row. The amount the document commits
to is worked out on the server — from the invoice's own lines, or a quote's
priced lines — never taken from the browser, and only a manager issues. An invoice document carries **its invoice's own
number** rather than a second identifier. Numbers are allocated at issue so
abandoned drafts burn none: the number is reserved when the manager clicks
Issue, just before the final PDF is drawn, so the issued file prints it;
documents are voided, never deleted; every document pins the brand version it
was generated under, so a reissue reproduces the letterhead of its own date.
**Documents** (the register) lists every generated document beside every filed
one, with the customer and the source record each came from — filter by type,
status, customer, date range, or search by number, title or customer. Row
actions are view, download and void; a voided document keeps its number and
stays in the list, struck through. It is also the **assets vault**: files this
system did not generate (lab COAs, the OMRI listing, signed contracts,
presentations, as PDFs or scans) are filed in the same register, carrying no
document number. Document bytes live in object storage — R2 on Cloudflare, the
persistent data volume on the Express deployment — and the database keeps only
the index: object key, original filename, size, content type, uploader, when,
and version. Every version is kept and stays downloadable; a reissue never
overwrites the file a customer already has.

**Quotes** — every quotation and what the customer said to it. Anyone drafts
one (the preview is the document); a manager issues it, and that is the
sign-off — no vote in between, which is also true of invoices now. Then it
waits on an answer: **accepted** (an invoice is raised from it, the company
moves on to Customer), **declined** with the reason, or **expired** when its
validity runs out. The answer lives beside the register row
(`quote_outcomes`); the company's timeline records the quote sent, answered
and invoiced; Needs you chases a quote with no answer for a week or about to
run out. A technical data sheet still needs a review before issue, because it
carries lab claims. **Email** sends an issued quote to the customer from the
page, and **Win / loss** at the top counts what was won, lost and waits, with
the reasons quotes are declined.

**Quotations** are built on the Quotes page (customer, validity period,
priced line items), previewed live, and issued by a manager.
A quote has no Sales record behind it — it commits to nothing and bills nobody —
so its line items live on the document, which is what lets an accepted quote
**convert to an invoice**: a real invoice with its own Sales number, carrying
the quoted lines across, with the two register rows linked. The quote itself is
left as it was sent.

**Technical data sheets** are built from a format definition shared with the
website resources library, so a sheet published to aragocorminerals.com and one
attached to a quote report the same sections, units and test methods. They keep
the existing `TDS-OA-001` numbering (no year — a sheet is revised, not reissued
annually) and need a technical review before issue, because they carry lab
claims. The system supplies no figures: a value the lab has not given prints
**"Not established"** rather than a blank, and a filed certification never reads
as a granted one.

**Settings → Brand** shows the active version — swatches with tokens and roles,
type roles with their PDF and Office fallbacks, the logo previewed on the dark
ground it requires with its 1.2 in size cap, the company block, both legal
footer variants, and the version history with a document count per version.
Only executives may edit it, and a save writes a **new version** rather than
overwriting: documents already issued keep rendering with the version they were
generated under. Integration notes and open items:
[docs/document-system-integration.md](docs/document-system-integration.md).

**Marketing** — the website and Google Ads, a tab each, month by month. *Website
analytics* fills itself in from Google Analytics every morning once connected.
The way in is a **Google script, with no key file** — Google organisations made
since May 2024 block service-account key files by default
(`iam.managed.disableServiceAccountKeyCreation`, "Service account key creation
is disabled"), and turning that off would weaken them. A manager copies the
script from the page (`client/src/analyticsScript.js`, generated with this
system's address and its own key, `ga_script_key`, rotatable, never in a
backup), pastes it into a new project at script.google.com, adds the Google
Analytics Data API under Services and runs `setUp` as the Google account that
can see the property. `setUp` sends the figures once and sets one daily run of
`sync` (6–7am). Each run `GET`s `/api/ga4/push` (header `X-GA-Key`, no session;
exempt from the same-origin check like the Ads script) for the property id and
the four report requests, runs them through Apps Script's `AnalyticsData`
service, and `POST`s Google's answers back — checked (exactly the dimensions
and metrics asked for, each where it belongs, at most 5000 rows a report, each
month, day, source or page once, only the months and days a pull asks for, the body read to 4 MB at most even when
sent in pieces), then stored by the same code as a key-file pull, with the
Google account it read as. A report Google refuses, or figures that could not
be stored, are logged as a problem and the others still land. A manager can
**stop using the script** on the page, which retires its key.
The older way still works: a Google service account key — a manager uploads the
key file on the page, where its four steps in Google are collapsed under the
script (or `GA_SERVICE_ACCOUNT_JSON` / a file path in
`GA_SERVICE_ACCOUNT_FILE` on the server, which wins). With both, the key-file
pull waits while the script is sending (its latest run, in the last 36 hours,
went through; a script that only sends problems does not hold it back). The GA4 property id
(555034543) is preset by migration `worker/migrations/0001_carry_over_live_sql.sql` and editable on the page. Either way: the last 13 months by month —
users, sessions, views, engagement rate, key events and the top traffic
sources — the last 90 days by day, and each month's top pages with the
enquiries they led to (`server/src/ga4.js`, mirrored in the Worker; every run
is logged, a failed pull is a line on the page, not a broken morning, and with
a key file a manager can **Sync now**). Until it is connected the same months are typed in
by hand, with the exported report (PDF, CSV, Excel or an image) filed in the
Documents vault and a link to the live report; a person's notes survive the
pull. The latest month is set against the month before, each change signed
and colored by whether it is better or worse. *Google Ads*: campaigns (planned → active → paused → ended)
with their goal, landing page and monthly budget, and each campaign's monthly
impressions, clicks, cost and conversions, from which CTR, average CPC and cost
per conversion are worked out. Google charges the card by itself, so the page
sets each month's spend against the Marketing expenses approved (or pending)
with Google as the vendor: it warns when spend has run past them, or when
campaigns are running with nothing approved for the month, and its button
opens the expense form already filled in.

*Google Ads, connected* (`server/src/ads.js`, mirrored in the Worker) — without
the Google Ads API's developer token. A manager pastes a script, generated on
the page with this system's address and its own key (`client/src/adsScript.js`),
into the Google Ads account (Tools → Bulk actions → Scripts, daily). Each run
it `GET`s `/api/ads/sync` (header `X-Ads-Key`, no session; exempt from the
same-origin check like the website form) for the conversions to upload and the
lead clicks whose campaign it needs, uploads the conversions as offline
conversions by `gclid` (a bulk upload, with an order id so a second send is not
a second conversion), and `POST`s back each campaign's last 30 days
(`ads_daily`, rolled up month by month into the Ads page's results, keeping
people's notes; unknown campaigns are added), the search terms (replaced each
run) and the campaign / ad group / keyword behind each click (`ads_clicks`).
Business becomes a conversion when a company that came from an ad click
qualifies (a sample requested, or **Mark qualified**), has a sample shipped,
accepts a quote (its amount) or pays an invoice in full (its total) —
`ads_conversions`, once per company and milestone, under conversion-action
names set on the page. A click over 90 days old or an iOS click (`gbraid` /
`wbraid`, which the upload cannot take) is kept as skipped with the reason; a
click under a day old waits for the next run. The page sets cost beside leads,
samples, quotes, customers and revenue per campaign, with plain-word insights,
the search terms wasting money and the ones converting, and everything told to
Google. Until the script runs, the months are typed in by hand as before.
Links refuse `javascript:`/`data:` addresses and
embedded logins, as Domains & links does. Anyone can add and edit; deleting is a
manager's call, and a campaign with results can be ended but not deleted.
**Needs you** reminds whoever keeps each record, from the 3rd of the month.

**Operations** — sites (the transferable site model), production records
(each one adds its output into warehouse stock), shipments (scheduled →
in transit → delivered), equipment registry with maintenance history.

**Expenses & Budgets** — the spend log. Log what was spent, on what, with
the receipt, and it is on the books at once: there is no approval queue, no
tiers and no votes. Spend at or over the review figure on Settings → Notify
emails whoever asked to hear about it — a heads-up, not a gate. Anything can
be edited in place (managers any entry, staff their own); drafts hold a
place for figures still to come and go on the books when logged; late
logging (over 10 business days after the date) is marked for the
bookkeeper. Monthly budgets per category still show live meters, red when
over, blocking nothing. Paid marking and the QuickBooks exports are
unchanged. The old policy machinery (`docs/POLICY-CHANGELOG-v1.1.md`) is
kept in the code but no longer on the path: `expense_approvals` holds the
history of entries decided before the change.

**Plan & payment schedule** — the structured planning tables that used to live
only in the Excel operating model: per-site **site inputs** (run rates,
packaging mix — must total 100% —, per-ton costs), **markets & price points**
(% of tons must total 100%), the **equipment schedule** (each line links to the
expense that pays for it), the **FOB & freight obligation** (two opening
totals; drawdown computed from approved FOB & Freight expenses), and **plan vs
actual** (budget vs approved vs paid, per category per month). Every planning
figure carries Confirmed / Estimate / Needs a number plus a source note.
Scenarios and forecasting stay in Excel; money is approved here; books are in
QuickBooks ([docs/EXPLAINER.md](docs/EXPLAINER.md)).

**Monthly payment schedule** — the "Stockton California Payment Schedule" the
team exchanges is produced by the system (per site, per month, XLSX and CSV;
managers download it from **Plan & payment schedule → Payment schedule**, or
from **Export** on Expenses & Budgets): approved expenses grouped by vendor
with a running committed total, approval references, customer receipts as
negative lines, the month's shortfall/surplus, and a "Held" section for pending
items. First-run reconciliation against the hand-built 7/15/2026 sheet:
[docs/JULY-2026-RECONCILIATION.md](docs/JULY-2026-RECONCILIATION.md).

## Roles

| Capability | staff | manager | admin |
|---|---|---|---|
| View all modules | ✓ | ✓ | ✓ |
| Record movements, production, shipments, maintenance | ✓ | ✓ | ✓ |
| Log spend, edit own entries, keep own drafts | ✓ | ✓ | ✓ |
| Create/edit master data, orders, invoices, payments | | ✓ | ✓ |
| Add & edit files and links (Assets) | ✓ | ✓ | ✓ |
| Remove files and links; add, edit & remove domains (Assets) | | ✓ | ✓ |
| Add & edit website reports, ad campaigns and ad results | ✓ | ✓ | ✓ |
| Edit or remove anyone's spend, mark it paid | | ✓ | ✓ |
| Edit plan tables, budgets & payment-schedule exports | | ✓ | ✓ |
| Draft documents; view the brand | ✓ | ✓ | ✓ |
| Approve & issue documents, void, reissue | | ✓ | ✓ |
| Edit the brand (new version each save) | | | ✓ |
| New site (full setup) | | | ✓ |
| Delete records | | ✓ | ✓ |
| Manage users & reset passwords | | | ✓ |

## Architecture

```
server/            the old Express API — frozen and not deployed; production
                   logic lives in worker/. The Worker build still reads two
                   things here: src/schema.js (the D1 schema source; every
                   deploy applies it) and src/*.json (configs)
  src/schema.js      SQLite schema + in-place migration for pre-Plan-module
                     databases (on D1, changes to existing tables are
                     worker/migrations/ files instead)
  src/services.js    business logic: stock ledger, order lifecycle,
                     invoice/payment status, approval matrix (v1.1), budgets,
                     plan tables, payment schedule, site bootstrap
  src/xlsx.js        dependency-free XLSX writer (STORED zip)
  src/routes/        REST endpoints under /api/*
  src/seed.js        demo + go-live seeds (Stockton operation, plan tables,
                     Phase 2 intake drafts)
  data/              SQLite database + JWT secret (git-ignored)
  src/documents.js   document register: approval, issue, void, reissue
  src/brand.js       brand config loader + versioned saves (never in place)
client/            React SPA (Vite), served by the API server from client/dist
  src/brand/         brand.config.ts — the single source of truth for the brand
  src/documents/     react-pdf primitives and templates — invoice, quotation,
                     technical data sheet (rendered in the browser); tds-format.ts
                     is shared with the website resources library
worker/            Cloudflare Workers + D1 + R2 — production. Deploys run by
                   themselves from main (.github/workflows/deploy-cloudflare.yml):
                   tests, migrations, schema, Worker, live check, rollback
```

- Auth: HTTP-only session cookie (12 h), HS256-signed; passwords hashed with
  PBKDF2-SHA256 (WebCrypto, `pbkdf2:<iterations>:<salt>:<hash>`); sign-in
  backs off after 8 failures per address and username in 15 minutes. A session that ends mid-task sends the person to sign in and back
  to the page they were on.
- Writes are accepted only from the app's own pages, as JSON; responses carry
  `nosniff`, same-origin framing and `no-store`. CSV exports neutralise
  spreadsheet formulas, so a vendor name like `=HYPERLINK(…)` stays text.
- Business dates (today, due dates, overdue and renewal flags, document-number
  years) are California dates, whatever the server's clock says.
- Configuration via environment variables: `PORT` (default 4000), `DB_PATH`,
  `JWT_SECRET` (auto-generated and persisted if unset).
- All writes are validated server-side; role checks are enforced on the API,
  not just hidden in the UI.

## API overview

`POST /api/auth/login|logout` · `GET /api/auth/me` · `POST /api/auth/change-password`
`GET|POST|PUT|DELETE /api/minerals|warehouses|sites|customers|equipment` (+ `POST /api/sites/bootstrap`, admin)
`GET /api/inventory/stock` · `GET|POST /api/inventory/movements` · `POST /api/inventory/transfer`
`GET|POST /api/production` · `GET|POST|PUT /api/orders` (+ `/confirm /revert /fulfill /cancel /invoice`)
`GET|POST /api/invoices` (+ `/payments /void`) · `GET|POST|PUT /api/shipments` (+ `/status`)
`GET|POST|PUT /api/expenses` (+ `/submit /approve /reject /paid`) · `GET|PUT /api/budgets` (`?site=`)
`GET /api/plan/sites` · `GET /api/plan/:site` (+ `PUT /inputs /markets /obligation`, equipment CRUD,
`GET /actual`, `GET /payment-schedule.csv|.xlsx?month=`)
`GET|POST /api/samples` (+ `/approve /reject /pull /ship /close /followups /documents` — ≤ 50 lb standard
grades auto-approve; ship requires a COA + tracking; closing requires an outcome) · `GET /api/samples/metrics`
`GET|POST /api/documents` (+ `/upload`, `/:id/submit /approve /reject /revise /void`, manager-only `/:id/number /issue`,
`/:id/convert`, `GET /:id/file[?version=]`, `GET /:id/files`, `GET /invoice-data/:invoiceId`, `GET /tds-format`; list filters `?type= &status= &customer_id= &from= &to= &q=`) · `GET /api/brand` (+ `POST` admin, `/versions/:v`, `/versions/:v/restore`)
`GET|POST|PUT|DELETE /api/locker/domains|links|files` (domains manager-only, with `renewal` — `expired`, `check`, `due`, `unknown`, `ok` — and `days_left`; links and files staff write, manager delete; a file is posted as `file_base64` + `file_format` and lands in the vault)
`GET|POST|PUT|DELETE /api/marketing/web-reports|campaigns|ad-results` (staff write, manager delete) · `GET /api/marketing/approved-ad-spend`
`GET /api/dashboard` · `GET|POST|PUT /api/users` (admin)

## Follow-ups

- **Move attachments/sample docs to R2 once the vault pattern is proven.**
  Receipt photos, invoice backup and sample COAs are still stored as blobs in
  the database, capped at 800 KB with photos downscaled in the browser before
  upload. Generated documents and vault files already live in object storage
  (R2 on Cloudflare, the data volume on the Express deployment) behind
  `vault-store.js`; these can follow the same pattern once it has some real use
  behind it, which would retire the cap.
- **Capability one-pager** needs a document-number prefix before it can be
  built — it is in the spec's phase 1 list but has no entry in the numbering
  table.
- **Presigned uploads.** Vault files arrive as base64 in a JSON body, which
  caps them at 25 MB. Uploading straight to the bucket would lift that.
- Spec §9 items are unchanged: vector logo files, the deck palette migration,
  approved legal-footer wording, the confirmed company block, and invoice
  payment terms. See
  [docs/document-system-integration.md](docs/document-system-integration.md).

