# Inside the Towns HQ

**Purpose:** improve the public site and help win, retain and manage sponsors. This is not a content library, CMS, duplicate town registry, invoice engine, or publishing workflow.

## Launch scope
- **Site improvement worklist:** record an actionable gap or issue, town, severity, evidence URL, next step and status; dashboard surfaces open high-priority work.
- **Sponsor CRM:** prospect → contacted → discussion → proposal → active; track town, contact, agreed/proposed monthly value, next follow-up, renewal and agreement/proposal links. One active sponsor per normalized town. Closed and archived records remain accessible.
- **Needs attention:** today's overdue/due follow-ups and renewals, high-priority site work. Monthly value is agreed active sponsorship value, not verified revenue or cash collected.
- **Public-page checks:** manual read-only HEAD checks of the homepage, advertise page and sitemap. A failed check is an investigation prompt, not proof the site is down. No scheduled crawlers, model calls, or content edits.
- Recent activity, optimistic edit conflict handling, portable JSON export, and quick links to analytics/GitHub. No research vault or duplicate public data.

## Local preview (Node 22.13+)
Run `node hq/server.mjs` from the repo root; browse http://127.0.0.1:4179. The local preview uses the same Worker handlers with isolated SQLite in `~/.inside-the-towns-hq/hq-v2.sqlite`. It is loopback only; never expose this local adapter publicly. It does not import old Aragocor or previous HQ prototype records.

`node --test hq/server.test.mjs` validates auth boundary, data operations, sponsor exclusivity, concurrency, updates, export, bad inputs and client syntax. Optional `node hq/browser-check.mjs` requires an installed Playwright and compatible Chromium; set CHROMIUM_PATH if needed.

## Host on Cloudflare, isolated from legacy deployment
The production Worker serves its own HTML, scripts and styles directly (not Workers Static Assets) so platform-authenticated Access identity is available. The Worker returns 403 unless the request comes through Cloudflare Access with the configured audience, allowed identity and exact HTTPS origin. There is no production password, demo login or fallback. All API writes also check request origin and JSON content type; private responses are no-store and noindex.

**Launch gates (manual configuration, not performed by this branch):**
1. Keep the old deployment/secret rotation workflows retired. Never reuse Aragocor Cloudflare bindings, tokens, database, customer records, or domain. Do not merge to main while the old deployment workflow is active.
2. In Cloudflare, create a new HQ-only D1 database named `inside-the-towns-hq-data` and a separate Worker identity named `inside-the-towns-hq`. Create Access for the distinct HQ hostname, restrict the allow policy to approved emails, and copy its application audience. Confirm the new hostname is intended (use a separate subdomain, not the public site's current routes).
3. Copy `wrangler.toml.example` to ignored `wrangler.toml`; set the freshly created database ID, Access audience, approved email(s), and exact HQ origin. Keep workers.dev/previews off. Ensure the Access policy covers the entire new hostname before routing traffic. No static-assets binding.
4. Run tests and a Wrangler dry run from hq with the new configuration. An authorized operator then applies only `hq/migrations` to the new D1 database and deploys only the HQ Worker. Do not use the retired repository deploy workflows. No migration should target the former database.
5. Verify the live address redirects unauthenticated requests to Access; unauthenticated direct API/script requests fail closed; the approved user can add and edit a test improvement and sponsor; disallowed identities fail; export works; the active sponsor conflict is enforced. Remove test records by archiving them. Verify D1 recovery/backup retention with Cloudflare, take a protected database export, and test restoration to a separate empty database before relying on production records.
6. Validate the mobile UI and confirm any public-page checker result against the real page. The existing public site remains independently deployed.

## Operating rules
Sponsor records are internal, not a public sponsorship placement switch. A signed deal still needs the existing website publishing process for actual placement. Agreements stay in existing private storage and may be referenced by URL; no credentials or payment card data are stored here. Archive records; do not delete live data. No permissions to update the public site, analytics accounts or other repositories. No new feature without a demonstrated need.

## Deferred intentionally
Automated incoming lead ingestion, sponsor reporting from analytics, billing/collections and reminders can be added when actual sponsor activity warrants them. Do not invent traffic, spend or revenue figures.
