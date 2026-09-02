# AragoCor Minerals — Branded Document System
## Build spec for the Documents module (internal management system)

Version 0.1 — draft for review
Prepared 2 September 2026

---

## 1. What this module does

One place in the internal system where any AragoCor document is generated,
numbered, stored, and retrieved — with brand treatment applied automatically
rather than rebuilt by hand each time.

Three parts:

1. **Brand config** — a single stored record that defines logo, color, type,
   company block, and numbering rules.
2. **Template renderers** — one per document type, all consuming the same brand
   config and the same layout primitives.
3. **Document register + vault** — every generated file recorded and stored,
   linked back to the record it came from (sale, sample, customer, site).

Nothing in a template hardcodes a color, a font, or an address. Change the brand
config and every future document follows.

---

## 2. Brand layer

### 2.1 Palette

Consolidating on the aragocorminerals.com tokens as the master set. These become
the values in `brand_config`.

| Token | Hex | Role |
|---|---|---|
| `ink` | `#0E3540` | Primary. Header bands, headings, logo grounds, table header fills |
| `abyss` | `#0D141C` | Deepest ground. Footer bands, cover slides |
| `tide` | `#526A70` | Secondary text, sub-headings |
| `shore` | `#7C97A0` | Captions, hairline rules, table borders, disclaimers |
| `sand` | `#D7C59C` | Muted fills, section rules, callout backgrounds at low opacity |
| `bone` | `#F7F4ED` | Page ground for print and covers |
| `paper` | `#FFFFFF` | Body ground for data-dense pages (invoices, spec tables) |
| `aqua` | `#42A7B9` | **Controlled accent.** Links, data highlights, single-value emphasis |
| `leaf` | `#49613C` | **Controlled accent.** Agricultural / soil context only |

Rules to enforce in the primitives, not just in documentation:

- `aqua` and `leaf` are never page or slide backgrounds, never fill more than a
  rule, badge, or single figure.
- `aqua` and `leaf` never touch each other.
- Body copy is `ink` on `bone`/`paper`. Never `tide` or `shore` for body.
- Exactly one accent per page.

### 2.2 Palette reconciliation — decision needed

The PowerPoint decks built in August run a **different** palette: navy `0E2A47`,
teal `1B8A9C`, light teal `3FB6C4`, sand `D9C7A3`. Close enough to look
intentional in isolation, far enough apart to look sloppy when a deck and a
website PDF land in the same inbox — which is exactly what happened on the
Vietnam opportunity.

Recommendation: retire the deck palette, migrate the pptxgenjs generator onto
the tokens above (`0E3540` / `42A7B9` / `D7C59C`). One-time change to the color
constants at the top of the generator; no layout work.

### 2.3 Logo

Current asset: `aragocor-logo.png`, 398 × 94 px, transparent background,
photographic sky fill inside the letterforms, white outline, globe replacing the
"o" in Cor, "minerals" set below.

Two constraints follow from the asset itself, and both need addressing before
this module ships:

**It requires a dark ground.** White outline plus pale sky fill means the mark
disappears on `bone` or `paper`. Every document header must place the logo on an
`ink` or `abyss` band — this is a layout requirement, not a style choice.

**It is too low-resolution for print.** At 300 dpi, 398 px is 1.33 inches wide.
That is the absolute maximum print size before it softens. Cover pages and
letterheads will want more.

Assets to produce:

| Variant | Use | Status |
|---|---|---|
| Full color, transparent | Header bands, digital | Have — needs vector or ≥2400 px raster |
| Flat knockout, `bone` solid | Small sizes, single-color print, fax/scan, watermarks | Needed |
| Flat knockout, `ink` solid | The rare light-ground placement | Needed |
| Globe mark only | Favicon, slide corners, page-2+ headers, watermark | Needed |

Placement rules:

- Clear space on all sides = the cap height of the "A".
- Minimum width 1.25 in print / 140 px screen. Below that, drop to the globe
  mark — the "minerals" line breaks up first.
- Never recolored, outlined, rotated, or placed on a photograph without a scrim.

### 2.4 Typography

| Role | Face | Office fallback | Treatment |
|---|---|---|---|
| Headings | Serif, 600 | Georgia | Tracking −0.015em |
| Body | Sans | Calibri | 10.5 pt print, 1.45 line height |
| Eyebrow labels | Mono | Consolas | 8 pt, uppercase, 0.12em tracking, `shore` |
| Tabular data | Sans, tabular figures | Calibri | Right-aligned numerics |

Anything rendered to `.docx` or `.pptx` opens on machines you don't control —
specify the fallback stack explicitly in the generator rather than relying on
the primary face being installed.

---

## 3. Data model

```
brand_config
  id, version, effective_from, is_active
  logo_full_url, logo_knockout_url, logo_mark_url
  colors_json          -- the token table above
  type_json            -- face + fallback per role
  company_json         -- legal name, address, site code, phone, email, web
  legal_footer_text
  updated_by, updated_at

doc_templates
  id, doc_type, name, renderer   -- pdf | pptx | docx | xlsx
  id_prefix, id_format
  requires_approval, approval_tier
  is_active, version

documents
  id, doc_type, doc_number, title
  linked_type, linked_id         -- sale | sample | customer | site | none
  brand_version                  -- pinned at generation
  template_version
  status                         -- draft | pending_approval | issued | void
  file_key, file_format, file_size
  created_by, created_at, issued_at, voided_at, void_reason

document_revisions
  id, document_id, revision_no, file_key, note, created_by, created_at
```

`brand_version` pinned per document matters more than it looks: reissuing an
invoice from March 2027 should reproduce March 2027's letterhead, not the
current one.

### 3.1 Numbering

Format: `PREFIX-YYYY-NNNN`, sequence per type per year, allocated at issue (not
at draft) so drafts don't burn numbers.

| Type | Prefix | Example |
|---|---|---|
| Invoice | `INV` | `INV-2026-0041` |
| Quote / proforma | `QTE` | `QTE-2026-0112` |
| Purchase order | `PO` | `PO-2026-0087` |
| Sample dispatch | `SMP` | `SMP-2026-0233` |
| Technical data sheet | `TDS-OA` | `TDS-OA-001` (existing scheme, keep) |
| Presentation | `PRS` | `PRS-2026-0019` |
| Letter / memo | `LTR` | `LTR-2026-0056` |

Site-specific documents append the site code: `INV-2026-0041-CA-STK-01`. Keeps
the model transferable when the second site opens.

---

## 4. Layout primitives

Build these once; every template composes from them.

**`<DocHeader>`** — full-bleed `ink` band, 1.1 in tall. Logo left at 1.5 in wide,
vertically centered. Right side: mono eyebrow with document type, and document
number beneath in `shore`. Pages 2+ use a 0.55 in band with the globe mark only.

**`<DocFooter>`** — 0.5 in, hairline `sand` rule above. Left: legal footer text.
Center: `Page X of Y`. Right: document number. All 8 pt `shore`.

**`<CoverBand>`** — for presentations and one-pagers. Full-bleed `abyss` or
photograph with an `ink` diagonal scrim at 70%. Title bottom-left, never
centered.

**`<SpecTable>`** — `ink` header row with `bone` reversed type, hairline `shore`
row rules, no vertical borders, no zebra striping, tabular figures, units in a
separate right-aligned column.

**`<Callout>`** — `sand` at 25% ground, 3 px `aqua` left rule, `ink` type.

**`<SectionRule>`** — hairline `shore`, 24 px above / 16 px below.

Page geometry (Letter): 8.5 × 11 in, margins 0.75 in left/right, 0.5 in bottom,
header band flush to top edge.

Slide geometry: 13.33 × 7.5 in widescreen, plus the existing 4.5 × 8 in phone
layout — keep it, it earned its place on the Vietnam deck.

---

## 5. Document types — phase 1

| Type | Renderer | Data source | Approval |
|---|---|---|---|
| Invoice | PDF | Sales module — customer, line items, terms | Yes, existing tier matrix |
| Quote / proforma | PDF | Sales module | Yes above threshold |
| Purchase order | PDF | Operations / expense module | Yes, existing tier matrix |
| Letter / memo | DOCX + PDF | Free-form, brand block auto-filled | No |
| Technical data sheet | PDF | Resources library, TDS-OA-001 format | Yes — technical review |
| Sample dispatch + COA cover | PDF | Samples module | Per sample policy (≤50 lb standard grade auto) |
| Presentation | PPTX + PDF | Slide picker from a section library | No |
| Capability one-pager | PDF | Brand config + selected industry blocks | No |

The technical data sheet renderer should share its format definition with the
website resources library so a sheet published to aragocorminerals.com and one
attached to a quote are byte-for-byte the same document.

---

## 6. Rendering approach

Render client-side. Keeps you clear of Workers CPU limits and avoids a headless
browser dependency.

| Format | Library | Notes |
|---|---|---|
| PDF | `@react-pdf/renderer` | Register the font stack explicitly; embeds subsets |
| PPTX | `pptxgenjs` | Reuse the existing generator; swap in the token constants |
| DOCX | `docx` | For letters and memos where the recipient edits |
| XLSX | `exceljs` | Rate sheets, schedules — brand applied to header rows only |

Flow: user picks type → template pulls linked record + active brand config →
preview in-app → approve if required → issue (allocates number, writes to R2,
writes register row) → download or attach.

---

## 7. Permissions

- Draft any document: all system users.
- Issue invoices, quotes, POs: existing expense-approval tier matrix, unchanged.
- Technical data sheets: technical review before issue; these carry lab claims.
- Presentations and one-pagers: marketing role, no approval gate.
- Edit brand config: restricted to top-tier approvers. Every change writes a new
  `brand_config` version rather than overwriting.
- Void a document: issuer plus one approver, reason required. Documents are
  voided, never deleted — the register is the audit trail.

---

## 8. Build order

1. `brand_config` table, seed record, and the Settings → Brand screen.
2. Layout primitives + the PDF renderer.
3. Invoice and quote templates end to end, including numbering and the register.
4. R2 vault and the document browser (filter by type, customer, date, status).
5. Migrate the pptxgenjs deck generator onto the tokens; wire in as the
   presentation renderer.
6. Technical data sheet renderer, shared with the website resources library.
7. DOCX letter/memo, XLSX rate sheet.
8. Sample dispatch, once the Samples module lands.

---

## 9. Open items

1. **Logo files.** Vector (SVG or AI) is the real fix. Failing that, a ≥2400 px
   PNG plus the three flat variants. Everything in section 2.3 is blocked on
   this.
2. **Palette migration.** Confirm the decks move to the website tokens.
3. **Legal footer text.** Exact wording, and whether it differs for customer-
   facing versus internal documents.
4. **Company block.** Full legal entity name, registered address, and which
   contact details appear on customer-facing documents.
5. **Invoice terms.** Payment terms, remittance details, and tax treatment for
   export sales — the Vietnam opportunity makes this immediate.
6. **Aragosan.** Confirmed as out of scope — separate entity, separate brand,
   no shared templates.
