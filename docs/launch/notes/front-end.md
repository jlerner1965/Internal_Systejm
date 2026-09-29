# AragoCor internal system: front-end launch-readiness audit (code review)

Scope: `client/` (React 18 + Vite 5 SPA, PWA), the react-pdf templates in `client/src/documents/`, and the customer email path in `worker/src/documents.js` / `worker/src/notify.js`. I read the code statically. `npm install` is blocked, so nothing was built or rendered. Bundle sizes and the PDF layout on later pages are therefore estimates, labelled **Unverified** where they matter. Contrast ratios were computed with a Node script (WCAG 2.x formula). The scripts are in the scratchpad: `css-analyze.mjs`, `jsx-analyze.mjs`, `import-graph.mjs`, `contrast.mjs` and `long-text.mjs`.

Date of review: 2026-09-29. Google Ads leads are expected by 2026-10-15.

---

## 1. Summary: what matters most

1. **Invoices can't go to customers yet.** The invoice PDF has a "Remittance" heading with nothing under it (`remittance: []`). No payment terms, remit-to details, tax treatment or legal copy has been approved; the Brand page says so itself. Converting an accepted quote into an invoice also **drops the quoted freight, the payment terms and the customer's reference**. The invoice then totals less than the quote the customer signed, and shows "Terms: On receipt" with a blank due date. (FE-1, FE-2)
2. **Every quote and invoice labels metric tonnes as "tons".** The catalogue defines `t` as a tonne (2,204.62 lb), but the PDFs print "tons". A US buyer will read that as short tons (2,000 lb), a 10% gap. (FE-3)
3. **Companies have no address field.** The server stores `address`, but the form never shows an input for it. Invoice "Bill to" and quote "Prepared for" print only the name, attention line and location. (FE-4)
4. **Long forms are easy to lose.** One Escape key or one tap outside a modal closes it and discards the work: the quote builder, the ~40-field data sheet, the company form, a timeline note. Nested modals close together, and Escape in the @-mention menu closes the whole record. There is no unsaved-changes guard anywhere. A 401 after the fixed 12-hour session redirects to sign-in and drops the open form. (FE-5, FE-20)
5. **Accessibility gaps block keyboard and screen-reader use of core flows.**
   - `Field` renders a `<label>` that isn't tied to its input: 252 uses, about 330 controls.
   - The leads, samples, documents, invoices and expenses lists open only on a mouse click on the row.
   - Modals and the phone drawer don't trap or return focus.
   - Three file pickers (COA, attachments, Google key) use a `display:none` input inside a `<label>`, so the keyboard can't reach them.
   - Input borders are 2.21:1, and links are the same colour as body text with no underline. (FE-6, FE-7, FE-21, FE-22)
6. **There is no error boundary.** A render error, or a lazy chunk that 404s after a deploy while the PWA is open, turns the whole app into a blank page. The Workers SPA fallback answers a missing chunk with `index.html`. (FE-8)
7. **Several destructive actions skip confirmation**: invoice Void (irreversible, styled as a ghost button), payment Delete, and COA/attachment removal. (FE-9)
8. **The PDFs use only Helvetica, Times and Courier**, because no font files are served. Customer names with characters outside Latin-1, such as Vietnamese (the spec calls that opportunity "immediate"), will garble. Dates are ISO (`2026-11-14`), which also doesn't match the email ("14 Nov 2026"). (FE-10, FE-11)

The foundations are good: typed tokens, a single help source, deep links, lazy-loaded react-pdf, write de-duplication and honest document integrity. The problems are concentrated in document content, form safety and a few shared components (`Field`, `Modal`, table rows), so small changes fix them broadly.

---

## 2. Design tokens (extracted from `client/src/styles.css`)

### 2.1 Colour tokens (`:root`, 31 defined)

| Token | Value | Used for | Uses |
|---|---|---|---|
| `--bg` | `#f7f4ed` (bone) | page ground, board columns, hover fills | 10 |
| `--surface` | `#ffffff` (paper) | cards, inputs, modals, buttons | 24 |
| `--border` | `#c7cbc6` | card, table and row rules | 36 |
| `--border-strong` | `#a9b0ac` | input and button outlines, tfoot rule | 12 |
| `--ink` | `#0e3540` | body text | 13 |
| `--ink-2` | `#526a70` (tide) | secondary text, labels, table headers | 30 |
| `--ink-3` | `#627178` | muted text: hints, sub-lines, empty states | 50 |
| `--accent` | `#0e3540` (same as ink) | primary buttons, **links**, active tabs, stepper | 25 |
| `--accent-hover` / `--accent-soft` | `#17454f` / `#e9eeef` | primary hover / accent badge, menu hover | 3 / 3 |
| `--sand` | `#d7c59c` | active-nav bar and icon, avatar, sidebar focus ring | 5 |
| `--sidebar` / `--sidebar-hover` | `#0e3540` / `#17454f` | sidebar, phone top bar, login ground | 3 / 5 |
| `--sidebar-ink` / `-strong` | `#9fb6bc` / `#f7f4ed` | nav text / nav hover text | 7 / 3 |
| `--chart` | `#0e87a8` | bars, meters, global focus ring | 4 |
| `--chart-hover` | `#2b9bb8` | **unused in CSS** (hard-coded in Charts.jsx) | 0 |
| `--ok-ink` / `--ok-bg` | `#49613c` (leaf) / `#eaf0e3` | ok badges, banners, good deltas | 12 / 3 |
| `--warn-ink` / `--warn-bg` | `#7c5c13` / `#f6eeda` | warn badges, banners | 7 / 6 |
| `--danger-ink` / `--danger-bg` | `#b42318` / `#fbebe8` | errors, late items, overdue rows, danger buttons | 20 / 7 |
| `--info-ink` / `--info-bg` | `#23606e` / `#e5eff1` | info badges, welcome tip, stat icons | 6 / 5 |
| `--muted-ink` / `--muted-bg` | `#5d6b70` / `#eceeeb` | muted badges, chips | 4 / 8 |

### 2.2 Type, space, shape, layers

| Group | What the CSS actually uses | Assessment |
|---|---|---|
| Families | `--font-serif` Source Serif 4 (page titles, modal titles, section h2/h3: 8 uses); `--font-sans` Geist (body only); `--font-mono` JetBrains Mono (table headers, badges, stat values, eyebrow labels: 30 uses). Two rules use `ui-monospace` directly. | Coherent. Mono is used heavily for UI chrome. |
| Type scale | **19 sizes**: 8, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15, 16, 16.5, 17, 20, 21, 22 px. Most used: 13 (30×), 12 (26×), 12.5 (18×), 11.5 (15×). Body 13.5px on every screen; h1 21px (20px on phones); modal h2 16.5px; table 13px, th 10.5px mono uppercase. Plus 3 inline sizes in JSX (12.5, 11.5, 12; 14 uses). | Too many half-steps. Body and hint text are small on phones. |
| Weights | 600 (34), 500 (14), 650 (13), 550 (6), 700 (3), 400 (1) | JetBrains Mono is loaded at 400/500 but used at 600 (nav badge, score chip, asset ext): faux bold. |
| Line-height | body unset ("normal"); 1.25 buttons; prose 1.4, 1.45, 1.5, 1.55, 1.6, 1.7 | Seven values, no token. |
| Spacing | No scale. **30+ distinct px values** (1, 2, 2.5, 3, 4, 5, 6, 7, 7.5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 40, 52). Most used: 8, 10, 12, 4, 6, 14, 16. | Needs a 4-pt scale. |
| Radii | `--radius` 10px (10 uses), but **8px is used 14×**. Also 6, 7, 4, 3, 2, 9, 12, 14, 16, 50%, 99px and 999px: 15 values. | Collapse to sm/md/lg/pill. |
| Shadows | `--shadow`, `--shadow-lg` plus 7 one-offs | OK. |
| Breakpoints | 920px (phone layout: drawer, one-column forms, 16px inputs, bottom-sheet modals), 760px, 640px (and a JS 640px check in Search.jsx) | Fine. Tablets in portrait get the phone layout. |
| Z-index | 1, 5 (chart tip), 20 (menu), 25 (top bar), 29 (scrim), 30 (drawer, search results), 40 (modal overlay, mention menu), 60 (skip link), -1 | Ad hoc but no collisions found. |
| Hard-coded values | CSS outside `:root`: **25 distinct hex + 10 rgba**. Near-duplicates include 3 beige hover tints, 3 teal tints, 4 danger borders, `#b08d45` ×3, and shore `#7c97a0`, which is a brand colour but not a token. JSX: **7 distinct hex** (Charts.jsx ×4, Brand.jsx ×2, Samples.jsx `#bfe3cf`). | Promote the repeated ones (for example `#faf8f3` → `--surface-2`). |
| Inline styles | **194 `style={{…}}` in UI files.** Worst: Samples.jsx 28, Customers.jsx 21, Plan.jsx 19, Expenses.jsx 13, Notify.jsx 12, Charts.jsx 9. The same `{ padding: '4px 0 14px', borderTop: 'none' }` on `.modal-foot` appears **28×, plus 10 variants**. Other repeats: `fontWeight: 400` ×15, `width: 'auto'` ×12. | A missing "form footer" variant, and a missing "normal-weight dd". |

---

## 3. Findings (most severe first)

### FE-1 The invoice PDF has an empty "Remittance" section, and no payment or legal copy is approved
- Severity: **Blocker**
- Evidence:
  - `worker/src/routes/documents.js:143-144`: `// Placeholder until remittance details are approved — spec §9 item 5.` / `remittance: [],`
  - `client/src/documents/templates/Invoice.tsx:194-197`: `<H2>Remittance</H2>{data.remittance.map(...)}`. The heading always renders.
  - `client/src/pages/Brand.jsx:236-237`: "No customer-facing legal or payment-terms copy has been written."
  - `docs/document-system-integration.md:638`: spec §9 items 1–6 "are unchanged and still open".
  - `client/src/brand/brand.config.ts:150-156`: the legal footer is marked "TODO — APPROVAL NEEDED".
  - The client test even requires the empty heading: `client/test/templates.test.jsx:86` expects `'Remittance'`.
- What goes wrong: A customer receives a branded invoice with a "Remittance" heading and nothing under it. There is no remit-to address, no check payee and no ACH or wire details. The email that carries it (`EmailDocument.jsx:29-33`) says only "Please find attached invoice…". The company address appears only in the 7.5pt grey footer. The customer's accounts-payable team can't pay without writing back, and the half-finished section looks unprofessional.
- Fix:
  1. Get the §9 decisions made: payment terms, remittance details, tax treatment and footer wording.
  2. Add `company.remittance: string[]` (and a `taxNote` default) to `brand.config.ts`, the brand table and the Brand page, and have `invoice-data` return them.
  3. Until they're filled in, **refuse to issue an invoice** (server `assertIssuable`) and hide the heading when the list is empty, in line with the templates' own "optional block is omitted" rule.
  4. Add a "Remit to" block near the totals at a readable size.
- Effort: S for the code; the business decisions are separate.

### FE-2 Quote → invoice drops freight, payment terms and the customer's reference
- Severity: **Blocker**
- Evidence:
  - `worker/src/documents.js:470`: `batch(payload.lines.map((l) => ({ sql: 'INSERT INTO invoice_items …` copies only the lines. `payload.freight`, `terms`, `reference`, `incoterms` and `leadTime` are not carried over.
  - `worker/src/documents.js:148-159`: the invoice amount is recomputed from `invoice_items` only.
  - `client/src/pages/Quotes.jsx:92`: `<Field label="Due date" hint="Optional">`, blank by default.
  - `worker/src/routes/documents.js:129-130`: `dueDate: inv.due_date || ''`, `terms: inv.due_date ? termsFrom(...) : 'On receipt'`.
  - `routes/documents.js:86-89`: `termsFrom` turns a calendar-month due date into "Net 31" or "Net 28".
- What goes wrong: A customer accepts "Subtotal USD 10,000 + Freight USD 1,500 = Quoted total USD 11,500, payment Net 30 from invoice date, your ref PO-778". A manager presses **Raise invoice**, leaves the optional due date blank, and issues it. The invoice reads "Total due USD 10,000.00", "TERMS On receipt", with DUE blank and no reference to their PO. The company is under-billed by the freight, or has to void and redo the invoice. The customer sees terms that differ from what they signed.
- Fix:
  - In `convertQuoteToInvoice`, add freight as an invoice line ("Freight", qty 1).
  - Store the quote's `terms` on the invoice and default the due date from them (Net N → issue + N).
  - Carry `reference` into a `customer_po` column and print that as CUSTOMER PO. This also replaces the current `order_number` mapping; see FE-15.
  - Make the due date required in `ConvertDialog`, pre-filled.
- Effort: M

### FE-3 Metric tonnes are printed as "tons" on every quote and invoice
- Severity: **Blocker** (customer-facing quantity is ambiguous; confirm which unit is meant)
- Evidence:
  - The catalogue defines `t` as a tonne: `client/src/pages/Minerals.jsx:36` `hint="e.g. t (tonne), bag, sack"`, `help.js:310` "unit (tonnes or bags)", and `Samples.jsx:30` `lb / 2204.62`.
  - The PDFs map it to "tons": `client/src/components/QuoteBuilder.jsx:93` `unit: m?.unit === 't' ? 'tons' : …` and `worker/src/routes/documents.js:116`, the same.
- What goes wrong: A Central Valley grower reads "500 tons @ USD 240.00" as US short tons (1,000,000 lb). The system means 500 metric tonnes (1,102,310 lb), about 10% more. Price comparisons, freight weights and bills of lading will disagree with the invoice.
- Fix: Print "metric tons", "t (metric)" or "MT", and put the definition in the table header (e.g. "UNIT (1 t = 2,204.6 lb)"). If AragoCor actually sells in short tons, the catalogue hint and the sample valuation are wrong instead, and need fixing.
- Effort: S

### FE-4 A company's street address can't be entered, so "Bill to" prints only the name
- Severity: **High**
- Evidence:
  - `client/src/pages/Customers.jsx:56` keeps `address: initial.address || ''` in state, but the form at lines 78–103 has no address input (only Company, Website, Contact, Email, Phone, Location…).
  - The server accepts it: `worker/src/routes/masters.js:221` `address: b.address?.trim()`.
  - The PDFs print it: `QuoteBuilder.jsx:114` and `routes/documents.js:136` split `address` by line.
  - The sample form's "+ New account" has no address either (`Samples.jsx:144-149`).
- What goes wrong: A Google Ads lead becomes a customer and an invoice is issued. "BILL TO" shows "Acme Farms / Attn: Jo / Fresno, CA" with no street or ZIP. Many accounts-payable teams reject or delay invoices without a full bill-to.
- Fix: Add a multi-line "Billing address" field to `CompanyForm` (and optionally "Ship to"), and show a warning in the quote builder and the invoice document when it's empty.
- Effort: S

### FE-5 One Escape or one tap outside discards long forms; nested modals close together
- Severity: **High**
- Evidence:
  - `client/src/components/ui.jsx:196` `const onKey = (e) => e.key === 'Escape' && onClose();` is registered on `window` by every open modal.
  - `ui.jsx:201`: the overlay closes on `onMouseDown`. On phones that's the 6% strip above the bottom sheet (`styles.css:416-417`).
  - Nested modals: `Customers.jsx:359` (Edit inside the company view) and `Tasks.jsx:121`.
  - `components/hub.jsx:150`: `if (e.key === 'Escape') { e.preventDefault(); setMenu(null); return; }` doesn't stop propagation, and `Modal` ignores `defaultPrevented`.
  - No `beforeunload` or dirty-state check anywhere (grep: 0 hits).
- What goes wrong:
  - A manager types 20 lab values into **New technical data sheet** and presses Escape to dismiss a date picker. Everything is gone.
  - Someone typing "@Sh…" in a lead's timeline presses Escape to close the suggestion list. The whole company modal closes with the note.
  - In **Edit** over a company, Escape closes both.
  - On a phone, a tap just above the sheet closes the quote builder.
- Fix:
  - Give `Modal` a stack, so only the top modal handles Escape and it skips events already `defaultPrevented`.
  - Add a `dirty` prop: backdrop clicks don't close forms, and Escape or Cancel on a dirty form asks "Discard changes?".
  - Add `beforeunload` while any form is dirty.
  - Optionally keep builder drafts in `sessionStorage`.
- Effort: M

### FE-6 Form labels aren't associated with their inputs (every form)
- Severity: **High**
- Evidence: `client/src/components/ui.jsx:254-262`: `<div className="field">{label && <label>{label}</label>}{children}{hint && <span className="hint">…`. There's no `htmlFor`/`id`, the label doesn't wrap the input, and the hint isn't linked. There are 252 `<Field>` uses and about 330 controls; `htmlFor` appears 0 times, `aria-describedby` 0 times, `required` 0 times.
- What goes wrong:
  - On **Sign in**, VoiceOver announces "text field, secure text field" with no "Username" or "Password".
  - Voice Control can't "tap Company".
  - Clicking a label doesn't focus its field.
  - Required fields aren't marked, and hints ("Optional", "Outstanding: $…") aren't announced.
- Fix:
  - In `Field`, `const id = useId()`, `cloneElement(child, { id, 'aria-describedby': hint ? id+'-hint' : undefined })`, `<label htmlFor={id}>`.
  - Add a `required` prop that renders a marker and sets `aria-required`.
  - Give `SearchBox` an `aria-label`, and give the filter selects labels.
- Effort: S (one component fixes all 252 uses)

### FE-7 List rows open only with a mouse (Leads, Samples, Documents, Invoices, Expenses)
- Severity: **High**
- Evidence:
  - `client/src/pages/Customers.jsx:571` `<tr key={c.id} className="clickable" onClick={() => setOpenId(c.id)}>`
  - The same pattern at `Samples.jsx:618`, `Documents.jsx:486`, `Invoices.jsx:265` and `Expenses.jsx:476`.
  - There's no `tabIndex`, no key handler, and the company or sample name isn't a link or button.
  - The accessible pattern already exists at `Inbox.jsx:71-72` (`role="button" tabIndex={0} onKeyDown…`).
- What goes wrong: A keyboard-only or screen-reader user can't open a lead, sample, invoice or document from its list, which is the default view of the core sales flow. Their workarounds are global search or the Board view.
- Fix: Render the first cell's name as a `<button className="link-btn">` (or a `<Link to="?open=ID">`) and keep the row click as a mouse enhancement. Put this in a shared `RowLink` so all five tables match.
- Effort: S–M

### FE-8 No error boundary: a render error or a stale lazy chunk blanks the whole app
- Severity: **High**
- Evidence:
  - grep for `ErrorBoundary`, `componentDidCatch` or `getDerivedStateFromError` returns 0 hits.
  - Lazy builders are loaded at `Quotes.jsx:16`, `Documents.jsx:24-25` and `Invoices.jsx:11`.
  - `worker/wrangler.toml:12` `not_found_handling = "single-page-application"`, so a request for an old hashed chunk after a deploy returns `index.html`.
- What goes wrong: Shane has the installed app open on his phone since yesterday. A deploy goes out, and he taps **New quote** or **Generate**. The old chunk URL returns HTML, the dynamic import rejects, React unmounts the root, and he sees a white screen with no message. Any unexpected `null` in a render does the same.
- Fix:
  - Wrap `<Outlet/>` (and the root) in an ErrorBoundary: "Something went wrong — Reload", with the error sent to a log endpoint.
  - Add `window.addEventListener('vite:preloadError', () => location.reload())`.
  - Retry `lazy()` imports once.
- Effort: S

### FE-9 Destructive actions with no confirmation and no undo
- Severity: **High**
- Evidence:
  - `client/src/pages/Invoices.jsx:205`: `<button type="button" className="btn ghost" onClick={() => act(() => api(`/invoices/${inv.id}/void`…`. Void is immediate, styled as a ghost button, and sits next to Record payment. The server has no un-void.
  - `Invoices.jsx:174`: payment **Delete** is immediate.
  - `Samples.jsx:350` and `components/Attachments.jsx:144`: `<button className="icon-btn" title="Remove document" onClick={() => remove(f.id)}>✕</button>`, immediate.
  - In contrast, 33 other actions use `window.confirm`, and documents use a reason dialog (`Documents.jsx:120-160`).
- What goes wrong: A mis-tap on "Void" beside "Record payment" permanently voids a customer invoice. A mis-tap on ✕ deletes the COA that gates shipping, or a receipt that's audit evidence under policy §5.
- Fix:
  - Route these through a shared `ConfirmDialog` that names the object ("Void invoice INV-2026-0041? This can't be undone.").
  - Style Void and Delete as `.btn.danger` and move them away from the primary action.
  - Consider a 10-second "Undo" toast for payment and attachment deletes.
- Effort: S

### FE-10 PDFs use only the PDF base-14 fonts: non-Latin-1 names garble and the brand faces are absent
- Severity: **High**
- Evidence:
  - `client/src/documents/primitives.tsx:105-107`: `const heading = () => 'Times-Roman'; const body = () => 'Helvetica'; const mono = () => 'Courier';`
  - `documents/render.js:7-13`: "no font files … nothing here calls registerBrandFonts".
  - `documents/tds-format.ts:39-43`: "base-14 faces encode WinAnsi … "CaCO₃" would reach a customer as "CaCO?"".
  - `docs/document-system-spec.md:276`: "the Vietnam opportunity makes this immediate".
- What goes wrong: A quote for a Vietnamese buyer (an illustrative name: "Công ty TNHH Thủy sản Đồng …") prints broken glyphs in PREPARED FOR and in "SIGNED FOR …". Latin-1 names (é, ñ, ü) are fine. Letters like ư, ơ, đ and ạ aren't. On top of that, the documents set in Times and Helvetica don't match the app (Geist) or the brand spec (Inter).
- Fix:
  - Self-host TTFs under `client/public/fonts/`. Use the same Source Serif 4, a sans with Vietnamese coverage (Geist or Inter) and JetBrains Mono, and serve the same files to the app (see FE-25).
  - Call `registerBrandFonts()` and switch `heading`/`body`/`mono` to the registered families.
  - Re-run the template tests with a Vietnamese customer name.
- Effort: M

### FE-11 Customer PDFs print ISO dates, a blank DUE, and formats that don't match the email
- Severity: **Medium**
- Evidence:
  - `QuoteBuilder.jsx:104-105` passes `issueDate: form.issueDate, validUntil: plusDays(...)` as `YYYY-MM-DD` into `Quote.tsx:143,146,231`, which prints "Valid until 2026-11-14, subject to…".
  - `routes/documents.js:128-129` passes `issueDate: inv.issue_date, dueDate: inv.due_date || ''` to `Invoice.tsx:139-141`, which prints DUE with an empty value.
  - The TDS revision date is ISO too (`TDS.tsx:207`).
  - The email says "valid until 14 Nov 2026" (`EmailDocument.jsx:26`, via `fmtDate`); the app uses "15 Oct 2026".
- What goes wrong: The customer gets an email saying 14 Nov 2026 and a PDF saying 2026-11-14. The invoice shows a "DUE" label with nothing next to it.
- Fix: Format all dates in the templates with one helper ("November 14, 2026" for US documents). Omit DUE when there is no due date, or print "On receipt".
- Effort: S

### FE-12 Invoice/quote PDF legibility and pagination
- Severity: **Medium**
- Evidence:
  - `primitives.tsx:181` `footerText: { fontSize: 7.5, color: colors.shore }` and `Invoice.tsx:59` `metaLabel … fontSize: 7.5 … color: colors.shore`. Shore `#7C97A0` on white is **3.09:1** at 7.5pt.
  - The seller's name and address appear only in that footer; the header band holds only the raster logo (`primitives.tsx:254-265`).
  - `SpecTable` header row isn't `fixed` (`primitives.tsx:337-343`), so column headers aren't repeated on page 2.
  - `totalsWrap` isn't `wrap={false}` (`Invoice.tsx:163`).
  - `bandCont` (the 40pt continuation band) is defined but never used (`primitives.tsx:141-148`), so every page carries the full 79pt band. The spec says "Pages 2+ use a 0.55 in band".
- What goes wrong: Printed or faxed invoices lose the labels (BILL TO, DUE, TERMS) and the footer. A long quote continues onto page 2 with unlabeled columns, and Subtotal can land on page 1 with the Total on page 2. **Unverified** (not rendered): whether page-2 content sits flush under the band.
- Fix:
  - Labels in tide (`#526A70`, 5.75:1) at ≥8pt; footer ≥8pt tide.
  - A "From / Remit to" block at the top right.
  - `fixed` on the SpecTable header, `wrap={false}` on the totals, `minPresenceAhead` on H2s.
  - Use `bandCont` from page 2.
  - Render a 3-page, 40-line test quote.
- Effort: S–M

### FE-13 The technical data sheet prints "Not established" for every blank value
- Severity: **Medium**
- Evidence:
  - `client/src/documents/templates/TDS.tsx:86-88`: `{v || NOT_ESTABLISHED}` for every row of the analysis (7), physical (7) and gradation (6) tables.
  - `TdsBuilder.jsx:120` `preparedBy: user.full_name`. The real seed names are first names only (`server/src/seed.js:610-614`: "Donald", "Shane"); the demo seed has "Donald (Executive)".
- What goes wrong: The lab supplies CaCO₃ and moisture only. The customer's sheet shows about 18 "Not established" rows and "PREPARED BY Shane", which reads as an incomplete product.
- Fix:
  - Add an "Omit rows without a value" option (default on for customer copies), and hide a section when all of its rows are empty.
  - Warn in the builder before issue when more than half the values are empty.
  - Print a department or title for Prepared by (e.g. "AragoCor Technical").
  - Use textareas for Description, Handling and Packaging (they're single-line inputs: `TdsBuilder.jsx:256,272-273`).
- Effort: S

### FE-14 The quote builder accepts USD 0.00 lines and is cramped on phones
- Severity: **Medium**
- Evidence:
  - `QuoteBuilder.jsx:83` filters lines only on `description.trim() && Number(l.quantity) > 0`.
  - `:87` `const unitPrice = Number(l.unit_price) || 0;`
  - `:264` pre-fills the price from `m.price_per_unit`, which defaults to 0 (`server/src/schema.js:19`); the server allows `unitPrice >= 0`.
  - Lines with no quantity are silently dropped.
  - The line-item table is 6 columns of inputs inside a bottom sheet (`styles.css:299-301`), with no wrapper or stacking.
- What goes wrong: A new grade saved with price 0 is picked and the price isn't overwritten. The quote goes out with a USD 0.00 line and a wrong total (the preview shows it, but it's easy to miss). On a 375px phone, the Quantity and Unit price inputs are about 45px wide.
- Fix:
  - Mark lines with a missing or zero price in red and disable **Save** with a reason ("Line 2 has no price").
  - Tell the user when a line is ignored.
  - Below 640px, stack each line as a small card: Description, then Grade · Qty · Price.
- Effort: S–M

### FE-15 Internal text and fields leak onto the customer invoice
- Severity: **Medium**
- Evidence:
  - The invoice "Notes" field has no hint (`Invoices.jsx:56`) but prints on the PDF (`routes/documents.js:145` `notes: inv.notes`, rendered as a Callout at `Invoice.tsx:199-203`).
  - Conversion writes the note `Converted from quote ${quote.doc_number}` (`worker/src/documents.js:466`), so every converted invoice carries that system phrase.
  - `routes/documents.js:131` `poNumber: inv.order_number` labels AragoCor's own sales-order number "CUSTOMER PO". This is latent, because Sales Orders are switched off.
- What goes wrong: Someone writes "slow payer — chase weekly" in invoice Notes, and the customer reads it.
- Fix:
  - Label the field "Note printed on the invoice", and add a separate internal note.
  - Write the conversion note as "Per quotation QTE-…" (or print it as a reference field).
  - Map CUSTOMER PO to a real customer-PO field (FE-2).
- Effort: S

### FE-16 The help guide and approval copy are out of date
- Severity: **Medium**
- Evidence:
  - `client/src/help.js:207` "(**To invoice** on Documents)": no such button exists (the real one is **Raise invoice** on Quotes). The Documents page `ConvertDialog` is unreachable; `setConverting` is never called with a document (`Documents.jsx:425,539`).
  - `help.js:209` "approved on the same tiers as an expense of that amount". The server gates only data sheets: `worker/src/documents.js:27` `export const APPROVAL_GATED = ['tds'];`
  - `help.js:390` "After that, it is voided instead", but the server refuses to void an invoice that has payments (`worker/src/routes/invoices.js:103-104`), and the UI hides Void once a payment exists (`Invoices.jsx:203`).
  - Every quote and invoice shows "No approval needed at this amount (policy §4)." (`InvoiceDocument.jsx:19`, `QuoteBuilder.jsx:309`, `Documents.jsx:316`).
- What goes wrong: A new user follows the guide to a button that doesn't exist, expects an approval step that no longer happens, and believes a paid invoice can be voided. The file itself says "a guide that is wrong is worse than none".
- Fix:
  - Correct the three guide lines.
  - Remove the amount/policy sentence for quotes and invoices ("A manager issues it.").
  - Delete the dead `ConvertDialog`.
  - Add a test that checks every `**Button name**` in help.js exists in the JSX.
- Effort: S

### FE-17 Inconsistent names for the same things
- Severity: **Medium**
- Evidence:
  - **The organisation record**:
    - "company": `Customers.jsx:532` "Add a company"
    - "account": `Samples.jsx:133-135` "Pick an account…", "+ New account"
    - "customer": `QuoteBuilder.jsx:234` "Select customer…"
    - "prospect": `Samples.jsx:131` "The prospect or customer…"
    - "Lead" (stage)
    - "accounts" (dashboard help)
  - **Files**:
    - Menu "Documents"; `Documents.jsx:85` "Add a file to the vault"; `:91` "Add to register"; NeedsYou.jsx:296 "File a document".
    - "Assets" (menu) = "locker" (route `/locker`, guide id `locker`).
    - "Documents" is also the section label for attachments (`Attachments.jsx:117`), which are stored somewhere else.
  - **Expenses**: "Log spend" (`Expenses.jsx:445`), "Submit an expense" (`NeedsYou.jsx:294`), "Submit expense" (`Ads.jsx:83`), "Log it" (`Expenses.jsx:330`).
  - **Settings**: "Setup" (a checklist) sits inside "Settings". "Notify" is a verb used as a page name.
  - **Product name**: "Internal System" (sidebar), "Internal Operations System" (`Login.jsx:38`), "AragoCor — Internal System" (manifest).
  - **Status casing**: raw lowercase ("pending approval", "in transit") next to Sentence-case stage badges.
- What goes wrong: A new hire looking for "the account" or "the vault" doesn't find it in the menu, and uploads a COA in two places (FE-18).
- Fix: Adopt one glossary. Use **company** for the record everywhere in the UI ("customer" only on customer-facing documents), with stages Lead → Sampling → Spec approved → Customer. Use **Documents** for everything with a file and drop "vault" and "register" from the UI. Call record files **Attachments**. Rename Setup to **Launch checklist** and Notify to **Notifications**. Use one verb for expenses: "Log spend". The rewrites are in §4.
- Effort: S–M

### FE-18 Information architecture: two file libraries, shared icons, weak "start something"
- Severity: **Medium**
- Evidence:
  - `components/Layout.jsx:17-61`:
    - Quotes and Invoices both use `invoice`; Documents and Assets both use `folder`; Setup and Tasks both use `checkSquare` (lines 24, 33–35, 49, 56).
    - Assets is at the foot of the menu, away from Documents.
  - `help.js` Assets rule: "Every file here is also in **Documents** (as an uploaded file)". Documents → **Add a file** and Assets → **Add file** both upload, to different places.
  - Sample COAs must be attached on the sample to ship (`Samples.jsx:359-373`) and aren't in Documents.
  - `NeedsYou.jsx:292-297` quick actions are expense, sample and file. There's no "Add a lead" or "New quote".
  - `Customers.jsx:275-276` "Request a sample" and "New quote" don't carry the company (`/quotes?new=1`).
  - Switched-off pages (Stock, Orders, Plan, Sites, Production, Shipments, Equipment, Warehouses) are still routed and eagerly bundled (`App.jsx:6-32,57-73`). Nothing links to them.
- What goes wrong:
  - A salesperson opens a lead, taps **New quote**, and has to find the same company again in a dropdown of every company.
  - A COA is uploaded on the sample and again in Documents, and still isn't with the product's data sheet.
  - Two identical icons slow scanning of the menu.
- Fix: Proposed menu:

  ```
  Dashboard                      (Needs you + quick actions: Add a lead · New quote · Log a call · Request a sample · Log spend)
  Inbox · Tasks · Team board
  SELL      Leads & customers · Samples · Quotes · Invoices
  MARKET    Marketing (Website · Google Ads)
  MONEY     Expenses & budgets
  LIBRARY   Documents (generated + filed; attachments listed read-only) · Brand kit & links (was Assets)
  Help
  Settings ▸ Products & prices · Notifications · Brand · Users & access · Launch checklist (managers; hide when complete)
  ```

  Distinct icons: Quotes `layers`, Setup `compass`, Assets a new `image` icon; `layers` and `compass` already exist in `ICON_PATHS` and are unused. Pass `?customer=ID` from the company view into the quote builder and the sample form. Remove the switched-off routes, or lazy-load them.
- Effort: M

### FE-19 Client performance: eager pages, duplicate dashboard requests, preview re-render on every keystroke
- Severity: **Medium**
- Evidence:
  - `App.jsx:5-32` imports all 29 pages eagerly. The static graph from `main.jsx` reaches 49 files, about 595 KB of JS/JSX source plus the 57 KB CSS and the 50 KB logo; the 8 switched-off pages are about 83 KB of that. @react-pdf is correctly lazy-loaded; the three builders are the only dynamic entries.
  - `Dashboard.jsx:76-88` makes 9 `useLoad` calls, and `NeedsYou.jsx:47-62` makes 14 more plus N `/documents/:id`. That's about 24 requests per dashboard visit, with `/customers`, `/documents?type=quote`, `/marketing/web-reports` and `/marketing/ad-results` each fetched twice.
  - `QuoteBuilder.jsx:131-146` and `TdsBuilder.jsx:127-142` rebuild the whole PDF (`renderToPreviewUrl`) on every keystroke, with no debounce.
  - `Suspense fallback={null}` (`Quotes.jsx:236`, `Invoices.jsx:294`, `Documents.jsx:543,552`) shows nothing while the ~1.2 MB builder chunk loads.
  - Assets thumbnails load full originals, up to 25 MB each (`Assets.jsx:34,378`).
  - `Layout.jsx:77-88` polls `/inbox/count` every 60 s and on every route change, including while the tab is hidden. Nothing else polls.
- What goes wrong:
  - Typing a description in the quote builder on a mid-range phone stutters, because every letter lays out a PDF.
  - Tapping **New quote** on LTE shows nothing for 1–3 s.
  - Opening Assets on a phone downloads tens of MB of photos.
  - Bundle size is **Unverified** (no build).
- Fix:
  - `lazy()` per route (at least Marketing, Assets, Expenses, Settings pages, Help, and the switched-off pages).
  - One `/dashboard/summary` endpoint, or a tiny request cache that de-dupes identical GETs.
  - Debounce the preview by 600–800 ms and render off the typing path.
  - A spinner fallback ("Opening the quote builder…").
  - Thumbnails generated on upload.
  - Pause polling when `document.hidden`.
- Effort: M

### FE-20 Network, 5xx and session-expiry errors lose work and show raw messages
- Severity: **Medium**
- Evidence:
  - `client/src/api.js:19-24`: `fetch` isn't wrapped, so offline rejects with the browser's "Failed to fetch" / "Load failed", which is shown verbatim in banners and forms.
  - `:28-30`: a non-JSON 5xx becomes "Request failed (502)".
  - `:25-27` together with `auth.jsx:24-31` and `App.jsx:37-40`: a 401 unmounts the layout and redirects, and `Login.jsx:42` admits "anything not saved needs entering again".
  - Sessions are a fixed 12 hours with no renewal (`worker/src/auth.js:53,110`).
- What goes wrong: A manager who signed in at 8:00 finishes a quote at 20:10 and presses **Save quotation**. It returns 401, they land on sign-in, and the quote is gone. On a flaky phone connection, users see "Load failed" and don't know whether the payment was recorded.
- Fix:
  - Map `TypeError` to "No connection — nothing was saved. Try again when you're back online."
  - Map 5xx to "The system had a problem (502). Nothing was saved — try again in a minute."
  - On a 401, show a sign-in dialog over the current page instead of redirecting, so forms stay mounted.
  - Slide the session: re-issue the cookie when more than half its lifetime is used.
- Effort: M

### FE-21 Focus management in modals and the drawer; file pickers keyboard users can't reach
- Severity: **Medium**
- Evidence:
  - `ui.jsx:194-214` `Modal` doesn't move focus in (only fields with `autoFocus` get it), has no Tab trap, and doesn't return focus to the trigger on close.
  - `styles.css:393-396`: the closed phone drawer is only `transform: translateX(-100%)`, so its links stay in the Tab and VoiceOver order.
  - Hidden file inputs: `Attachments.jsx:120-123` and `Samples.jsx:369` (`style={{ display: 'none' }}` inside a `<label>`), and `Website.jsx:200` (`hidden`).
- What goes wrong:
  - A keyboard user opening **New quote** is still focused on the button behind the overlay, and Tab walks through the page underneath.
  - On a phone, VoiceOver reads 15 menu items that aren't visible.
  - A keyboard user can't attach the COA, so they can't ship a sample, and can't attach receipts, which policy §5 requires.
- Fix:
  - In `Modal`: focus the first field or the heading on open; trap Tab; restore focus to `document.activeElement` from before opening; set `inert` on `#root > .shell` while open.
  - Close the drawer with `visibility: hidden` or `inert` when not open.
  - Use a shared `FileButton`: a real `<button>` that calls `inputRef.current.click()`, with the input visually hidden rather than `display:none`.
- Effort: M

### FE-22 Contrast and link styling
- Severity: **Medium**
- Evidence (computed ratios):
  - Input and button borders `--border-strong` `#a9b0ac` on white: **2.21:1**, below the 3:1 needed for UI boundaries.
  - Links: `styles.css:52` `a { color: var(--accent); text-decoration: none; }` with `--accent` = `--ink`. Links are the same colour as text (1:1) and aren't underlined.
  - Sidebar section labels `#6d8891` at 10px: **3.48:1**.
  - ✕ remove buttons in content use the sidebar style `.icon-btn` (`styles.css:96`, `#9fb6bc` on white): **2.12:1**.
  - `--ink-3` on hovered clickable rows 4.44, on overdue rows 4.37, on `--muted-bg` 4.33.
  - Placeholders are unstyled: Safari's default `#a9a9a9` is **2.35:1**, and placeholders carry real instructions ("Not established", "Other addresses, separated by commas").
  - Disabled buttons: 3.36:1 (exempt, but hard to read).
  - The funnel's "Requested" bars `#7cc3d3` are 1.98:1.
  - Everything else passes: body 13.1:1, ink-2 5.75:1, ink-3 5.06:1 on paper and 4.60:1 on bone, all six badge pairs 4.7–6.0:1, primary button 13.1:1, focus ring 4.16:1. The full table is in Appendix A.
- What goes wrong: In sunlight on a phone, empty inputs are hard to see as fields. Links inside sentences ("open", a company's website) can't be told apart from text.
- Fix:
  - `--border-strong: #8a948f` (about 3.1:1) for inputs.
  - Underline links in running text (`.prose a, .kv a, .company-links a { text-decoration: underline }`).
  - `.nav-section` → `--sidebar-ink`.
  - A content variant of `.icon-btn` using ink-3.
  - `::placeholder { color: var(--ink-3) }`.
  - Darken `--ink-3` to about `#5a6970`.
- Effort: S

### FE-23 Phones: wide tables, the PDF preview, small touch targets
- Severity: **Medium**
- Evidence:
  - List tables have 7–10 columns (`Customers.jsx:565`, `Samples.jsx:612-613`, `Invoices.jsx:255-258`) inside `.table-wrap` with horizontal scroll (`styles.css:123-133`). The row actions sit at the far right.
  - The PDF preview is an `<iframe src={blobUrl}>` (`QuoteBuilder.jsx:299`, `InvoiceDocument.jsx:174`).
  - Touch targets: `.tl-remove` `min-height: 22px` (`styles.css:513`); sidebar key and sign-out `.icon-btn` are about 25×25px (`Layout.jsx:225-230`, `styles.css:96-99`).
- What goes wrong:
  - A lead from Google Ads arrives. The owner opens Leads on a phone and sees company names plus a sideways-scrolling table with Delete off-screen.
  - **Unverified**: Android Chrome historically doesn't render PDFs inside an iframe, and iOS shows only page 1. The builder "preview" may be blank or unscrollable on phones.
- Fix:
  - Below 640px, render lists as stacked cards (name, stage, next step, owner).
  - For the preview on phones, offer "Open preview" (new tab or a download) instead of the iframe, or render page images.
  - At least 40–44px targets for icon buttons on touch (`@media (pointer: coarse)`).
- Effort: M

### FE-24 Customer email: replies can land in an unmonitored mailbox
- Severity: **Medium**
- Evidence:
  - `worker/src/notify.js:79-82`: From is "Name at AragoCor Minerals <system address>", and `reply_to` is set only if the user's profile has an email (`worker/src/documents.js:577-581,649`).
  - `EmailDocument.jsx:131` warns, but still sends: "Replies will go to the company's system address."
  - The body is plain text with no payment or contact details (`EmailDocument.jsx:18-36`).
- What goes wrong: A customer replies "Can you change the quantity?" and the reply goes to `system@…`, which nobody reads.
- Fix: Fall back to `brand.company.email` (info@) as reply-to, or require a profile email before sending. Add a standard signature with phone and address, and for invoices the due date and how to pay.
- Effort: S

### FE-25 Google Fonts: render-blocking third-party CSS, a flash of fallback text, faux bold, and PDFs can't use the fonts
- Severity: **Medium**
- Evidence:
  - `client/index.html:15-18` is a render-blocking `<link rel="stylesheet">` to `fonts.googleapis.com` (`display=swap`). Geist **is** on Google Fonts (verified: fonts.google.com/specimen/Geist). The CSS response itself couldn't be fetched from this sandbox.
  - JetBrains Mono is requested at `400;500` but used at 600 (`styles.css:657,764`).
  - The website loads only Source Serif 4 and JetBrains Mono and uses the system sans (`brand-reference/report.txt`, `style2.css --ac-font-sans`). The brand config names Inter; the PDFs use Helvetica.
- What goes wrong:
  - If Google is slow or blocked (a corporate DNS filter, an ad blocker), the first paint waits on that stylesheet.
  - When Geist arrives, body text reflows (fallback text first, no `size-adjust`).
  - The three surfaces use three different sans faces. Offline, the PWA shows its own offline page, which is fine.
- Fix: Self-host WOFF2 for the app and TTF for react-pdf from `/fonts/` (the same files; this also fixes FE-10). Preload the two main faces, add metric-matched fallbacks, add JetBrains Mono 600 or stop using 600, and decide one sans for web, app and documents.
- Effort: S–M

### FE-26 Design-token sprawl
- Severity: **Low**
- Evidence: See §2.2: 19 font sizes, 30+ spacing values, 15 radii, 25 hex + 10 rgba outside tokens, 194 inline styles. `--chart-hover` is unused because `Charts.jsx:9-10` hard-codes `'#0e87a8'`/`'#2b9bb8'`. `.form-ok` has a dead fallback `var(--ok-ink, #1d6b3a)` (`styles.css:194`).
- What goes wrong: The visual pass will find near-identical greys, beiges and reds, and each new page adds more.
- Fix:
  - Add `--text-xs…xl` (11/12/13/14/16/20/24), `--space-1…8` (4-pt), `--radius-sm/md/lg/pill`, `--surface-2 #faf8f3`, `--hover`, `--danger-border`, `--z-*`.
  - Read the chart colours from CSS variables.
  - Replace the 38 `modal-foot` overrides with `.modal-foot.inline`.
- Effort: M

### FE-27 Duplicated components and dead code
- Severity: **Low**
- Evidence:
  - Approval panel (table, comment, Approve/Reject) ×4: `QuoteBuilder.jsx:306-340`, `TdsBuilder.jsx:324-354`, `InvoiceDocument.jsx:178-245`, `Documents.jsx:312-350`.
  - PDF preview effect ×3.
  - `ConvertDialog` ×2 (the Documents one is dead).
  - Line-item editors ×2 with different labels ("Add line"/"Remove" vs "+ Add line"/"✕": `QuoteBuilder.jsx:272,280`, `Invoices.jsx:70,77`).
  - Button-strip tabs ×5 (Customers, Quotes, Tasks, Inbox, Stock).
  - Success messages in four styles: `.banner.ok`, `.form-ok`, an inline-styled banner (`Samples.jsx:591`), and "Password updated." rendered in `.form-error` (`Layout.jsx:120`).
  - Primary document action in the modal footer (quote and TDS builders) vs in the body (`InvoiceDocument.jsx:210-245`).
  - The search box is in the header on Leads/Quotes/Help but in the filter bar on Samples/Documents.
  - `client/src/documents/numbering.ts` is imported nowhere, and differs from the live TDS scheme.
- What goes wrong: Fixes such as FE-9, FE-16 and FE-21 have to be made 3–5 times, and screens drift apart.
- Fix: Extract `ApprovalPanel`, `DocPreview`, `LineItemsEditor`, `Tabs` (with counts and `aria-selected`), `ConfirmDialog`, `Notice`/toast, `FormActions`, `FileButton`, `RowLink` and `FilterBar`. Delete the dead code.
- Effort: M

### FE-28 Loading, feedback and live announcements are inconsistent
- Severity: **Low**
- Evidence:
  - The dashboard shows a full splash ("Loading dashboard…"), but 18 pages show an empty table with no indicator (Quotes, Invoices, Expenses, Inbox, …).
  - `Samples.jsx:206` `if (!sample) return null;`: clicking a sample row shows nothing until it loads.
  - There are no toasts, and 0 `aria-live` or `role="alert"`.
  - Errors are one message at the bottom of the form, with no `aria-invalid`.
- What goes wrong: On a slow connection, a list looks empty and users click again. Screen-reader users don't hear "Saved" or errors.
- Fix: A `LoadingRows` placeholder for tables, a modal skeleton for details, a `role="status"` region for success toasts, `role="alert"` on `.form-error`, and field-level `aria-invalid`.
- Effort: S–M

### FE-29 Semantics: tabs, search, charts, titles, headings
- Severity: **Low**
- Evidence:
  - Button-strip tabs have no selected state (`Customers.jsx:552-558`, `Quotes.jsx:169-175`; 0 `aria-selected` on them). The segmented control does set `aria-pressed`, which is good.
  - Global search: `Search.jsx:88-95` has `aria-expanded`, but the input isn't `role="combobox"` and has no `aria-activedescendant`, so arrow-key moves aren't announced.
  - `Charts.jsx:75,102` makes focusable bars inside `role="img"`, which hides them from assistive tech.
  - No per-route `document.title`: every tab reads "AragoCor Minerals — Internal System".
  - Card and section titles are `div`s (28 `.card-title`, 45 `.section-label`), so each page is one h1 and little else.
- Fix: `aria-selected`/`aria-current` on tabs, the combobox pattern, charts with a visually hidden data table instead of focusable bars, `useTitle()` in `PageHeader`, and `<h2>` for card and section titles.
- Effort: S

### FE-30 PWA, manifest and logo polish
- Severity: **Low**
- Evidence:
  - `public/manifest.webmanifest:8` `background_color: #f7f4ed` matches the app's page colour, but the splash then jumps to the dark login (`styles.css` `.login-page { background: var(--sidebar) }`). There's no `id` field.
  - The logo is a 398×94 raster (50 KB, photographic) at 176px in the sidebar and 230px on login (`styles.css`), so it's upscaled and soft on 2× and 3× screens. It is downloaded twice (hashed `/assets/…` for the UI and `/brand/…` for PDFs).
  - The service worker is network-only with an offline page, which is intentional and fine.
  - **Unverified**: Workers static assets serve hashed `/assets/*` without long-lived caching; `public/_headers` sets only `sw.js`.
- Fix: `background_color: #0E3540` (matches the icon and login) and `"id": "/"`. Ask for the SVG logo (spec §9 item 1); meanwhile ship a 2× WebP at about 10 KB. Add `/assets/* Cache-Control: public, max-age=31536000, immutable` to `_headers`.
- Effort: S

### FE-31 Developer jargon and long explanations inside the UI
- Severity: **Low**
- Evidence:
  - Section references users can't see: "policy §4" (4 places), "Policy §5" (`Attachments.jsx:129`), "spec §7" (`TdsBuilder.jsx:327`), "spec §9 item 3" (`Brand.jsx:236`).
  - Setup steps with env-var and infra detail (`Setup.jsx:39-49`: "INTERNAL_LEADS_KEY… WEBSITE_OIDC_ISSUER…").
  - `Brand.jsx:183-186` "react-pdf ships only Helvetica…".
  - 28 UI strings of 200 characters or more; the longest are a 522-character paragraph in `AdsLoop.jsx:184` and a 545-character step list in `Setup.jsx:66`.
- Fix: Replace section numbers with plain rules ("Attach the itemised receipt"). Move infra steps to `docs/OPERATIONS.md` behind a "Technical steps" disclosure, or show them only to admins. Cap help steps at about 30 words.
- Effort: S

### FE-32 Lists silently truncate
- Severity: **Low**
- Evidence: `worker/src/routes/samples.js:156` `LIMIT 500`, `routes/expenses.js:45` `LIMIT 500`, `routes/inbox.js:13` `LIMIT 200`. The client shows no "showing first N" message and has no paging. Customers, documents and invoices return everything.
- What goes wrong: After a busy year, the 501st sample doesn't appear in the list or in the count-based filters, and nothing says so.
- Fix: Return `total` with the list, show "Showing 500 of 612 — narrow the filters", and page past it.
- Effort: S

---

## 4. Content and UX writing

### 4.1 Sample of 27 representative strings

| # | Where | String | Verdict |
|---|---|---|---|
| 1 | Leads intro (`Customers.jsx:528`) | "Every company, from first contact to customer — where each came from, who owns it, and what happens next" | Good |
| 2 | Invoices intro (`Invoices.jsx:240`) | "Billing and payment tracking; create invoices from orders or standalone" | **Stale** (orders are off) |
| 3 | Samples intro | "Sample program — trial quantities to prospects; ≤ 50 lb standard grades auto-approve" | OK, but jargon |
| 4 | Notify intro | "Who hears about what. Nothing waits for an approval — the people who asked get an email when it happens." | **Confusing** |
| 5 | Users intro | "Accounts and roles — approval authority follows the expense policy matrix" | **Jargon** |
| 6 | Setup intro | "Everything the system needs connected — each step ticks itself as it is done" | Good |
| 7 | Empty, Leads tab | "No leads waiting. A website form, a sample request or Add a company starts one." | Good: says what to do |
| 8 | Empty, Inbox | "Nothing yet. When someone @mentions you, gives you a task or replies…, it lands here." | Good |
| 9 | Empty, Samples | "No samples — the program starts with a request." | OK |
| 10 | Empty, Dashboard team board | "No updates yet — the team board is where news, wins and questions go." | Good |
| 11 | Button, Invoices row | "Generate" | Vague (generate what?) |
| 12 | Button, Quotes | "Raise invoice" vs dialog "Create invoice" vs guide "To invoice" | Inconsistent |
| 13 | Button, Documents | "Add a file" → title "Add a file to the vault" → submit "Add to register" | **Three names, one action** |
| 14 | Quick action | "Submit an expense" (the button is "Log spend") | Inconsistent |
| 15 | Button, Inbox | "read" / "unread" (it's an action, but reads as a state) | Unclear |
| 16 | Company | "Not a fit…" / "Mark not a fit" | Good |
| 17 | Approval line | "No approval needed at this amount (policy §4)." | **Misleading and jargon** |
| 18 | Mail notice | "Mail is not connected yet — a manager adds the Resend key on Settings → Notify. Until then, download the file…" | Good: specific |
| 19 | Server error | "Every line needs a quantity above 0 and a price of 0 or more" | Clear |
| 20 | Network error (`api.js`) | "Failed to fetch" / "Request failed (502)" | **Unhelpful** |
| 21 | Session | "Your session ended. Sign in again to carry on where you were — anything not saved needs entering again." | Honest (but see FE-20) |
| 22 | TDS builder | "Every figure below is a lab result. Leave one blank and the sheet prints "Not established" — it will not guess, and neither should the sheet." | Good intent, long |
| 23 | Upload dialog (`Documents.jsx:98`) | "For documents this system did not generate — … carries no document number, because the numbering belongs to documents AragoCor produced." | Explains internals |
| 24 | Setup step (`Setup.jsx:40`) | "In Vercel (team ARProject), the project aragocor-buddy-finder → Settings → Environment Variables → INTERNAL_LEADS_KEY: paste it, as Sensitive, for Production only." | **Developer ops in the UI** |
| 25 | Brand (`Brand.jsx:183`) | "The PDF fallback is what actually renders: react-pdf ships only Helvetica, Times-Roman and Courier…" | Developer jargon |
| 26 | Help, Website step 1 | ~95 words with a property id and script.google.com steps | Too long for a step |
| 27 | Needs you hint | "click a line to open those items" | "tap" on phones; drop it |

Overall, the voice is warm, specific and consistent: plain verbs, short sentences, and "why" given for rules. Most empty states say what to do next. The weaknesses are **accuracy drift** (FE-16), **naming drift** (FE-17), and **infrastructure detail leaking into everyday screens** (FE-31).

### 4.2 Rewrites for the 8 worst

| # | Current | Rewrite |
|---|---|---|
| 1 | Invoices intro: "Billing and payment tracking; create invoices from orders or standalone" | "What customers owe and what they've paid. Most invoices start from an accepted quote." |
| 2 | "No approval needed at this amount (policy §4)." (on every quote and invoice) | Remove. In its place: "A manager issues it — no other sign-off needed." |
| 3 | Documents upload: title "Add a file to the vault", body (35 words), button "Add to register" | Title **"Add a file to Documents"**. Body: "For paperwork from outside — a lab COA, a certificate, a signed contract. It won't get a document number." Button: **"Add file"**. |
| 4 | "Failed to fetch" / "Load failed" / "Request failed (502)" | Offline: "No connection. Nothing was saved — try again when you're back online." Server: "The system hit a problem (502). Nothing was saved — try again in a minute." |
| 5 | Notify intro: "Who hears about what. Nothing waits for an approval — the people who asked get an email when it happens." | "Choose who gets an email or a chat message when something happens — a new lead, a sample request, a quote answered." |
| 6 | Setup step: "In Vercel (team ARProject), the project aragocor-buddy-finder → … INTERNAL_LEADS_KEY: paste it, as Sensitive, for Production only." | "Send the new key to whoever looks after the website. They paste it into the site's settings and redeploy — this ticks when the next lead comes through." (Link: *Technical steps*, admins only.) |
| 7 | Expense verbs: "Log spend" / "Submit an expense" / "Submit expense" / "Log it" | "Log spend" everywhere. For a draft: "Finish and log". |
| 8 | Users intro: "Accounts and roles — approval authority follows the expense policy matrix" | "Who can sign in and what they can do. A person's role also decides which spending they can approve." |

Also: "Generate" → **"Invoice PDF…"**; Inbox "read"/"unread" → **"Mark read"/"Mark unread"**; Samples intro → "Free samples for prospects, from request to result. Up to 50 lb of a standard grade approves itself."; "Policy §5: attach the itemized receipt…" → "Attach the itemized receipt or invoice — a photo or PDF."

---

## 5. PWA, fonts and offline

- **Manifest**: `name`, `short_name`, `start_url /`, `scope /`, `display standalone`, 192/512/maskable icons (the maskable "A" sits inside the safe zone), 4 shortcuts (Leads, Inbox, Tasks, New quote; `/quotes?new=1` works). `theme_color #0E3540` matches the top bar. `background_color #f7f4ed` equals the app's `--bg`, not the dark login. `id` is missing.
- **Service worker**: network-only for everything, with an offline page on failed navigations. This is deliberate ("nothing of the business sits on the device"). `skipWaiting` and `clients.claim` are set, and `sw.js` is `no-cache` via `_headers`. It's registered only in production.
- **Offline page**: good. Inline SVG mark, system fonts, reassuring copy, and a "Try again" button.
- **Fonts**: Google Fonts CSS is render-blocking. Geist is served by Google Fonts. There's a flash of fallback text with no metric-matched fallback, and the mono face is faux-bolded at 600. Offline, the app doesn't load at all, so fonts don't matter. If Google is blocked, text falls back to system fonts after the stylesheet fails, which can delay the first paint. Recommendation: self-host (FE-25).
- **Favicon**: `.ico` with 16 and 32px. There's no SVG favicon; optional.

## 6. Customer-facing documents: checklist

| Item | State | Ref |
|---|---|---|
| Letterhead band, logo on dark ground, doc type and number | OK. Full 79pt band on every page; the continuation band is unused. | FE-12 |
| Seller block (name, address, contacts) | Only in the 7.5pt grey footer and a "Questions on this invoice" line | FE-12 |
| Bill to / Prepared for | Name, attention and location only; no street address can be entered | FE-4 |
| Dates | ISO format; DUE blank when there's no due date | FE-11 |
| Terms | Quote: free text (default "Net 30 from invoice date"). Invoice: derived from dates ("Net 31" possible), "On receipt" after conversion. | FE-2 |
| Money | "USD 12,345.00" is consistent; quantities show up to 2 decimals | — |
| Units | `t` → "tons" (ambiguous) | FE-3 |
| Freight | Quote only; dropped on conversion | FE-2 |
| Tax | Never shown on invoices; the quote has no tax field or note; `taxNote` support exists but isn't used | FE-1 (tax treatment is open) |
| Remittance, bank, remit-to | Empty heading | FE-1 |
| Legal footer | Placeholder "TODO — APPROVAL NEEDED"; the content itself is benign (legal name, address, web) | FE-1 |
| TDS placeholders | "Not established" on every empty value; "Prepared by" is the account display name | FE-13 |
| Fonts and glyphs | Base-14 only; non-Latin-1 characters break | FE-10 |
| Page breaks | Rows don't split (good); headers aren't repeated (quote/invoice); totals can split | FE-12 |
| Email | Plain text, from "Name at AragoCor Minerals", reply-to only if the profile has an email; no payment details | FE-24 |

---

## 7. Things done well

1. **Heavy PDF code stays out of the main bundle.** All three builders `lazy()` load `@react-pdf/renderer` (confirmed by the import graph: the only dynamic entries are InvoiceDocument, QuoteBuilder and TdsBuilder).
2. **Double-submit protection** in `api.js:7-16`. An identical write already in flight is shared, not re-sent, which prevents duplicate payments or stock moves from double taps.
3. **Sessions are handled thoughtfully.** Sign-in returns to the page you were on (`App.jsx:39`, `Login.jsx:17-19`). The session is re-checked when a tab regains focus, so one tab never acts as another user (`auth.jsx:37-60`).
4. **Deep links everywhere**: `?open=ID`, `?new=1`, `?status=`, `?stage=`, `?q=`, plus manifest shortcuts, so notifications and emails land on the record.
5. **Document integrity**: numbers are reserved idempotently at issue, documents are voided rather than deleted, the brand version is pinned per document, hyphenation is off for chemical names, and formulae avoid WinAnsi gaps (CaCO3).
6. **Help from one source**: "How this page works" on every page header, a Help page with role starts, "Fixing a mistake", and a glossary, all from `help.js`.
7. **The accessibility basics are there**:
   - skip link; global `:focus-visible` ring (4.16:1); reduced motion respected;
   - deltas carry ▲▼ and a sign, not colour alone; the segmented control uses `aria-pressed`; icon-only close buttons have `aria-label`;
   - Inbox rows are keyboard-operable; every badge pair passes 4.5:1.
8. **The phone basics are in place**:
   - 16px inputs on phones (no iOS zoom) and bottom-sheet modals with sticky action footers;
   - tables that scroll sideways with edge shadows; the drawer closes on Escape or the scrim and returns focus to the menu button;
   - an offline page with an inline SVG mark.

---

## 8. Unverified items (to check in a browser or build)

- The minified size of the main bundle. It can't be built here (npm install blocked); the source-level numbers are in FE-19.
- PDF behaviour from page 2 on: the gap under the repeated band, TDS `fixed` table headers repeating past the end of their table, and totals splitting. Render a 3-page quote and TDS.
- Whether the PDF preview works in an iframe on Android Chrome and iOS Safari (FE-23).
- Default cache headers for Workers static `/assets/*` (FE-30).
- Whether the business prices per metric or short ton (FE-3). The code says metric.
- The exact glyph output for Vietnamese names in base-14 fonts. The repo's own note reports "?" for CaCO₃'s subscript.
- Whether Escape inside an open native `<select>` popup reaches the window listener. This varies by browser.

---

## Appendix A: contrast ratios (WCAG 2.x, computed)

| Pair | Ratio | Needed | Result |
|---|---|---|---|
| ink on bone / on paper | 11.93 / 13.11 | 4.5 | pass |
| ink-2 (tide) on paper / bone / th `#faf8f3` | 5.75 / 5.23 / 5.41 | 4.5 | pass |
| ink-3 on paper / bone / `#faf8f3` | 5.06 / 4.60 / 4.76 | 4.5 | pass |
| ink-3 on hovered row `#f3f0e7` / overdue row / muted-bg | 4.44 / 4.37 / 4.33 | 4.5 | **fail (marginal)** |
| Badges: ok / warn / danger / info / muted / accent | 5.91 / 5.35 / 5.68 / 6.04 / 4.73 / 8.97 | 4.5 | pass |
| Score chip hot `#9a3412` on `#fbe3d6` | 5.94 | 4.5 | pass |
| Primary button (white on ink) / default / danger / ghost / help | 13.11 / 13.11 / 6.57 / 5.23 / 4.60 | 4.5 | pass |
| Disabled buttons (opacity .55) | 3.36 | exempt | readability only |
| Link colour vs body text | 1.00 (no underline) | 3 plus a non-colour cue | **fail** |
| Placeholder: Chrome `#757575` / Safari `#a9a9a9` | 4.61 / 2.35 | 4.5 | **Safari fails** |
| Input border `#a9b0ac` on paper | 2.21 | 3 (1.4.11) | **fail** |
| Focus ring `--chart` on paper / bone; sand on sidebar | 4.16 / 3.79 / 7.71 | 3 | pass |
| `.input:focus` outline rgba(ink, .3) | 1.82 | — | weak; the border change carries it |
| Sidebar text / hover / section label 10px / icons | 6.17 / 9.56 / **3.48** / 4.24 | 4.5 / 3 | section label fails |
| ✕ icon button in content (`#9fb6bc` on paper) | 2.12 | 4.5 | **fail** |
| Meter warn fill / funnel "Requested" bars | 2.69 / 1.98 | 3 | **fail** |
| PDF labels and footer, shore on white | 3.09 | 4.5 | **fail** (7.5pt) |
| PDF small text tide / table head bone on ink / eyebrow sand on ink / callout tide on `#f4efe3` | 5.75 / 11.93 / 7.71 / 5.01 | 4.5 | pass |

## Appendix B: inline-style and colour counts per file (UI only)

`style={{…}}` counts: Samples 28, Customers 21, Plan 19, Expenses 13, Notify 12, Charts 9, Brand 6, Invoices 6, Website 6, AdsLoop 5, SalesInsights 5, TdsBuilder 5, Orders 5, Attachments 4, EmailDocument 4, QuoteBuilder 4, Ads 4, Assets 4, Equipment 4, Sites 4, Users 3, other files 1–2 each. Total **194**.

Most repeated objects: `{ padding: '4px 0 14px', borderTop: 'none' }` ×28, `{ fontWeight: 400 }` ×15, `{ width: 'auto' }` ×12, `{ marginTop: 10 }` ×10.

Hard-coded hex in UI JSX (7 distinct): `#0e87a8`, `#2b9bb8`, `#7cc3d3`, `#053948` (Charts.jsx); `#f7f4ed`, `#0e3540` (Brand.jsx); `#bfe3cf` (Samples.jsx). Hard-coded hex in CSS outside tokens (25 distinct): `#fff` ×6, `#faf8f3` ×4, `#b08d45` ×3, `#e7f1f4` ×3, `#1d4a56`, `#f2f0e9`, `#ecc4bf`, `#f3f9fa` ×2 each, and 17 singles.
