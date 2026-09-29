# Design direction v2 applied to the running app: implementation notes

This is a visual restyle of `app/client/src` to `design/SPEC.md`: its **Tokens**, its **Components**, and the copy rules that are one-line text fixes. No page was restructured. Records still open in modals and the builders are unchanged; the record-page mocks are a separate piece of work.

## Outputs

| Output | Contents |
|---|---|
| `screens-v2/` | A full capture run on a freshly restarted (reseeded) server: 108 PNGs under the same names as `screens/`, plus `capture-log.json`. The populate groups ran before the populated captures, as in the original run. |
| `design/compare/` | Each of the 15 requested screens as `<name>-now.png` and `<name>-v2.png`, cropped to the top-of-page viewport (1440×900 desktop, 780×1688 phone). The 3 phone screens also have `<name>-pair.png` (Now \| Proposed). Built with `work/compare.py` using PIL and Geist. |
| `design/app-v2.patch` | Output of `diff -ruN design/client-src-before app/client/src` (absolute paths): 30 files. Checked: `cd client/src && patch -p9 < app-v2.patch` reproduces `app/client/src` exactly. |
| `design/client-src-before/` | The snapshot taken before any edit. |

**Harness change (not in the patch).** `app/harness/capture.py` now picks people in the task form by name. The new `pick_person` helper matches both `"Donald"` and the older `"Donald (Executive)"`, because the people picker no longer shows roles. The previous file is at `design/capture.py.before`.

## Tokens as implemented (`styles.css`, `:root`)

All colour values are the SPEC's. I recomputed the contrast ratios and they match the SPEC.

### Colour

| Token | Value | Used for | Contrast |
|---|---|---|---|
| `--ink` | #0E3540 | Text, primary buttons, sidebar | 13.11 on white |
| `--ink-2` | #4A5F65 | Secondary text, table headers, labels, `.kv dt` | 6.74 on white; 6.35 on `--surface-2` |
| `--ink-3` | #5A6970 | Muted text, hints, placeholders, `.dim`, `.cell-sub` | 5.18 on bone; 5.00 on `--hover` |
| `--bg` | #F7F4ED | Page ground | |
| `--surface` | #FFFFFF | Cards, inputs, modals | |
| `--surface-2` | #FAF8F3 | Table header row, tfoot, `.doc-meta`, board columns | |
| `--hover` | #F3F0E7 | Row hover, button and menu hover | |
| `--border` | #DDDFD9 | Card, table and list rules | |
| `--border-strong` | #8A948F | Input, select, button and segmented outlines | 3.13 on white |
| `--link` | #0B6A85 | Links, selected tab, focus ring, ghost buttons, chart primary | 6.15 on white; 5.60 on bone |
| `--sand` | #D7C59C | Active-nav bar and icon, login card top edge | 7.71 on ink |
| `--sidebar` | #0E3540 | Sidebar, phone top bar | |
| `--sidebar-ink` | #C9D6D9 | Nav text | 8.80 |
| `--sidebar-muted` | #8FA9B0 | Nav section labels, nav icons, "Internal system", role line | 5.29 |
| `--muted-ink` / `--muted-bg` | #5D6B70 / #EFF1EE | Neutral tone: draft, closed, logged, requested | 4.86 |
| `--info-ink` / `--info-bg` | #23606E / #E5EFF1 | Sampling, issued, shipped, active, pulled, unpaid | 6.04 |
| `--ok-ink` / `--ok-bg` | #3F5A33 / #E8F0E1 | Paid, customer, accepted, done | 6.61 |
| `--warn-ink` / `--warn-bg` | #7C5C13 / #F6EEDA | Partial, due soon, needs a number, paused | 5.35 |
| `--danger-ink` / `--danger-bg` | #B42318 / #FBEBE8 | Overdue, rejected, late & yours, errors, destructive | 5.68 |
| `--chart-1`, `--chart-2`, `--chart-3` | #0E3540, #0B6A85, #4F8EA0 | Converted, shipped, requested; `--chart` = `--chart-2` | #4F8EA0: 3.68 on white |

- **Aliases.** The old names still resolve, because rules and JSX inline styles use them: `--accent` (= ink), `--accent-hover` #17454F, `--accent-soft` #E9EFF0, `--chart-hover` (= chart-3), `--sidebar-hover` rgba(255,255,255,.06), `--sidebar-active` rgba(255,255,255,.08), `--sidebar-ink-strong` #FFF.
- **Status tones not in the SPEC.** The "hot" lead-score chip keeps its own burnt orange, #9A3412 on #FBE3D6 (5.94). The accent badge ("Lead", "you") is ink on #E9EFF0.

### Type

| Token | Size / line height | Face | Used for |
|---|---|---|---|
| `--text-xs` | 12/16 | Geist | Badges, captions, meta lines |
| `--text-sm` | 13/18 | Geist | Secondary lines, table headers, hints, labels |
| `--text-md` | 14/20 | Geist | Body, cells, inputs, buttons |
| `--text-lg` | 16/22 | Geist | Key facts (Needs-you counts, totals) |
| `--text-title` | 15/20 | Geist 600 | Card and section titles (Components rule) |
| `--text-xl` | 20/26 | Source Serif 4 600 | Modal titles; page-section headings (`.locker-head h2`, `.help-head h2`) |
| `--text-2xl` | 26/32 | Source Serif 4 600 | Page titles (22/28 at ≤920px) |
| `--text-kpi` | 26/30 | Geist 600, tabular | KPI tiles and stat figures |

- **Font stacks** are the SPEC's: `--font-sans` Geist, `--font-serif` Source Serif 4, `--font-mono` JetBrains Mono.
- **Mono** is used only by `.id` (13px, 500) for record numbers.
- **Weights** are 400, 500 and 600 only. Every 550, 650 and 700 in the stylesheet was mapped to one of these.
- **Tabular numerals** are on every `table.table`, KPI and stat figure, `.kv`, budget figures, feed dates, counts and money.
- **Uppercase** remains only on the sidebar section labels (Geist 11/600, .08em, `--sidebar-muted`).

### Space and shape

- **Spacing:** `--space-1…12` = 4, 8, 12, 16, 20, 24, 32, 40, 48. Paddings and gaps were moved onto this scale.
- **Radii:** `--radius-sm` 6, `--radius-md` 10 (cards; also `--radius`), `--radius-lg` 14 (modals, login card), `--radius-pill` 999.
- **Shadows:** `--shadow` is none, so cards, tiles, board cards and assets sit flat. `--shadow-lg` is used only on modals, menus, popovers, the mention menu and search results.
- **Controls:** `--control-h` is 36px, and 40px at ≤920px.

## Components (CSS only)

- **Buttons.** 36px tall (40 on touch), `padding 7px 14px`, 14/500, radius 8.
  - Primary: ink fill, no shadow.
  - Secondary: white with `--border-strong`.
  - Ghost: no border, `--link` text.
  - Danger: white with danger text and border.
  - Small: 30px, 13px.
  - `.icon-only`: a 36px square.
- **Inputs and selects.** 36px, `--border-strong`, radius 8, placeholder in `--ink-3`. Focus is a 2px ring in `--link` (the link-coloured border plus a 1px outline).
- **Badges** (`.badge` and `.score-chip`). A 22px pill in Geist 12/500, with a 6px dot in the tone colour drawn as a background radial gradient. The first letter is capitalised with `::first-letter`, so labels read in sentence case ("Awaiting approval over 24 h"). They are never uppercase or mono.
- **Tables.**
  - Header: 40px, on `--surface-2`, 13/500 `--ink-2`, sentence case (the old uppercase mono is gone).
  - Rows: 14px, with 12px vertical padding. See "Not implemented" for the horizontal padding.
  - The first cell's name or number is underlined when its row is hovered. Numbers are right-aligned and tabular.
- **Row tints.** The `row-overdue` rules were removed and the class stays in the markup. Lateness now shows as the danger badge that was already in the status cell, which used to be invisible on the red row.
- **Row actions.** Buttons in `td.row-actions` are quiet: borderless, with `--link` text.
  - The ghost ones (Delete, Edit, Discuss, Open, PDF) are `--ink-3` and appear only while their row is hovered or focused, when the device has `(hover: hover) and (pointer: fine)`.
  - On touch screens they are always shown.
- **Cards.** White, 1px border, radius 10, 20px padding, no shadow. Card titles and `.section-label` are Geist 15/600 ink in sentence case; these were the old uppercase mono eyebrows such as "THE COMPANY AT A GLANCE".
- **Page header.**
  - The serif title is 26/32; the description is 14px `--ink-2`.
  - The title block flexes, so the actions stay on the right of the title.
  - On phones, a page's own search box drops to a full row under the buttons.
- **Tabs.** Underline tabs, with the selected one in `--link` at weight 600. Counts are 12px `--ink-3` Geist.
- **Sidebar.**
  - Logo 28px tall, with "Internal system" in Geist 12 sentence case (via `::first-letter`).
  - Nav items are 36px, Geist 14/500 with 18px icons. They are 40px in the phone drawer, so the user chip still fits on an 844px-tall screen.
  - The active item has white text, a rgba(255,255,255,.08) fill and a 3px sand bar.
  - Section labels are Geist 11/600 with .08em tracking.
  - Nav count badges are Geist, not mono.
- **KPI figures.** Geist 26/30 at 600, tabular. The stat icons are neutral; they turn red only on an alert tile. Chart headlines are Geist 20/600.
- **Other rules that lost mono, uppercase or odd weights:**
  - stepper labels (sentence case via `::first-letter`)
  - `.doc-meta` field labels, which fixes the "uppercase label" bug on the invoice-document sentence
  - line-item table headers; check-group names
  - search group labels and the `/` key hint
  - board counts and values; the setup count; reason counts; top-page paths
  - `.asset-ext`, `.avatar-sm`, `.score-points`; Brand swatch labels and hex values
- **Layout fixes reachable from CSS.** "Add line" now has 16px before the Notes field. The grade select is at least 104px wide on desktop, so ARG-B shows in full.

## JSX and JS edits (file:line in the patched files)

**1. People shown by name only; initials from the name.**
- New helpers in `format.js:62-74`:
  - `personName`: "Andrew (Marketing)" → "Andrew".
  - `initialsOf`: "D", no longer "D(".
  - `titleWithoutRole`: strips the role from server-written inbox titles, and only before "mentioned you", "logged a", "gave you a task" or "finished:".
- Where they are used:
  - `Layout.jsx:7` (import), `:167` (initials), `:217` (user chip name)
  - `hub.jsx:10`, `:74` (Avatar initials), `:169` (mention menu), `:234` (comment author), `:294` and `:297` (task assignee, done by), `:331` (TaskAdder "for …" options)
  - `Tasks.jsx:10`, `:54` (For select options), `:106`, `:107`, `:111`
  - `Team.jsx:11`, `:29`, `:111`
  - `Inbox.jsx:9`, `:77`; `NeedsYou.jsx:15`, `:86` (inbox titles)
  - `Customers.jsx:15`, `:92` (owner select), `:231`, `:329`, `:376`, `:578`
  - `Samples.jsx:8`, `:296`, `:297`, `:307`, `:333`, `:345`, `:414`, `:465`, `:491`, `:577` (owners filter), `:625`
  - `Quotes.jsx:14`, `:189`; `Expenses.jsx:15`, `:305`, `:483`
  - `Documents.jsx:20`, `:291`, `:306`, `:327`, `:375`; `Attachments.jsx:5`, `:140`
  - `InvoiceDocument.jsx:14`, `:187`, `:249`; `QuoteBuilder.jsx:11`, `:316`; `TdsBuilder.jsx:15`, `:335`; `EmailDocument.jsx:10`, `:142`
  - `Ads.jsx:16`, `:26`; `Assets.jsx:19`, `:37`; `Website.jsx:15`, `:22`; `Brand.jsx:11`, `:252`
- Stored names are untouched. The approval checks still compare `user.full_name`.

**2. Google Ads card.** `AdsLoop.jsx:177-180`: the title is "Google Ads", with its status as a badge beside it ("Not connected", "The script has stopped" or "Syncs every day"). The old separate hint is gone.

**3. `.id` spans on record numbers:**
- `Samples.jsx:619`
- `Invoices.jsx:134` (order, detail), `:266`, `:267`
- `Expenses.jsx:477`, `Quotes.jsx:188`, `Documents.jsx:488`
- `Customers.jsx:283`, `:289`, `:295` (company modal list)

**4. Badges in sentence case.** This is done in CSS with `::first-letter`. The text changes were:
- `Invoices.jsx:132`: "OVERDUE" → "overdue", now shown as "Overdue", which matches the list.
- `Attachments.jsx:143`: "PHOTO" → "photo".

The status-to-tone map follows the SPEC's use column, in `ui.jsx:92`, `:94` and `:97`:
- `unpaid` is info (it was warn).
- `partial` is warn (it was info).
- `active` is info (it was ok).
- `requested` is neutral (it was warn).

**5. Page header.** `ui.jsx:331-332`: "How this page works" is now a "?" icon-only button. Its title is the same text and a `.sr-only` label carries it too, so its accessible name and text-based locators are unchanged. The copy that pointed at the old button was updated in `NeedsYou.jsx:261` and `help.js:19`.

**6. Retired approval copy.**
- Google Ads banners and page, `Ads.jsx:72-73`, `:80`, `:83-85`, `:89`, `:141`, `:350`, `:367-368`, `:371`, `:373`, `:380-381`, `:386`, `:501`:
  - "Submit it for approval" and "Submit the month's ad budget" → "Log it in Expenses".
  - "approve the month's ad budget in Expenses first" → "log the month's ad budget in Expenses".
  - "approved / waiting for approval" → "logged / pending".
- Attachment hint, `Attachments.jsx:130`: "Policy §5: attach the itemized receipt or invoice…" → "Nothing attached yet. Attach a photo or PDF."
- "No approval needed at this amount (policy §4)" is no longer shown: the Approval block is hidden when no approval is needed (`InvoiceDocument.jsx:19`, `:21`, `:177-179`; `QuoteBuilder.jsx:304`, `:308`; `Documents.jsx:314-320`). The "0 of 0 approvals recorded" line on an issued invoice document is hidden for the same reason (`InvoiceDocument.jsx:197`). "(policy §4)" is dropped from the "Needs N approvals" line.

**7. Other one-line copy fixes from the SPEC's Copy section:**
- **Glossary.**
  - "Notify" → "Notifications": `Layout.jsx:59`, `Notify.jsx:263`, `help.js:329`, and "Settings → Notify" in `Setup.jsx:25`, `:29`, `:35`, `:39`, `:53`, `:84`, `EmailDocument.jsx:98`, `help.js:55`, `:117`, `:241`, `:300`.
  - The server-written "Settings → Notify" button labels on the checklist are mapped where they are displayed, `Setup.jsx:126`. The proper fix is in `worker/src/setup.js`.
  - "Setup" → "Launch checklist": `Layout.jsx:57`, `Setup.jsx:157`, `help.js:348`, `:357`, `NeedsYou.jsx:234`.
  - "Log spend" as the only expense verb: `NeedsYou.jsx:294` ("Submit an expense"), `help.js:273`, `:284`, `Ads.jsx:83`.
  - Drop "vault" and "register": `Documents.jsx:85`, `:91`, `:99`, `:152`, `:207`, `:215`, `InvoiceDocument.jsx:250`, `QuoteBuilder.jsx:341`, `TdsBuilder.jsx:358`.
  - "Attachments" for files on a record: `Attachments.jsx:118`. On the same line group, the button's inline 11.5px style became `btn small` (`:119`), and its tooltip now reads "Remove attachment" (`:145`).
- **No § numbers:** `TdsBuilder.jsx:326-327`, `Brand.jsx:236`, plus item 6.
- **No repo file names:** `Setup.jsx:185` (footer "docs/OPERATIONS.md in the system's code"), `Setup.jsx:46`, `help.js:372`.

**8. Distinct sidebar icons.** New paths `receipt`, `archive` and `listChecks` in `ui.jsx:48-51`. Invoices, Assets and the Launch checklist use them (`Layout.jsx:36`, `:50`, `:57`), and so does the receivables tile (`Dashboard.jsx:143`).

**9. Chart series colours.** `Charts.jsx:8-11` and `:125-127`: bars are #0B6A85 (#4F8EA0 on hover); requested / shipped / converted are #4F8EA0 / #0B6A85 / #0E3540.

## What the SPEC asks for that is not implemented, and why

- **Layout decisions are structural:** records as pages, builders as pages, the modal rules, the dashboard reshaped around "Needs you", 4 KPI tiles and charts moved to Marketing, phone cards, bottom-sheet filters, sticky primary buttons. That work is being mocked separately. Phone tables therefore still scroll sideways inside their cards, as before.
- **The page header's single toolbar row is not built.** That row would hold the view switch, search (max 320px), filters and a result count on the right. Building it means moving markup on every page. Page search boxes stay where each page had them, restyled at 280px wide (max 320).
- **The row-actions "…" menu is not built.** As instructed, ghost row actions are hidden until hover or focus. Non-ghost row actions (Generate, Open on a draft quote, download, Dispatch/Deliver on the switched-off Shipments page) stay always visible, as quiet link-coloured text.
- **"Red only for late and yours to act on" is partly done.** Row tints are gone and lateness sits in the status badge. Red still marks late items that belong to someone else: a next step "was due …" on Leads & customers (list and board), "quiet 40d" on the board, the overdue due date on Invoices, and the samples overdue badges. Deciding who owns each record type is a behaviour question, not a restyle.
- **Table cell padding.** Cells have 12px horizontal padding with a 16px inset at the row edges, which gives 24px between columns. A flat 12px 16px on every cell made the Invoices table scroll sideways at 1440 (1163px in 1142px). I read "12px 16px" as the row inset.
- **Card title size.** The type scale lists card titles as lg 16/22 and Components says 15px/600. I followed Components.
- **The logo** is still the raster version, now 28px tall. The one-colour bone version needs the vector logo.
- **Server-written text still carries old wording.**
  - Roles in email bodies (not shown in the app).
  - "Settings → Notify" in `worker/src/setup.js`; only the checklist buttons are mapped on display.
  - The feed's money formatting (`worker/src/routes/documents.js:268`).
  - Inbox titles are cleaned on display only.
  - The patch covers client/src only.
- **Environment-variable names stay in the Launch checklist's "How" steps** (INTERNAL_LEADS_KEY, WEBSITE_OIDC_*). They are admin instructions that need the exact names; the rule covers everyday screens.
- **`help.js:209`** still says a generated invoice is "approved on the same tiers as an expense". Whether document approval tiers are retired needs a decision, not a text fix.
- **Mono exceptions kept (code, not labels):**
  - the Google Ads script textarea
  - `<code>` elements (landing-page paths, Brand hex codes), which use the browser's default monospace
  - the harness's own "HTML approximation of the PDF" label
- **Modal titles that are record numbers** ("INV-2026-0004") stay serif. The Modal component takes a plain string title.
- **Customer documents (PDF templates)** were not touched, as the brief asked.
- **Switched-off pages** (Stock, Production, Shipments, Equipment, Sites, Warehouses, Plan, Orders) get the CSS but not the name helper. They are off the menu.

## Regressions checked

- **Build.** The harness esbuild build succeeded on every restart. The final run was on a freshly restarted, reseeded server at 17:03 UTC; the captures finished at 17:09. That is after SMP-CA-STK-01-0007's 15:40 overdue flip, as in the original run.
- **Capture flows.** All steps passed, including every flow that creates records: the team post, both tasks (through `pick_person`), quote save and issue, the second draft, invoice document generate and issue, and the populate2 API posts. The file set is the same 107 names as the original except the modal "-whole" twins:
  - +`10-customers-company-geo-whole-desktop` and +`16-quotes-new-empty-whole-desktop`: those modals now scroll.
  - −`16-quotes-issued-whole-desktop`: that modal no longer scrolls, because the "No approval needed" block is gone.
- **Console and network** (`capture-log.json`, compared per capture with `screens/capture-log.json`). No new console errors or warnings, page errors, failed requests or API responses ≥ 400. The only events are the same three as the original: the 401 from `/api/auth/me` on sign-in (desktop and phone) and the 401 from the deliberate wrong password.
- **Layout checks:**
  - No page scrolls sideways and no element overflows the viewport, in either run.
  - At 1440, no live page's table scrolls inside its card. The switched-off `/shipments` table now does (1193px in 1142px) because of its five row buttons.
  - Phone tables scroll sideways as before; the widths changed slightly because the text is larger.
  - One more ellipsis in the phone "Needs you" sub-lines, which are cut by design ("Your name at the foot of the menu → Email"), and one on the GEO sheet's sample line.
  - "Shared drive — sales material" on Assets is no longer cut.
  - The phone quote sheet does not scroll sideways: the grade-select minimum width applies on desktop only.
- **Behaviour.** No handlers, API calls, routes or data changed. The display helpers never write back. The only harness change is the label-tolerant `pick_person`.
