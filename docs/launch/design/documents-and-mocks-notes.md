# Customer documents v2, structural mocks and specimen — notes

Built against `design/SPEC.md` on 29 Sep 2026. Everything is in my own copy of the app, `app-docs/`. That copy was taken from `app/` while its `client/src` and `worker/src` were still identical to the original repo (I checked with `diff -rq`). The copy runs its harness on port 8788. `app/`, port 8787 and `/home/claude/internal_systejm` were only read.

## 1. Customer documents (PDF templates)

### Deliverables

| File | What it is |
|---|---|
| `docs-v2.patch` | `diff -ruN design/documents-before app-docs/client/src/documents`. Apply with `patch -p2` from inside `client/src/documents`. Checked against a clean copy of the original folder: it applies and gives an identical result. |
| `docs-v2-config.patch` | The companion change outside `documents/`: `client/src/brand/brand.config.ts` and the generated `server/src/brand-defaults.json` (from `node server/scripts/make-defaults.js`). Apply with `patch -p1` from the repo root. Needed for the 56/36 pt bands (see below). |
| `docs-v2-harness.patch` | Harness only: the react-pdf stand-in and the standalone page. |
| `docs/<doc>-now.png`, `docs/<doc>-v2.png` | Now/v2 pairs at identical pixel sizes, for invoice, quote, tds and tds-full. The now images are the 60–63 captures. Where the two differ in height, the shorter is padded with grey. Grey below a page means there is no page there: the basic data sheet now fits on one Letter page, where it used to run to two. |
| `docs/<doc>-compare.png` | Each pair side by side. |
| `docs/invoice-extras-v2.png` | The test file's freight, tax and tax-note case. It shows the totals block with Freight and Tax. |
| `docs/tds-internal-v2.png` | The basic sheet with `omitEmpty={false}`. |
| `docs/app-invoice-preview-v2.png` | The app's own path, `render.js` → preview iframe, with the real INV-2026-0005 (300 bags, 20 t). |
| `render_docs.py`, `check_app_preview.py` | Scripts that reproduce the images. Start the harness first: `PORT=8788 node --disable-warning=ExperimentalWarning app-docs/harness/server.mjs`. |

### What changed, file by file

**`primitives.tsx`**
- **Fonts.** `registerBrandFonts()` registers Geist 400/500/600 and Source Serif 4 600 from `/fonts/…`.
  - Until it has run, the stylesheet names Helvetica and Times instead. So a render without the font files still works; that is how the Node tests run.
  - Times, Helvetica and Courier are otherwise gone.
- **Page shell.** One page shell for all three documents:
  - A 56 pt ink band on page 1, drawn over a `fixed` 36 pt continuation band. Both sit outside the text flow, so no image has to go inside a `render` prop.
  - Under the band, the document type (Geist 8.5/600, sand) and number (Geist 13/600, white).
  - A title row: Source Serif 4 600 24 pt, with the **seller block** right-aligned (Geist 9 pt, ink-2).
  - A footer at 8 pt, ink-2: legal line on the left, "Page x of y · number" on the right.
- **Shared pieces.**
  - Readable labels: Geist 8.5/500, `#4A5F65` (a brand version may supply `colors.ink2`).
  - `AddressBlock`, `KeyValues`, `TotalsBlock` (never splits) and `Callout`.
  - `fmtMoney`, which prints "$3,000.00".
  - `fmtQtyUnit`, which prints "12 t" and "40 bags".
  - `fmtDate`, which is the app's own helper from `format.js`.
- **`SpecTable`.**
  - Header cells take the same 8 pt side padding and the same alignment as the cells below them.
  - The header row is `fixed`, so it repeats on every page.
  - Rows use `wrap={false}`.
  - Number cells use `fontFeatureSettings: ['tnum']`.

**`render.js`** calls `registerBrandFonts()` once, before any render.

**`templates/Invoice.tsx`**
- Sentence-case labels, dates as "2 Sep 2026", and the new column set with widths 3 · 0.9 · 1.2 · 1.2 · 1.3. Quantity and unit share one right-aligned cell.
- "Amounts in US dollars." is printed once. There is an optional `unitNote` line under it.
- Totals: Subtotal, then Freight and Tax only when present, then Total due at 14/600.
- **How to pay** replaces "Remittance". It is always printed and never splits. It shows:
  - bank transfer: bank, routing and account;
  - cheque payable to, which defaults to the brand's legal name;
  - remit to, which defaults to the brand's address;
  - the due date repeated.
- It is fed by a new `payment` field. A missing value prints as its bracketed name, for example "[Bank name]". `paymentGaps(data)` is exported so the builder can refuse to issue.
- The "Questions on this invoice" line is gone, because the seller block carries the email and phone.

**`templates/Quote.tsx`**
- The same system as the invoice.
- The validity line uses the date helper.
- Freight appears in the totals when set.
- Acceptance labels are in sentence case ("Signed for Mekong Aqua Feed JSC").

**`templates/TDS.tsx`**
- `omitEmpty` defaults to true. Rows without a lab value are left out, and so are sections with no values at all (heading and note included). `false` gives the old internal copy, with "Not established".
- "Prepared by" prints `revision.department`, falling back to "AragoCor Technical". It never prints the person.
- Revision and Prepared by moved into the identity block, and the Enquiries row was dropped because the seller block has the contact details. This is what lets the customer copy fit on one page.
- The unit column is kept, now padded apart from the value ("TYPICALUNIT" is fixed). The gradation table's first column is headed "Sieve".

**`tds-format.ts`** adds `department?` to `TdsRevision`.

**Outside `documents/`** (`docs-v2-config.patch`):
- `brand.config.ts`: `page.headerBandPt` 79 → 56, `headerBandContinuationPt` 40 → 36, body and data family Inter → Geist.
- `brand-defaults.json` regenerated to match.

**Harness** (`docs-v2-harness.patch`):
- The stand-in now records `Font.register`. It serves `/fonts/Geist-*` from `webfonts/Geist-Variable.woff2` and `/fonts/SourceSerif4*` from the variable roman, at the registered weights.
- It turns `fontFeatureSettings` into CSS.
- The standalone page registers fonts as `render.js` does. It adds `payment` and unit-note placeholders to the invoice fixture and a unit-note placeholder to the quote fixture, and it has three extra docs.

### Font files to add under `client/public/fonts`

react-pdf reads static TTF or WOFF files, not WOFF2 and not variable fonts. These files are needed:
- `Geist-Regular.ttf`, `Geist-Medium.ttf` and `Geist-SemiBold.ttf`, from vercel/geist-font `fonts/Geist/ttf`.
- `SourceSerif4Subhead-SemiBold.ttf`, from adobe-fonts/source-serif. This is the opsz-32 cut. A 24 pt title is 32 px, which is exactly what the browser's variable font picks, so the stand-in matches it.

**This change must ship with those files.** A face that 404s fails the render.

### Test expectations this change breaks

These results come from running every text assertion of `client/test/templates.test.jsx` against the v2 templates through the stand-in (`test-impact/`, run with `node run.mjs`, output in `test-impact/results.txt`): **35 of 90 old checks fail, and all 52 new v2 checks pass.**

**Wording or format now differs:**
- `the whole invoice reaches the page`:
  - `INVOICE`, `DESCRIPTION`, `GRADE`, `AMOUNT` (now sentence case)
  - `tons` (now "12 t")
  - `USD 250.00`, `USD 3,000.00`, `USD 300.00`, `USD 3,300.00` (now "$…")
  - `Remittance` (now "How to pay")
- `a brand version passed in is what renders`: `USD 3,300.00`.
- `freight and tax…`: `USD 1,200.00`.
- `a quote carries a validity period`: `QUOTATION`, `VALID UNTIL`, `2026-10-02` (now "2 Oct 2026").
- `a quote ends with an acceptance block`: `SIGNED FOR`, `MEKONG AQUA FEED JSC`, `DATE`, `NAME AND POSITION`, `PURCHASE ORDER NO.`
- `the commercial terms…`: `PAYMENT TERMS`, `LEAD TIME`, `DELIVERY`, `YOUR REFERENCE`, `ORIGIN SITE`.
- `optional commercial terms are omitted`: `VALID UNTIL`.
- `the acceptance block stays whole`: `SIGNED FOR`, `PURCHASE ORDER NO.`
- `a data sheet reports every analyte`: `TECHNICAL DATA SHEET`.
- `a continued table carries its header…`: counts `PROPERTY` (now "Property" and "Sieve").

**Now vacuous, so they pass but test nothing:** the negative checks on `CUSTOMER PO`, `ORIGIN SITE`, `LEAD TIME`, `DELIVERY` and `YOUR REFERENCE`, and "no Remittance" on the quote. They should check the sentence-case labels and "How to pay".

**Because `omitEmpty` now defaults to true** (the SHEET fixture has no analysis or gradation):
- `a data sheet reports every analyte` (labels and methods)
- `the section order…` (the Typical chemical analysis and Typical gradation headings)
- `a figure the lab has not given is stated` (it finds 1 "Not established", not ≥ 7)
- `the sheet carries the limitation`: its "Typical values from routine production testing" is the analysis section's note.

All of these pass with `omitEmpty={false}`, which is the right fixture for these tests.

**PDF-only checks, reasoned rather than run:**
- **Band test.** `612 ${headerBandPt} re` passes only if the config patch is applied (56), because the first band is 612 × 56.
- **`paints()` brand-version tests.** These should still pass: no raw ink is used anywhere, and in the stand-in markup the old ink is absent while the new one is present.
- **WinAnsi punctuation test.** Passes while the tests don't register fonts. If they do (recommended, via `registerBrandFonts(<absolute path to client/public/fonts>)`), text is written as CID glyph IDs and `inspect()`/`allText()` need a ToUnicode-aware extractor.
- **`countPages` (1 and 2).** Expected to hold, but it needs the real renderer to confirm.

**Server test** `server/test/documents.test.js`: line 77 expects `headerBandPt` 79 (now 56), and line 91 expects `type.body.family` 'Inter' (now 'Geist').

### Where the templates could not follow SPEC.md, or can't be proven here

- **Tabular figures.**
  - Geist's default digits are proportional: I measured a "1" at 38 and a "0" at 66 units per 100.
  - `fontFeatureSettings: ['tnum']` is a documented react-pdf style, but I could not confirm that the pinned 4.9.0 applies it.
  - If it doesn't, figures still right-align, but the digits won't line up column-wise.
- **Units.** What "t" means (metric or short ton) is still pending. `unitNote` prints whatever the data supplies. The fixtures carry `t = [metric ton (2,204.6 lb) or short ton — to be confirmed]`. The app's own data (the worker's invoice mapping, QuoteBuilder) sends none yet, so it prints nothing there.
- **"Cannot be issued without it."** The gate belongs in `InvoiceDocument.jsx`. The app agent is changing that file, so I only exported `paymentGaps()`. Two follow-ups:
  - disable "Issue invoice" while `paymentGaps()` is not empty;
  - decide where finance enters the bank details. The worker still sends `remittance: []` and no `payment`, so in-app previews show the bracketed placeholders.
- **Department on data sheets.** `TdsBuilder.jsx` should send `revision.department`.
- **The email half of "same helper as the email".** The documents use the app's `fmtDate`. The worker's emails still print ISO dates (`notify.js:280`), so that helper has to be ported to the server.
- **Page breaks.** The stand-in doesn't paginate. The repeating table header, the continuation band and the "never split" blocks are written the react-pdf way but are only visible in a real PDF.
- **Vector logo and white letterhead.** Not applicable yet, so the raster logo stays on the band.
- **`CaCO3` subscripts.** Still ASCII. The shared format feeds the website too, and `tds-format.ts` flags it as a later decision.

## 2. Static HTML mockups (`mocks/`)

The pages are self-contained: CSS is inlined from `mocks/src/v2.css`, and fonts and the logo load by relative path from `mocks/assets/`. They open straight from disk; Chromium loads the fonts over `file://`. Rebuild and re-shoot with `python3 mocks/src/build.py`.

Data is the seed as the API returns it to donald. The snapshots are in `design/data/*.json`. Lateness is computed with the app's own rules (`worker/src/services.js` `sampleFlags`) for 29 Sep, mid-morning in California.

- **a. `company-record.png` (1440×900) and `-full.png` — Western Landscape Supply.**
  - Main column, header: back link "Leads & customers · Sampling" (it keeps the list filter), serif name, Sampling badge, what they asked for, and one primary "New quote".
  - Main column, key facts: owner Andrew, website form, segment, USA — CA, website, score 60.
  - Main column, sections: Contacts & billing address (Tom Berg; no address on file), Samples (SMP-CA-STK-01-0003 — "Overdue · 2 days" in red because Donald approves it), then empty Quotes, Invoices and Documents.
  - 360 px side column: Next step (due Thu 1 Oct), Tasks (none), and Activity with a composer and the three real timeline entries.
- **b. `leads-phone.png`, plus `leads-phone-filters.png` (bottom sheet).**
  - Cards show the name, a stage badge, the next step, and owner · last activity.
  - Golden State's step is a day late but Andrew's, so it is amber, not red.
  - Filters sit in a bottom sheet using the page's real options. "Add a company" is a sticky button, and nothing scrolls sideways.
- **c. `dashboard.png` and `-full.png`.**
  - Quick actions sit in the header.
  - Setup banner: "Finish setup — 9 steps left".
  - Four KPIs: Open pipeline 3, Samples out 6 (4 overdue for him), Quotes waiting 0, Receivables $198,450 (INV-2026-0004 5 days overdue).
  - Needs you:
    - Late (5): pull 0004 at 7 days; chase INV-2026-0004 at 5 days; approve 0003 at 2 days; ship 0005 and approve 0007, both late since today.
    - Today (1): add your email.
    - This week: none.
  - Activity feed on the right. The charts are gone.
- **d. `new-quote.png` — full-page editor.**
  - The form is 560 px, with lines before terms. Grade shows "ARG-B" in full, quantity has a "t" suffix, and price a "$" prefix.
  - The preview on the right is sticky and is **the restyled Quote template's real output**: rendered through the harness (`?doc=quote-geo-draft`) and embedded as markup. It is not a redraw.
  - It uses the same draft as screen 16: GEO, 100 t ARG-B at $260.
- **e. `samples-phone.png`.**
  - Each card shows the company, the number in mono, the product, and the status badge with any lateness badge beside it.
  - The next step comes from the workflow: approve, pull and record the lot, attach the COA then ship, follow up, close with the outcome.
  - Donald's late steps are red; Andrew's follow-up is amber. Rejected and closed samples show the reason and the outcome.

### Interpretations, and what I didn't follow

- **"Show all N".** Not drawn: Donald has exactly 6 items, which is the maximum, so the link would not appear. "Add your email" is undated, so I filed it under Today.
- **Others' lateness.** The SPEC only says red is for late items that are yours. I used the warn tone for late items that belong to someone else.
- **Dashboard order.** The KPI strip sits above Needs you so that everything fits in 1440×900.
- **Global search.** Moved into the sidebar, so every page keeps the header / toolbar / content shape.
- **Record sub-lists.** Drawn as list rows rather than tables, because the main column is 752 px wide.
- **Sample status tones.** The SPEC doesn't list "approved" or "pulled"; I used ok and info.
- **Not mocked:** the record page's phone tabs, the "Discard changes?" dialog, and the builder's phone preview.

## 3. Specimen

`specimen.png` (1440 × 2757) comes from `specimen.html`. It shows:
- 14 colour tokens, each with swatch, hex, use, and contrast computed with the WCAG formula. All values match SPEC.md, for example ink 13.11, ink-3 5.18/5.00, border-strong 3.13, link 6.15/5.60.
- The five status tones and the chart series.
- The type scale, one line per step.
- The five badges.
- Primary, secondary, ghost and danger buttons, plus their states.
- An input with its label and hint.
- A table with two invoice rows and record numbers in mono.
- Sidebar navigation in its default, hover and active states.

The 8788 harness has been stopped; the command above restarts it.
