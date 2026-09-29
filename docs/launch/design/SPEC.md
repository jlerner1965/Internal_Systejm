# AragoCor internal system — design direction v2 (decided)

The palette, the serif and the teal sidebar stay: they are the brand and they work. What changes is how they are used. The current UI is tasteful but noisy: monospace on every label, header and figure; red on half the rows; 19 font sizes; every record in a modal; tables that scroll sideways on phones; customer PDFs set in Times/Helvetica/Courier with faint labels.

## Principles
1. Calm by default. Red only for what is late and yours to act on. No tinted rows.
2. One working typeface (Geist). Serif (Source Serif 4) only for the names of pages, records and documents. Monospace only for record numbers (INV-2026-0004, SMP-CA-STK-01-0005, EXP-…, QTE-…).
3. Every page has the same shape: header, one toolbar, content.
4. Records are places (pages with an address), not pop-ups. Modals only for short forms and confirmations.
5. Phones get cards and a sticky primary button, not sideways tables.
6. Customer documents read like a company's paperwork: brand fonts, readable labels, a "How to pay" block, one date format.

## Tokens (CSS custom properties)

### Colour
| Token | Value | Use | Contrast |
|---|---|---|---|
| --ink | #0E3540 | text, primary buttons, sidebar | 13.1:1 on white |
| --ink-2 | #4A5F65 | secondary text, table headers, labels | 6.74:1 on white |
| --ink-3 | #5A6970 | muted text, hints, placeholders | 5.18:1 on bone, 5.00 on hover |
| --bg | #F7F4ED | page ground (bone) | |
| --surface | #FFFFFF | cards, inputs, modals | |
| --surface-2 | #FAF8F3 | table header row, quiet fills | |
| --hover | #F3F0E7 | row hover | |
| --border | #DDDFD9 | card and table rules (decorative) | |
| --border-strong | #8A948F | input and button outlines | 3.13:1 on white |
| --link | #0B6A85 | links, selected tab, focus ring, chart primary | 6.15 white / 5.60 bone |
| --sand | #D7C59C | active-nav marker, highlights | 7.71 on ink |
| --sidebar | #0E3540 | sidebar, phone top bar | |
| --sidebar-ink | #C9D6D9 | nav text | 8.8:1 |
| --sidebar-muted | #8FA9B0 | nav section labels | 5.29:1 |
| status neutral | #5D6B70 on #EFF1EE | draft, closed, logged, requested | 4.86 |
| status info | #23606E on #E5EFF1 | sampling, issued, shipped, active | 6.04 |
| status ok | #3F5A33 on #E8F0E1 | paid, customer, accepted, done | 6.61 |
| status warn | #7C5C13 on #F6EEDA | partial, due soon, needs a number, paused | 5.35 |
| status danger | #B42318 on #FBEBE8 | overdue, rejected, late & yours | 5.68 |
| chart series | #0E3540, #0B6A85, #4F8EA0 | converted / shipped / requested | #4F8EA0 3.68:1 on white |

Rules: links in running text are underlined. Red text/badges only for overdue/late items that belong to the viewer, errors, and destructive buttons. Lateness is a badge in the status cell ("Overdue · 5 days"), never a row tint.

### Type
- --font-sans: "Geist", system-ui, -apple-system, "Segoe UI", sans-serif (all UI text)
- --font-serif: "Source Serif 4", Georgia, serif (page titles, record titles, modal titles, document titles)
- --font-mono: "JetBrains Mono", ui-monospace, monospace (record numbers only, class .id)
- Scale (px / line-height): xs 12/16 (badges, captions) · sm 13/18 (secondary lines, table headers, hints) · md 14/20 (body, cells, inputs, buttons) · lg 16/22 (card titles, key facts) · xl 20/26 serif (section and modal titles) · 2xl 26/32 serif (page and record titles; 22/28 on phones) · kpi 26/30 Geist 600 tabular.
- Weights: 400, 500, 600 only.
- `font-variant-numeric: tabular-nums` on tables, KPIs, money and dates in lists.
- No uppercase letter-spaced mono anywhere. The only uppercase allowed: sidebar section labels (Geist 11px/600, letter-spacing .08em, --sidebar-muted).

### Space, shape
- Spacing scale (4-pt): 4 8 12 16 20 24 32 40 48.
- Radii: sm 6 · md 10 · lg 14 · pill 999.
- Cards: white, 1px --border, radius 10, padding 20, no shadow. Popovers and modals: shadow-lg.

## Components
- Buttons: 36px tall (40px on touch), padding 0 14px, 14px/500, radius 8. Primary = ink fill, white text (one per view). Secondary = white, 1px --border-strong. Ghost = no border, --link text. Danger = white with danger text and border (filled only inside the confirm dialog).
- Inputs/selects: 36px, 1px --border-strong, radius 8, focus = 2px --link ring. Placeholder colour --ink-3.
- Badges: 22px tall pill, 12px/500 Geist, sentence case ("Partial", "Overdue"), a 6px dot in the tone colour then the label, tinted background per tone. Never uppercase, never mono.
- Tables: header row on --surface-2, 13px/500 --ink-2, sentence case, 40px tall. Rows: 14px, padding 12px 16px, 1px --border between rows. First cell = the record name as a link-styled button (ink, 600; underline on hover) with an optional 13px --ink-3 second line. Numbers right-aligned, tabular. Row actions (Edit, Delete, Discuss…) go into a trailing "…" menu; never a bold "Delete" on every row.
- Page header: left = serif title (26px) + one-line description (14px --ink-2); right = a "?" icon button (How this page works) + secondary button(s) + the one primary button. Then ONE toolbar row: view switch (segmented) · page search (max 320px) · filter selects · result count on the right. Status/stage tabs below as underline tabs, counts in 12px --ink-3 Geist.
- Card and section titles: Geist 15px/600 --ink, sentence case (replaces uppercase mono eyebrows like "TASKS", "WHAT HAPPENED", "THE COMPANY AT A GLANCE").
- Sidebar: logo 28px tall (one-colour bone version once the vector logo exists); nav items 36px, Geist 14px/500, 18px icons, --sidebar-ink; active = white text, rgba(255,255,255,.08) fill, 3px sand bar on the left. User chip: name only (no role in brackets), role as a small second line. Distinct icons: Quotes ≠ Invoices, Documents ≠ Assets, Setup ≠ Tasks.
- People are shown by name only ("Andrew", "Shane"), never "Andrew (Marketing)". Role/title lives on the profile. Avatar initials from the name only (today "Donald (Executive)" renders "D(").

## Layout decisions (structural)
- Records as pages: /customers/:id, /samples/:id, /quotes/:id, /invoices/:id. Desktop ≥1200px: main column (header with serif name, stage badge, key facts row, primary actions; then Contacts & billing address, Samples, Quotes, Invoices, Documents) + side column 360px (Next step card, Tasks, Activity timeline with composer). Phone: one column with tabs Overview · Activity · Documents. Back link keeps the list's filters.
- Builders as pages: New quote / data sheet / invoice document open full-page: form left (≈560px), live preview right (sticky, debounced ~700 ms). Phone: form, then a "Preview" button opening a full-screen preview.
- Modals only for short forms (≤6 fields) and confirmations; a dirty form asks "Discard changes?" before closing; Escape closes only the top modal.
- Dashboard: "Needs you" grouped Late / Today / This week, max 6 rows then "Show all N"; admins see one "Finish setup — 9 steps left" banner instead of a Needs-you row; quick actions: Add a lead · New quote · Request a sample · Log spend · Log a call; 4 KPI tiles (Open pipeline, Samples out, Quotes waiting, Receivables) with Geist tabular figures; activity feed in a right column; charts move to Marketing.
- Phone lists: cards (name 16/600, stage badge, next step line, owner · last activity), filters in a bottom sheet, sticky bottom primary button, no horizontal scroll.

## Copy
- One glossary: "company" for the record (stages Lead → Sampling → Spec approved → Customer); "Documents" for every file with a number or filed paperwork (drop "vault", "register", "locker" from the UI); "Attachments" for files on a record; "Log spend" as the only expense verb; "Notifications" (not "Notify"); "Launch checklist" (not "Setup").
- One-sentence page descriptions; long explanations move behind "How this page works".
- No policy § numbers, repo file names or environment-variable names in everyday screens.
- Remove retired approval wording ("Submit it for approval", "No approval needed at this amount (policy §4)").

## Customer documents (PDF)
- Fonts: register Geist (body, labels, figures — covers Vietnamese) and Source Serif 4 (document title). Drop Times/Helvetica/Courier. One sans across app, PDFs and (later) the website.
- Header band: keep the teal band (the current raster logo needs a dark ground) but 56pt tall on page 1 and 36pt on continuation pages; document type (Geist 8.5pt/600 sand, sentence case) and number (Geist 13pt/600 white) on the right. When a vector logo with a dark-on-light version exists, move to a white letterhead.
- Seller block under the band, right-aligned: AragoCor Minerals LLC · street · city · phone · email (Geist 9pt --ink-2).
- Title: Source Serif 4 600, 24pt.
- Labels: Geist 8.5pt/500 --ink-2 (#4A5F65), sentence case ("Bill to", "Issued", "Due", "Terms", "Customer PO"). Values Geist 10pt --ink.
- Dates: "2 Sep 2026" everywhere (same helper as the app and the email).
- Line table: Description (flex 3) · Grade (0.9) · Quantity (1.2, right, number + unit in one cell: "12 t") · Unit price (1.2, right) · Amount (1.3, right). Header Geist 8.5pt/600 white on ink, the same 8pt side padding as the cells, header alignment = data alignment. Body 10pt, tabular. Money as "$3,000.00" with "Amounts in US dollars" printed once under the table. Header row repeats on every page; the totals block never splits.
- Totals: right block — Subtotal, Freight, Tax (only if any), Total due (Geist 14pt/600).
- "How to pay" block (required — an invoice cannot be issued without it): bank transfer (bank, routing, account — placeholders until finance supplies them), cheque payable to, remit-to address, and the due date repeated.
- Footer: Geist 8pt --ink-2: legal name · address · aragocorminerals.com · "Page 1 of 2" · document number.
- Units: print the unit the business actually sells in, spelled out once ("t = metric ton (2,204.6 lb)" or "short ton") — pending the team's answer.
- Data sheet: rows without a lab value are left out of customer copies (a section with no values is left out entirely); "Prepared by" prints a department ("AragoCor Technical"), not a first name.
