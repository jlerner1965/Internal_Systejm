# AragoCor internal system — screen captures

107 PNGs of the app running locally on the production stack's own code: the Cloudflare Worker API (`worker/src`, not the Express `server/`) with the demo seed, and the React client built for production. Captured 29 Sep 2026, 15:51–15:57 UTC, with Chromium (Playwright 1.56).

- **Desktop:** 1440×900, full page (86 files, `-desktop`).
- **Phone:** 390×844 at device scale 2, full page (17 files, `-phone`, 780 px wide).
- **Documents:** the three templates at Letter size, 816×1056 px (4 files, `-letter`).
- **Modals** are shot in the normal window, which shows what a user sees. A `-whole` twin (16 files) repeats the shot in a taller window so the whole modal body is visible, since it would otherwise scroll.
- **Who is signed in:** Donald (admin/executive) unless the line says otherwise. Role comparisons use Andrew (staff, marketing) and Nick (manager, finance).
- **Data:** files numbered below 50 show the demo data exactly as seeded, except `05-tasks-new-task-filled`, `16-quotes-saved-draft`, `16-quotes-issued` and `20-invoices-generate-issued`. Those, and everything from 50 to 59, show records the harness created through the app (see Harness notes).
- **Machine-readable data:** `capture-log.json` has, per capture, the URL, the user, console errors and warnings, API responses ≥ 400, and layout checks. `dev-build-console-log.json` is the same run against a development build.

## Captures

| File | What it shows | Odd |
|---|---|---|
| `01-login-bad-password-desktop.png` | Sign-in with a wrong password — the error message | 401 from /api/auth/login — expected for a wrong password |
| `01-login-signin-desktop.png` | Sign-in page, signed out | the 401 on /api/auth/me is the app checking for a session — expected |
| `01-login-signin-phone.png` | Sign-in page, signed out | as above |
| `02-dashboard-admin-desktop.png` | Dashboard as Donald (admin/executive), demo data as seeded | — |
| `02-dashboard-admin-phone.png` | Dashboard as Donald — phone | Needs-you sub-lines are cut with an ellipsis (by design) |
| `03-menu-drawer-phone.png` | Phone menu drawer open (Donald) | — |
| `03-menu-drawer-settings-open-phone.png` | Phone menu drawer with Settings expanded, scrolled to its foot | — |
| `04-inbox-as-seeded-desktop.png` | Inbox — empty in the seed (nothing addressed to Donald yet) | — |
| `05-tasks-as-seeded-desktop.png` | Tasks → Mine — empty in the seed | — |
| `05-tasks-new-task-filled-desktop.png` | New task modal, filled in (Andrew → Donald) — signed in as andrew | — |
| `05-tasks-new-task-modal-desktop.png` | New task modal (Tasks → New task) | — |
| `06-team-as-seeded-desktop.png` | Team board — empty in the seed | — |
| `07-customers-list-desktop.png` | Leads & customers — List view, All tab | — |
| `07-customers-list-phone.png` | Leads & customers — phone | table scrolls sideways in its card (878 px in 360 px): only Company/Stage/From/Owner show; company cells wrap to 5–8 lines |
| `08-customers-board-desktop.png` | Leads & customers — Board view (pipeline columns) | — |
| `09-customers-insights-desktop.png` | Leads & customers — Insights view (what converts) | — |
| `10-customers-company-geo-desktop.png` | One company opened — GEO (modal: stage, score, contact, samples/quotes/invoices, timeline) | — |
| `10-customers-company-geo-phone.png` | One company opened (GEO) — phone bottom sheet | — |
| `10-customers-company-geo-whole-phone.png` | One company opened (GEO) — phone bottom sheet — the whole modal (taller window) | — |
| `11-customers-empty-search-desktop.png` | Empty state — a search that matches nothing ("zzzz") | — |
| `12-samples-list-desktop.png` | Samples — list with filters (overdue rows tinted) | — |
| `12-samples-list-phone.png` | Samples — phone | table scrolls sideways (1080 px in 360 px): only Sample #/Requested/Account show; every filter takes its own row |
| `13-samples-detail-desktop.png` | One sample opened — SMP-CA-STK-01-0005 (GEO, pulled) | — |
| `13-samples-detail-shipped-desktop.png` | One sample opened — SMP-CA-STK-01-0002 (ClearFlow, shipped, with its COA and follow-ups) | — |
| `13-samples-detail-shipped-whole-desktop.png` | One sample opened — SMP-CA-STK-01-0002 (ClearFlow, shipped, with its COA and follow-ups) — the whole modal (taller window) | — |
| `13-samples-detail-whole-desktop.png` | One sample opened — SMP-CA-STK-01-0005 (GEO, pulled) — the whole modal (taller window) | — |
| `14-samples-new-request-desktop.png` | New sample request form | the “What will they evaluate?” box is shorter than its own placeholder (third line clipped) |
| `15-quotes-list-as-seeded-desktop.png` | Quotes — as seeded there are none: tabs and an empty table (the win/loss panel only appears once quotes exist) | — |
| `15-quotes-list-as-seeded-phone.png` | Quotes (none in the seed) — phone | table scrolls sideways (518 px in 360 px) |
| `16-quotes-issued-desktop.png` | The quote after Issue quotation — numbered and stored | — |
| `16-quotes-issued-whole-desktop.png` | The quote after Issue quotation — numbered and stored — the whole modal (taller window) | — |
| `16-quotes-new-empty-desktop.png` | New quote — the builder before anything is picked | — |
| `16-quotes-new-with-preview-desktop.png` | New quote — GEO, 100 t ARG-B: the builder with its live preview (preview = harness HTML approximation of the PDF) | Grade select too narrow — shows “ARG-” for ARG-B; the “Notes” label sits against the “Add line” button |
| `16-quotes-new-with-preview-phone.png` | New quote with live preview — phone (the line-items row, then the preview) | line-item inputs too narrow at 390 px: description shows “Aragonite -”, Grade shows only its arrow, unit price “26” for 260 |
| `16-quotes-new-with-preview-whole-desktop.png` | New quote — GEO, 100 t ARG-B: the builder with its live preview (preview = harness HTML approximation of the PDF) — the whole modal (taller window) | Grade select too narrow (“ARG-”); “Notes” label against “Add line”; preview line “100tons” — QTY and UNIT touch |
| `16-quotes-new-with-preview-whole-phone.png` | New quote with live preview — phone (the line-items row, then the preview) — the whole modal (taller window) | line-item inputs too narrow at 390 px (“Aragonite -”, Grade value hidden, unit price “26”) |
| `16-quotes-saved-draft-desktop.png` | The quote after Save quotation — registered as a draft, ready to issue | — |
| `17-documents-add-file-modal-desktop.png` | Documents → Add a file (the vault upload modal) | — |
| `17-documents-register-as-seeded-desktop.png` | Documents register — as seeded it is empty | — |
| `18-invoices-list-desktop.png` | Invoices — list (one overdue) | — |
| `19-invoices-detail-desktop.png` | One invoice opened — INV-2026-0004 (GEO, part paid, overdue) | “OVERDUE” upper-case here, “overdue” in the list |
| `19-invoices-detail-whole-desktop.png` | One invoice opened — INV-2026-0004 (GEO, part paid, overdue) — the whole modal (taller window) | — |
| `20-invoices-generate-issued-desktop.png` | Invoice document after Generate document → Issue invoice (status issued) | the note “— the invoice’s own number, not a second one” is styled as an upper-case label |
| `20-invoices-generate-issued-whole-desktop.png` | Invoice document after Generate document → Issue invoice (status issued) — the whole modal (taller window) | — |
| `20-invoices-generate-preview-desktop.png` | Invoices → Generate on INV-2026-0005: document modal with preview (preview = harness HTML approximation of the PDF) | the note “— the invoice’s own number, not a second one” is styled as an upper-case label (inherits .doc-meta .muted) |
| `20-invoices-generate-preview-whole-desktop.png` | Invoices → Generate on INV-2026-0005: document modal with preview (preview = harness HTML approximation of the PDF) — the whole modal (taller window) | as above; line “300bag” — QTY and UNIT columns touch |
| `21-marketing-website-desktop.png` | Marketing → Website analytics (no reports in the seed; Google Analytics not connected) | — |
| `22-marketing-google-ads-desktop.png` | Marketing → Google Ads (no campaigns in the seed; not connected) | card title says “Google Ads, connected” while its status says “not connected” (hard-coded title) |
| `22-marketing-google-ads-phone.png` | Marketing → Google Ads — phone | same title bug; both tables scroll sideways (487 px and 640 px in 360 px); “Add a month’s results” disabled with no visible reason on a phone |
| `23-marketing-connect-google-ads-desktop.png` | Marketing → Google Ads → Connect Google Ads modal | the page behind still shows the “Google Ads, connected” title |
| `23-marketing-connect-google-ads-whole-desktop.png` | Marketing → Google Ads → Connect Google Ads modal — the whole modal (taller window) | — |
| `24-expenses-drafts-desktop.png` | Expenses → Your drafts (?view=drafts) — empty for Donald; the month’s six drafts are Shane’s | — |
| `24-expenses-log-desktop.png` | Expenses & Budgets — September 2026: budget meters and the spend log | — |
| `24-expenses-log-phone.png` | Expenses & Budgets — phone | table scrolls sideways (847 px in 360 px); page is ~4,400 px tall on a phone |
| `25-expenses-budgets-modal-desktop.png` | Expenses → Set budgets (per-category budgets for the month) | — |
| `25-expenses-budgets-modal-whole-desktop.png` | Expenses → Set budgets (per-category budgets for the month) — the whole modal (taller window) | — |
| `26-expenses-new-expense-desktop.png` | Expenses → Log spend (new expense form) | — |
| `27-assets-as-seeded-desktop.png` | Assets — files, links and domains sections (all empty in the seed) | search placeholder clipped (“…links and domain”) |
| `28-help-index-desktop.png` | Help & guides — the whole guide (role starts, every page, fixes, glossary) | glossary is not alphabetical (… OMRI listing, Stage, Lead, Search term …) |
| `29-help-entry-samples-desktop.png` | Help & guides — one entry (/help#samples, scrolled to it; viewport) | — |
| `29-help-page-guide-quotes-desktop.png` | A page’s own guide — “How this page works” on Quotes | — |
| `30-settings-setup-desktop.png` | Settings → Setup (the checklist) | footer tells users to read “docs/OPERATIONS.md in the system’s code” |
| `30-settings-setup-phone.png` | Settings → Setup — phone | — |
| `31-settings-products-prices-desktop.png` | Settings → Products & prices | — |
| `32-settings-notify-desktop.png` | Settings → Notify (who hears about what; mail sender) | “A domain is about to lapse, or has” is the label as written (worker/src/notify.js:22), not clipping |
| `33-settings-brand-desktop.png` | Settings → Brand (active brand version, swatches, history) | — |
| `33-settings-brand-edit-modal-desktop.png` | Settings → Brand → Edit brand (executives only) | — |
| `33-settings-brand-edit-modal-whole-desktop.png` | Settings → Brand → Edit brand (executives only) — the whole modal (taller window) | — |
| `34-settings-users-access-desktop.png` | Settings → Users & Access (admin only) | — |
| `35-profile-donald-desktop.png` | Profile — Donald | — |
| `36-search-geo-desktop.png` | Search everything, open with “geo” (results grouped by kind) | — |
| `37-dashboard-staff-andrew-desktop.png` | Dashboard as Andrew (staff, marketing) — signed in as andrew | — |
| `38-menu-staff-andrew-drawer-phone.png` | Phone menu drawer as Andrew (staff), Settings expanded — signed in as andrew | — |
| `38-menu-staff-andrew-settings-open-desktop.png` | Menu as Andrew (staff) with Settings expanded — no Users & Access — signed in as andrew | — |
| `39-dashboard-manager-nick-desktop.png` | Dashboard as Nick (manager, finance) — signed in as nick | — |
| `41-off-stock-desktop.png` | Switched-off page /stock — off the menu, still reachable by URL | — |
| `42-off-production-desktop.png` | Switched-off page /production — off the menu, still reachable by URL | — |
| `43-off-shipments-desktop.png` | Switched-off page /shipments — off the menu, still reachable by URL | — |
| `44-off-equipment-desktop.png` | Switched-off page /equipment — off the menu, still reachable by URL | planned purchases carry a red “out of service” badge |
| `45-off-sites-desktop.png` | Switched-off page /sites — off the menu, still reachable by URL | — |
| `46-off-warehouses-desktop.png` | Switched-off page /warehouses — off the menu, still reachable by URL | — |
| `47-off-plan-desktop.png` | Switched-off page /plan — off the menu, still reachable by URL | — |
| `48-off-orders-desktop.png` | Switched-off page /orders — off the menu, still reachable by URL | — |
| `50-quotes-list-populated-desktop.png` | Quotes — populated through the UI (one issued/waiting, one draft) | — |
| `50-quotes-list-populated-phone.png` | Quotes — populated — phone | the Win/loss panel stacks into four full-width cards, pushing the list a screen down; table scrolls sideways (993 px in 360 px) |
| `51-documents-register-populated-desktop.png` | Documents register — populated through the UI (quote + invoice documents) | — |
| `52-documents-opened-invoice-desktop.png` | One document opened — the issued invoice document with its stored file shown (stored file = shim HTML, served as HTML by the harness) | Versions table names the file “3-v1.pdf” (internal name); downloads and emails use the document number |
| `52-documents-opened-invoice-whole-desktop.png` | One document opened — the issued invoice document with its stored file shown (stored file = shim HTML, served as HTML by the harness) — the whole modal (taller window) | as above |
| `52-documents-opened-quote-desktop.png` | The issued quote opened from Quotes → Open (document, conversation and tasks) | Versions table names the file “1-v1.pdf” (internal name) |
| `52-documents-opened-quote-whole-desktop.png` | The issued quote opened from Quotes → Open (document, conversation and tasks) — the whole modal (taller window) | as above; “100tons” — QTY and UNIT columns touch |
| `53-documents-new-data-sheet-desktop.png` | Documents → New data sheet, as it opens (TDS builder) | — |
| `53-documents-new-data-sheet-preview-desktop.png` | Documents → New data sheet with the first grade picked — its live preview (preview = harness HTML approximation of the PDF) | preview table header reads “TYPICALUNIT” — the two columns touch |
| `53-documents-new-data-sheet-preview-whole-desktop.png` | Documents → New data sheet with the first grade picked — its live preview (preview = harness HTML approximation of the PDF) — the whole modal (taller window) | — |
| `53-documents-new-data-sheet-whole-desktop.png` | Documents → New data sheet, as it opens (TDS builder) — the whole modal (taller window) | — |
| `54-inbox-populated-desktop.png` | Inbox — populated (Andrew’s mention and task for Donald) | task due date shown as ISO “Due 2026-09-29”; the rest of the app says “29 Sep 2026” |
| `54-inbox-populated-phone.png` | Inbox — populated — phone | same ISO date |
| `55-tasks-populated-asked-desktop.png` | Tasks → Asked of others — populated | — |
| `55-tasks-populated-mine-desktop.png` | Tasks → Mine — populated | — |
| `56-team-populated-desktop.png` | Team board — populated (Andrew’s post) | — |
| `57-dashboard-admin-populated-desktop.png` | Dashboard as Donald after all the harness-created records | What’s happening: “Quote QTE-2026-0001 sent ($26000.00)” — no thousands separator |
| `58-marketing-google-ads-populated-desktop.png` | Marketing → Google Ads with two campaigns and three months of results (entered by the harness) | still “Google Ads, connected” over a not-connected card; the two warnings are correct for harness data (no ad spend logged in Expenses) |
| `58-marketing-website-populated-desktop.png` | Marketing → Website analytics with three months of reports (2026-06…2026-08, figures entered by the harness) | — |
| `59-assets-populated-desktop.png` | Assets with a file, two domains (one due for renewal) and three links (entered by the harness) | “Shared drive — sales material” cut to “Shared drive — s…” in a narrow card |
| `60-doc-invoice-letter.png` | Invoice template on its own (fixture from client/test/templates.test.jsx), react-pdf HTML shim, Letter size — an approximation of the PDF | QTY/UNIT touch (“12tons”, “40bag”); UNIT PRICE and AMOUNT nearly touch |
| `61-doc-quote-letter.png` | Quotation template on its own (fixture from client/test/templates.test.jsx), react-pdf HTML shim, Letter size — an approximation of the PDF | “500tons”; “USD 232.00 USD 116,000.00” nearly touch |
| `62-doc-tds-letter.png` | Technical data sheet template on its own (fixture from client/test/templates.test.jsx), react-pdf HTML shim, Letter size — an approximation of the PDF | header “TYPICALUNIT”, values “3.5–4Mohs”; runs past one Letter page (dashed guide) |
| `63-doc-tds-full-letter.png` | Technical data sheet (full fixture: every analyte, gradation and packaging filled) template on its own (fixture from client/test/templates.test.jsx), react-pdf HTML shim, Letter size — an approximation of the PDF | as 62; two pages in the PDF — shown as one tall page with a break guide |

## Broken or suspicious

### Console and network

- **Production build:** no console errors or warnings, no page errors, and no API response ≥ 400 on any signed-in page. The only errors are the two expected ones at sign-in:
  - `GET /api/auth/me → 401`: the session check on the sign-in page.
  - `POST /api/auth/login → 401`: the deliberate wrong-password capture.
- **Development build** (a second pass over the same plan): React 19's development build logged no React warnings (keys, DOM nesting, and so on). React Router logs two v7 future-flag notices on every page load, `v7_startTransition` and `v7_relativeSplatPath`. They are harmless; opting into the flags on `<BrowserRouter future={…}>` removes them.
- **Worker side:** no exceptions and no 5xx. The heaviest request was `GET /api/setup` with 20 D1 queries, well under the Free plan's 50 per invocation. The cron handler's backup part used 30.

### Bugs visible in the captures (confirmed in code)

1. **The Google Ads card claims it is connected when it is not.** The heading is hard-coded as "Google Ads, connected" (`client/src/components/AdsLoop.jsx:176`), while its own status line says "not connected".
   - Seen in: 22 (desktop and phone), 23, 58.
2. **Document tables run columns together.** This affects the invoice, quote and data-sheet templates:
   - **Symptoms:** quantity and unit touch ("12tons", "300bag", "500tons"); the data-sheet header reads "TYPICALUNIT" and values read "3.5–4Mohs" and "1.0%"; on six-figure lines, UNIT PRICE and AMOUNT nearly touch ("USD 232.00 USD 116,000.00").
   - **Cause:** in `SpecTable` (`client/src/documents/primitives.tsx`), header cells align `c.align ?? 'left'` while numeric data cells align right, and no cell has side padding. `PropertyTable` in `TDS.tsx` does the same with value and unit.
   - **How sure:** these are shim renders, but the shim draws Helvetica with TeX Gyre Heros, which has the same character widths, and uses the same flex column weights. The real PDFs very likely show the same collisions. One real react-pdf render would settle it.
   - Seen in: 20, 52, 53, 60–63.
3. **Money in the activity feed has no thousands separator.** Example: "Quote QTE-2026-0001 sent ($26000.00)". The cause is `fmtMoney` at `worker/src/routes/documents.js:268`, which is just `toFixed(2)`; the "accepted" line uses it too.
   - Seen in: 57.
4. **The Inbox shows a task's due date in ISO format.** It reads "Due 2026-09-29"; everywhere else the app writes dates as "29 Sep 2026".
   - Seen in: 54 (desktop and phone).
5. **The Versions table shows internal file names** ("1-v1.pdf", "3-v1.pdf"). Generated files are stored as `${documentId}-v${v}.pdf` (`worker/src/documents.js:290`), but downloads and email attachments are named after the document number, so the table names a file nobody receives.
   - Seen in: 52.
6. **A sentence on the invoice-document modal is styled as a label.** "— the invoice's own number, not a second one" renders as a small uppercase label because the span has class `muted` inside `.doc-meta`, and `.doc-meta .muted` is the uppercase label style.
   - Seen in: 20.

### Layout problems

- **Quote builder line items are too narrow.**
  - On desktop, the Grade select shows "ARG-" for ARG-B, and the "Notes" label sits directly against the "Add line" button (16).
  - At 390 px, the description reads "Aragonite -", Grade shows only its arrow, and unit price shows "26" for 260 (16-phone).
- **Phone tables scroll sideways.** No page scrolls sideways at 390 px, but every list table scrolls sideways inside its card, so the captures show only the first two or three columns; status and amount are off-screen.
  - Table width at 360 px of card: Customers 878 px, Samples 1080, Expenses 847, Quotes 518 (993 once populated), Ads 487 and 640.
  - The Samples filters take one row each.
  - On Quotes, the Win/loss panel stacks into four full-width cards before the list.
- **Text is clipped in a few places.**
  - The Assets search placeholder is cut ("…links and domain") (27, 59).
  - The new-sample "What will they evaluate?" box is shorter than its own placeholder (14).
  - A long link title is cut to "Shared drive — s…" (59).
- **Minor copy and consistency issues.**
  - The invoice status badge reads "OVERDUE" in the detail view and "overdue" in the list (18/19).
  - The Help glossary is out of alphabetical order (28).
  - Setup's footer sends users to "docs/OPERATIONS.md in the system's code" (30).
  - On the switched-off Equipment page, planned purchases carry a red "out of service" badge (44).

## Harness notes

Start command, port and options are in `app/RUN.md`. All harness code is under `app/harness/`.

### Backend: the real Worker, run in Node

- **Code:** `worker/src/index.js` is bundled with esbuild. `hono` is aliased to its TypeScript source at v4.13.4, the exact version `worker/package-lock.json` pins, shallow-cloned from honojs/hono.
- **How it runs:** `harness/server.mjs` sends `/api/*` to `worker.fetch()` with these bindings:
  - `DB`: the D1 stand-in from `worker/test/smoke.mjs`, backed by `node:sqlite`. It returns BLOBs as byte arrays like real D1, runs `batch()` in a transaction, and counts queries per request.
  - `VAULT`: an in-memory stand-in for R2 storage. Stored files are lost on restart.
  - `JWT_SECRET`: a local value.
  - `APP_URL`: the value from `wrangler.toml`.
- **Services not connected:** no Resend, Google Analytics or Google Ads keys are set. Notifications are only logged, which is also what the app shows. The Worker makes no outbound calls.
- **Cron:** the scheduled handler is exposed at `POST /__harness/cron?hour=N`. It works, but no capture depends on it.
- **Static files:** everything outside `/api` is served from `client/dist` the way Workers Assets would. Unknown paths get `index.html` with status 200, and the `_headers` headers are applied.
- **Session cookie:** it is sent as-is, with `Secure`. Chromium accepts it on http://localhost, so the harness did not need to strip it; `STRIP_SECURE=1` is there if another browser refuses it.
- **Database:**
  - It is rebuilt at every start from `worker/scripts/make-seed-sql.js` output (`schema.sql` + `seed-demo.sql`). Roles match the brief: admin, donald, amit are admin; shane, nick are manager; andrew is staff. Password is `<name>123`.
  - Seed timestamps are relative to the day the harness starts ("yesterday 15:40" and so on). Anything with a clock rule can therefore change during a run. SMP-CA-STK-01-0007 crosses its 24-hour approval limit at 15:40 UTC. An earlier run that straddled 15:40 showed "Overdue (4)" on Samples but "5 overdue" on a later dashboard. The final set was taken after 15:40 and agrees (5).

### Client: built with esbuild instead of Vite

- **Build:** automatic JSX, code splitting (the lazily loaded builders stay separate chunks), minified. `NODE_ENV=production`, `import.meta.env.PROD=true`. `public/` is copied and `index.html` points at the bundle.
- **React 19 instead of 18.3:** React and react-dom are 19.2.6 because the pinned 18.3.1 isn't available here. No React warning appeared in either build. React 19's development build no longer emits a few React-18-only warnings, so this is not proof those would be absent under 18.
- **React Router:** built from source at 6.30.6 (react-router-dom and react-router) and 1.23.4 (@remix-run/router), the exact lockfile versions.
- **Service worker:** registration is blocked in the capture browser. The worker only serves an offline page, so rendering is unaffected.
- **Fonts:** the Google Fonts `<link>` in the copy's `client/index.html` is replaced by local `@font-face` rules with the same family names and weights. Files are in `client/public/webfonts/`.

  | Family | Upstream source | Weights |
  |---|---|---|
  | Source Serif 4 | Variable roman from adobe-fonts/source-serif (release branch) | 400 and 600, with the same weight and optical-size axes Google serves |
  | Geist | `Geist[wght].woff2` from vercel/geist-font | 400–700 |
  | JetBrains Mono | Regular and Medium from JetBrains/JetBrainsMono | 400, 500 |

  No fallback font was needed. Google may serve slightly different builds or subsets of these faces; the difference is negligible for review.
- **Text rendering:** Chromium runs with `--font-render-hinting=none`, which positions glyphs the way Chrome does on macOS, Windows and Android. Linux's default hinting opened false gaps in the serif headings ("Mar keting").

### Documents: an HTML stand-in for @react-pdf/renderer (approximations of the PDF)

- **What the stand-in does:** `@react-pdf/renderer` can't be installed here, so it is aliased to `harness/shims/react-pdf.jsx`.
  - Each primitive becomes an HTML element carrying the same style object: View is a flex column, Text a block (or inline when nested), Image an `img`, Page a 612×792 pt box.
  - react-pdf's point units become CSS `pt` (96/72 px). Paddings and margins keep react-pdf's shorthands; borders default to solid as in react-pdf.
- **Faces:** the templates use the PDF base-14 faces, because `registerBrandFonts()` is never called. Those are drawn with TeX Gyre Termes, Heros and Cursor, clones with the same character widths as Times, Helvetica and Courier. Inter and IBM Plex Mono, which the unused font registration names, have no local copy.
- **Previews:** in the app, `pdf().toBlob()` returns an HTML document, so the quote, invoice and data-sheet previews show it in the same iframe. The page is scaled to the frame's width on a grey backdrop, with a small label at the top right: "harness: HTML approximation of the PDF". The real app shows Chrome's PDF viewer there, with its toolbar.
- **Not reproduced:**
  - react-pdf's own line breaking.
  - Pagination. Overflow grows one tall page with a dashed red "Letter page ends here" guide, and the repeated header and footer appear once.
  - Page numbers: "Page N of M" shows the computed page count as N of N.
- **Issued documents:**
  - The stored "PDF" is the shim's HTML. The harness server relabels it `text/html` when `/api/documents/:id/file` serves it, so the Documents page iframe can show it.
  - The sizes in the register (19 KB, 21 KB) are HTML sizes, and a download would be HTML named `.pdf`.
- **Standalone renders (60–63):** served at `/__harness/standalone/?doc=invoice|quote|tds|tds-full`. They use the fixtures from `client/test/templates.test.jsx` and the static brand, which matches seeded brand v1.

### Records the harness created

Phase 2 of `capture.py` adds these through the app's UI:

- Andrew posts on the team board, @-mentioning Donald.
- Andrew gives Donald a task; Donald gives Andrew a task.
- Donald saves quotation QTE-2026-0001 (GEO, 100 t ARG-B at $260) and issues it.
- Donald saves a second quote as a draft (Pacific Aquascape, 40 t ARG-F).
- Donald generates and issues the document for invoice INV-2026-0005.

It adds these through the same API endpoints the forms post to, using made-up figures:

- Website reports for Jun–Aug 2026.
- Two Google Ads campaigns with three months of results.
- Two domains (aragocorminerals.com, expiring in 10 days, and aragocor-shop.example).
- Three links.
- One Assets file (the logo PNG).

The seed has no documents, tasks, posts, marketing figures or asset entries, so without these those pages could only be shown empty. The empty versions are captured too (04–06, 15, 17, 21, 22, 27).

### Not captured

- The real PDF viewer.
- Sending email.
- Connected Google Analytics and Google Ads states: they need real accounts.
- The offline page.
- Drag-and-drop on the board.
