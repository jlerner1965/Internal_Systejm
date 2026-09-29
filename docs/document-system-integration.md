# Documents module — integration notes

Companion to [`document-system-spec.md`](document-system-spec.md) (the source
spec) and [`document-system-handoff.md`](document-system-handoff.md) (the build
brief). Both of those describe the module as designed. This file records how it
lands **in this repository**, where that differed from the brief, and what is
still open.

Status: **all five tasks complete**, plus the technical data sheet — migration
and brand seed, the Settings → Brand screen, invoice generation end to end, the
register with its assets vault, quotes with convert-to-invoice, and the TDS
renderer sharing its format with the website resources library.

---

## 1. Where the foundation files went

The brief lists four files as "already in place" at `src/brand/` and
`src/documents/`. They were not in the repository — they arrived as uploads, and
this repo has no top-level `src/`. They are committed **byte-for-byte as
delivered**, under the part of the tree that owns them:

| Brief | This repo |
|---|---|
| `src/brand/brand.config.ts` | `client/src/brand/brand.config.ts` |
| `src/documents/primitives.tsx` | `client/src/documents/primitives.tsx` |
| `src/documents/templates/Invoice.tsx` | `client/src/documents/templates/Invoice.tsx` |
| `src/documents/numbering.ts` | `client/src/documents/numbering.ts` |
| `docs/document-system-spec.md` | same |

They sit in `client/` because rendering is client-side (spec §6) — that is where
`@react-pdf/renderer` runs and where the templates are consumed.

**`brand.config.ts` and `numbering.ts` are still byte-for-byte as delivered.**
`primitives.tsx` and `Invoice.tsx` were restructured to take the brand through
context — agreed explicitly, because without it a saved brand version never
reaches a rendered document (see §4). Their layout, styling and output are
unchanged.

Before that, three import specifiers had to be corrected. The delivered files
import each other as if all four lived in one directory (`./primitives`,
`./brand.config`), which contradicts the paths the brief itself gives — a
`templates/` subdirectory and a separate `brand/`. As written they do not
resolve and the client will not build. Keeping the brief's structure, the fixes
were:

| File | Was | Now |
|---|---|---|
| `documents/primitives.tsx` | `./brand.config` | `../brand/brand.config` |
| `documents/templates/Invoice.tsx` | `./primitives` | `../primitives` |
| `documents/templates/Invoice.tsx` | `./brand.config` | `../../brand/brand.config` |

`diff` against the uploads shows those three lines and nothing else. The
alternative — flattening all four into one directory — needs no edit but buries
the brand config among the templates and still contradicts the brief, which puts
Task 5's `Quote.tsx` in `templates/`.

### TypeScript in a JavaScript codebase

The repo is plain JavaScript throughout (`server/` CommonJS, `worker/` ESM,
`client/` JSX) with no TypeScript tooling. The delivered files are `.ts`/`.tsx`.

Vite compiles TSX natively through esbuild, so the templates will build once
`@react-pdf/renderer` is installed — no new build tooling required, and no
rewrite. Types are stripped, not checked; adding `tsc` for real type checking is
a separate call to make if you want it.

---

## 2. What Task 1 actually built

### The schema (`server/src/schema.js`)

`server/src/schema.js` is this system's canonical schema: the Express server
applies it on boot, and `worker/scripts/make-seed-sql.js` generates the D1
`schema.sql` from it. The four documents tables were added there, so both
deployments get them from one definition.

**The delivered `SCHEMA` in `numbering.ts` was adapted to house style rather
than run verbatim.** The behaviour it protects is unchanged — allocate at issue,
void never delete, pin `brand_version`. What changed is storage convention:

| `numbering.ts` | Here | Why |
|---|---|---|
| `documents.id TEXT PRIMARY KEY` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Every one of the 26 existing tables uses integer keys |
| `created_by TEXT` | `INTEGER NOT NULL REFERENCES users(id)` | The register has to show who created a row; text ids cannot join to `users` |
| no `CHECK` on `doc_type` / `status` | `CHECK` constraints | The repo constrains every status column at the database |
| no `doc_templates` table | not added | Not in the delivered `SCHEMA`; `template_version` on `documents` covers phase 1 |

Additions beyond the delivered schema, each load-bearing:

- **`brand_config.legal_footer_internal`** — the config carries two footer
  variants and Task 2 has to display both.
- **`documents.voided_by`** — voiding needs "issuer plus one approver" (spec §7);
  recording only the reason loses half of that.
- **`documents.site_code`** — site-scoped numbers append it (spec §3.1), and the
  system is built to stay transferable to a second site.
- **`idx_brand_config_active`**, a partial unique index on `is_active = 1` —
  makes "exactly one active version" a database guarantee rather than a
  convention Task 2 has to remember. Note the consequence: activating a new
  version must deactivate the old one **first**.

### Brand values: one source, no transcription

`brand.config.ts` is TypeScript in `client/`. The Express server is CommonJS and
its Docker image never copies client source, so it cannot import that file at
runtime.

Rather than retyping the palette into JavaScript (which drifts), a generator
reads the config and writes a committed artifact:

```
client/src/brand/brand.config.ts     ->  server/src/brand-defaults.json  ->  {server,worker}/src/brand.js
client/src/documents/numbering.ts    ->  server/src/doc-numbering.json   ->  {server,worker}/src/doc-numbering.js
                                     ^                                   ^
                    the only place these are authored          generated, committed, read at runtime
```

`npm run generate --prefix server` rebuilds both. `npm test` runs the same
script in `--check` mode, so editing either source without regenerating fails
the build instead of quietly shipping stale letterhead or a stale prefix table.
Only the generator parses TypeScript, so the server's Node ≥ 22.5 floor is
unchanged (the check itself needs ≥ 22.18 and skips politely below that).

### The loader (`server/src/brand.js`, `worker/src/brand.js`)

`loadActiveBrand()` returns the active row; `loadBrandVersion(n)` pins a version
so a reissue reproduces its own letterhead. Both fall back to the static config
when the table is empty, and report which they used via `source: 'db' | 'defaults'`.

The row is **merged over** the defaults rather than replacing them:

- Page geometry and the logo size cap stay in code. The 1.2 in raster cap is a
  property of the asset (spec §2.3), not a field for whoever edits the brand;
  margins are not a brand-screen decision either.
- A column added later reads through to its default instead of arriving as
  `undefined` in a template that already shipped.

---

## 3. Applying the migration to D1

Nothing has been run against D1. When you are ready:

1. The **tables** ship with `schema.sql`, which the Deploy to Cloudflare action
   regenerates and applies (`CREATE TABLE IF NOT EXISTS` throughout — existing
   rows are untouched).
2. The **data** — brand config v1 and the sequence priming — is in
   `worker/patches/live.sql`, applied by the same run.

**One run does it all.** The documents module has never shipped to production, so
a single Deploy to Cloudflare pass creates every table — including
`document_files`, the vault index — from `schema.sql`, then applies the data
patch. Verified against a replica of the live database: before the run neither
the module nor the index exists; after it, all six tables are present, the brand
row is seeded active, the invoice sequence is primed past `INV-2026-0041`, the
existing invoices and users are untouched, `integrity_check` returns `ok`, and a
second run changes nothing.

**Create the R2 bucket first** — `wrangler r2 bucket create aragocor-documents`
— or the migration lands and uploads fail until it exists.

Run the action with **`seed: skip`** (a data-preserving update). Empty
`patches/live.sql` in a follow-up commit once applied, per the convention in
`worker/DEPLOY.md`.

*Historical note (29 Sep 2026): this shipped on 2 Sep 2026 in deploy runs 26
and 27. Since then the pipeline has changed: deploys run from `main` by
themselves with no inputs, `patches/live.sql` is gone, and a change to an
existing table is a file in `worker/migrations/`. See `worker/DEPLOY.md`.*

Both statements in the patch are idempotent; a re-run changes nothing.

Validated before proposing: a replica of the live database (schema at the
previous commit, plus users and invoices already carrying `INV-2026-…` numbers)
was upgraded with the generated `schema.sql` and then the patch. Existing rows
survived, the brand row seeded active, sequences primed past the highest
existing invoice, a second application changed nothing, the `brand_version`
foreign key held, and `PRAGMA integrity_check` returned `ok`.

---

## 4. Task 2 — Settings → Brand

`GET /api/brand` returns the active config, the editable field list, and the
version history with a document count per version — a version with documents
behind it can never be tidied away. Everyone can read it: the brand is what
everyone's documents will look like, so it sits in the sidebar's **Settings**
group, which everyone can open (only Users & Access in it is admin-only).

`POST /api/brand` is restricted to the top approval tier (admin — a manager
approves expenses but does not set the brand, spec §7). It **writes a new row
and flips `is_active`**, never an UPDATE in place, because documents point at
the version they were generated under. On D1 the deactivate and the insert go in
one `batch()`, in that order — `idx_brand_config_active` permits only one active
row, so the order is not optional.

The patch merges over the current active config, so the screen sends only what
changed. `POST /api/brand/versions/:v/restore` makes an earlier version active
again as a *new* version, so the history reads forwards.

Refused rather than stored: a colour that is not 6-digit hex, a token or company
field that is not part of the brand, an empty legal name or footer, and anything
outside the editable set — `page` geometry and the logo cap included, since the
1.2 in cap is a property of the asset (spec §2.3) and margins are a layout
decision.

The screen shows swatches with token, hex and the role each one plays, with
`aqua` and `leaf` marked as controlled accents; the type roles with their PDF
and Office fallbacks; the logo previewed **on an ink ground**, because the mark
has a white outline and a pale sky fill and previewing it on white would be a
lie; the size cap and the two missing variants; the company block; both footer
variants, marked as drafts awaiting approval; and the version history.

### The templates now follow the version — closed

Saved versions used to stop at the API: `primitives.tsx` imported
`brand.config.ts` directly and built its `StyleSheet` at module load, so a
palette change reached the loader and the screen but not a rendered PDF. That is
now closed, on the decision to restructure the file.

`primitives.tsx` and `Invoice.tsx` take the brand through a React context that
`BrandedDocument` provides, defaulting to the static config when none is passed
— which is what a template rendered outside the app still gets. React context
works inside react-pdf's reconciler (verified both above and inside `<Document>`
before committing to the design), so no module-level mutable state was needed.
Styles are memoized per brand object in a `WeakMap`, not rebuilt per component.

The client passes the version the document is pinned to: the active brand while
it is a draft, and its own `brand_version` once registered. A reissue therefore
reproduces the letterhead of its own date, which is what `brand_version` was
recorded for in the first place.

One incidental improvement: the callout ground was a hardcoded `#F4EFE3`
labelled "sand @ ~25%". It is now computed as `sand` tinted onto white at 27.5%,
which reproduces that exact hex from the current token and follows the palette
if `sand` changes.

`client/test/templates.test.jsx` guards it — 8 checks that render real PDFs and
read the bytes back, including one that fails if the brand stops reaching the
page (verified by removing the prop). The client had no test surface before;
`npm test --prefix client` is new.

---

## 5. Task 3 — invoice generation end to end

The flow, and where each part lives:

1. **Generate** — a Generate button on each row of the Invoices page opens the
   document modal (`client/src/components/InvoiceDocument.jsx`).
2. **Map** — `GET /api/documents/invoice-data/:invoiceId` returns the Sales
   record shaped as `Invoice.tsx`'s `InvoiceData`: customer and ship-to,
   line items with their grade codes and units, quantities, computed line
   totals, subtotal, and terms derived from the issue and due dates. Line totals
   are computed server-side so the figures on the PDF are the figures in the
   database.
3. **Preview** — the template renders in the browser and shows in an iframe.
   Nothing is stored yet, and no number has been taken.
4. **Register** — Generate document writes a `draft` row, pinning
   `brand_version`. Drafts carry no number (spec §3.1).
5. **Approve** — the tier comes from `approvalRequirement()`, the same policy §4
   matrix the expense module uses, applied to the invoice total. No
   self-approval, one vote per approver, a rejection needs an explanation and
   returns the document to draft with the vote kept in its history.
6. **Issue** — re-renders the same element, uploads it as base64, stores it, and
   marks the document issued with the invoice's number. Refused if the tier is
   not satisfied.
7. **Download / reissue / void** — from the register. A reissue keeps the
   original number and records a revision; a void needs a reason and never
   deletes.

### Two things Task 2 will need to finish

**The templates read the static brand config, not the active row.**
`primitives.tsx` and `Invoice.tsx` import `brand.config.ts` directly. Documents
correctly pin and record `brand_version`, and the loader serves the right
version to the API — but the renderer itself does not consume it. Today the two
agree exactly (the seeded row *is* the static config), so output is correct.
The moment someone saves a new version from the Brand screen, documents would
keep rendering the old values. Closing that means `primitives.tsx` taking the
brand as a prop or context instead of a static import — a change to a delivered
file, so it is flagged here rather than made.

**Fonts are not registered.** `registerBrandFonts()` points at `/fonts/*.ttf`,
which this deployment does not serve; react-pdf fetches font files lazily, so
registering faces that 404 fails the render rather than falling back. Nothing
calls it, and the templates use the PDF base-14 faces their stylesheet already
names. Rendering verified end to end: header band `#0E3540` at the configured
79 pt, Letter geometry, both line items with grades and units, totals, the legal
footer and `Page X of Y` — em-dashes and middle dots included.

The logo is served from `client/public/brand/aragocor-logo.png`, the path
`brand.config.ts` already specifies, so no edit was needed there.

`@react-pdf/renderer` (~1.2 MB) is loaded lazily: the main bundle stays at
~327 KB and the PDF machinery only downloads when someone opens the modal.

---

## 6. Task 4 — the register and the assets vault

`GET /api/documents` filters on type, status, customer, date range and a free
search over number, title and customer name. Filters combine.

Two things the query does that the UI would otherwise need six endpoints for:

- **It resolves the customer.** A document reaches its customer by a different
  road depending on what it links to — an invoice and an order carry a
  `customer_id`, so does a sample, and a customer document *is* the customer —
  so the joins are done once in `LIST_SQL` and coalesced.
- **It resolves the source.** The invoice number, order number, sample number
  or expense number of the record the document came from, so a row can point
  back at where it started.

Dates filter on `COALESCE(issued_at, created_at)`: for an issued document the
issue date is what anyone will look for, not the day the draft was opened.

### The vault

`POST /api/documents/upload` files something this system did not generate — a
lab COA, the OMRI listing, a signed contract — into the same register, in one
step. It lands `issued` and **unnumbered**: nothing was drafted or approved, and
the sequences belong to documents AragoCor produced. It can still be voided,
because the register is the audit trail either way.

Uploads accept images as well as the generated formats — a COA or a signed
contract arrives as a scan as often as a PDF — and the browser downscales photos
before upload using the same `prepareFile` the attachments already use. The two
format sets are kept apart: a *generated* document may not claim to be a JPEG.

### The page

Browsable list with the filter bar, and per row: view, download, and — for
managers — void. A voided row keeps its number, dims, and strikes through the
number so it cannot be mistaken for a live document.

The detail view leads with the record — type, status, brand version, who created
it, size — then the approval history, then the revisions, and only then the file
itself. That order is deliberate: the file is one click from being downloaded,
whereas the approval trail and the revision history are the reasons to open the
register at all.

**There is no delete action, because there is no delete route.** A test asserts
that `DELETE /api/documents/:id` does not exist and the row survives.

---

## 7. Task 5 — quotes

### Where a quote's content lives, and why

A quote has no record behind it in Sales, and adding `quotes` / `quote_items`
tables would have invented a Sales module the spec never asks for — §5 files
quotes under Documents. A quote also *is* nothing in ledger terms: it commits to
no money, moves no stock, takes no payment and has no receivable.

So the quote's content lives on the document itself, in `documents.payload_json`
— customer, validity, line items, totals. That is what makes "convert to
invoice" possible at all: the lines are read back from the document rather than
scraped out of a rendered PDF. `documents.source_document_id` links a converted
invoice back to the quote it came from, and the register surfaces the link both
ways.

An invoice document needs none of this; its figures live in `invoices` and are
read from there. If a real quotes table is ever wanted, the payload is the thing
to migrate out of, and nothing above it changes.

### The template

`Quote.tsx` shares the shell, palette, type and brand context with the invoice.
The differences are what a quote *is* rather than styling: a **validity period**
instead of a due date (a quote expires, it does not fall due), **no remittance
block** because nothing is owed yet, and an **acceptance block** — two ruled
rows for signature, date, name and position, and the customer's own PO number.

The acceptance section moves as one block and is the last thing on the page. An
earlier draft let a trailing contact line orphan onto page 2 behind the
signature; the contact line now sits above the acceptance, so a short quote fits
on one page and a long one puts a complete signature page second, which is how
commercial quotes lay out anyway. Verified at one, four and eighteen line items.

### Conversion

`POST /api/documents/:id/convert` raises a real `invoices` row with its own
number from the Sales module — so payments and receivables behave exactly as
they do for any other invoice — carries the lines across (catalogue links
included), and drafts the invoice document against it, linked back to the quote.
The quote is left exactly as it was: it was sent to a customer.

Refused: converting a draft (a customer cannot accept one), converting anything
that is not a quote, converting twice, a quote with no lines, and a quote whose
customer no longer exists. A conversion that fails part-way leaves no half-made
invoice — asserted.

Voiding a conversion frees the quote to be converted again, which matters when
one was raised against the wrong entity.

### Two gaps the browser found

Driving the flow rather than only testing the API surfaced two things the API
tests could not:

- **An approver could not approve from the register.** The detail view showed
  the approval history but offered no action, so approvals only worked inside
  the modal whoever drafted the document happened to still have open. The
  register detail now carries Approve and Reject, gated the same way the server
  gates them.
- **An issued-but-unapproved quote had no way to be issued.** Issuing renders
  the PDF, which happens in the builder. The builder now reopens a registered
  quote from its stored payload — and renders against the brand version the
  document is pinned to.

---

## 8. Technical data sheets

### The numbering conflict, and which side won

Spec §3.1 lists the sheet number as `TDS-OA-001` and marks it **"existing
scheme, keep"**. The delivered `formatDocNumber()` applies the generic
`PREFIX-YYYY-NNNN` shape to every type and would have produced
`TDS-OA-2026-0001`.

The spec wins: sheets under the existing scheme are already published, and a
data sheet is a long-lived reference document — it is revised, not reissued
annually — so a year in the number would be wrong as well as inconsistent.
`numbering.ts` is left as delivered; the divergence lives in `doc-numbering.js`
as an explicit `UNSCOPED_BY_YEAR` entry, and the sequence is stored against
year 0 so the run never restarts.

### The format, shared with the website

Spec §5 asks that the renderer "share its format definition with the website
resources library so a sheet published to aragocorminerals.com and one attached
to a quote are byte-for-byte the same document."

That only works if the format is **data**, not markup. `tds-format.ts` holds the
section order, the analytes, their units and their test methods as plain
serialisable values — no JSX. `make-defaults.js` emits it to
`server/src/tds-format.json`, and `GET /api/documents/tds-format` serves it, so
the website can build its resources library from the same artifact rather than
from a description of one. Both backends serve it and the smoke test asserts it
matches what the renderer reads.

The renderer, the builder form and the served format all read that one file: the
template walks `TDS_SECTIONS` for its headings and order, and the builder
generates its inputs from the same rows. Adding an analyte is a one-file change
that reaches all three.

### What the sheet does NOT contain

**No measured values, anywhere in this work.** A technical data sheet is a lab
claim (spec §7 — technical review before issue, "these carry lab claims"), and a
plausible-looking CaCO3 percentage invented here would be indistinguishable from
a real one on a customer's desk. The format defines *which* analytes are
reported and *how* they are measured; the figures are typed in by whoever holds
the result.

Consequently a gap is stated rather than left blank: an unreported figure prints
**"Not established"**, and its unit is suppressed, because a unit with no value
implies a measurement. Compliance positions carry an explicit state — Held,
Application filed, Not applicable, Not established — so a filed OMRI application
cannot read as a granted listing.

The only prose the sheet asserts is the standard limitation that typical values
are not a specification. That is what makes the numbers above it honest; it is
not payment or liability copy, which remains unapproved (spec §9).

### Two rendering defects the sheet surfaced

- **Unicode subscripts do not survive.** The PDF base-14 faces encode WinAnsi,
  which has no U+2080–2089, so `CaCO₃` reached the page as `CaCO?`. Formulae are
  written with ASCII digits — `CaCO3` — which is also how a plain-text sheet is
  normally set. Worth revisiting if real font files are ever served (§9 item 1).
  For the record, `−` (U+2212, true minus) corrupts the same way; `–`, `—`, `·`,
  `µ`, `²` and `³` are all fine.
- **Hyphenation broke chemical names.** react-pdf hyphenates by default, which
  turned "polymorph" into "poly-morph". Nothing here is set justified, so
  hyphenation bought no evenness and cost precision; it is now disabled for
  every template.

A property table that runs past the page break carries its header with it, so a
continued table is never a set of unlabelled columns.

---

## 9. Verified on D1

The flow was run end to end against a real D1 database in `workerd`
(`wrangler dev --local`) rather than the hand-written node:sqlite shim the smoke
test uses. `schema.sql` and the demo seed applied cleanly, and one invoice went
the whole way:

| Step | Result |
|---|---|
| `GET /documents/invoice-data/1` | mapped `INV-2026-0001`, GEO, 1,500 tons ARG-B @ 240, Net 30 |
| Draft registered | no number, `brand_version` 1 pinned |
| Issue before approval | refused — needs 3 approvals, 2 executive ($360,000 is the capital tier) |
| Self-approval by the creator | refused (policy §4) |
| donald + nick + amit | satisfied: 3 of 3, 2 of 2 executive |
| Issue | `INV-2026-0001`, `documents/1/v1.pdf`, 3,916 bytes |
| Download | byte-identical to the PDF that was rendered |

The PDF was rendered from the live D1 data through the real template, not a
stand-in: header band `#0E3540` at 79 pt on Letter, the GEO line with its grade
and unit, `USD 360,000.00`, legal footer and `Page 1 of 1`.

**This run found a bug that no amount of SQLite testing would have.** D1 hands
BLOB columns back as a plain array of byte values, where `node:sqlite` returns a
Buffer. Passing that array to `new Response()` stringifies it, so a stored file
downloads as the ASCII text `37,80,68,...` — the 3,916-byte invoice came back as
13,474 bytes of digits and commas.

The same line was already in two routes that predate this module:

- `routes/attachments.js` — expense receipts (policy §5 evidence) and invoice
  attachments;
- `routes/samples.js` — sample COAs, spec sheets and SDS.

Both were verified broken the same way (a 51-byte PNG came back as 131 bytes
with a different checksum) and both are fixed. The Express deployment was never
affected — it wraps reads in `Buffer.from()`, which handles either shape.

All three now go through `blobBytes()` in `db.js`. The smoke test's D1 shim was
changed to return BLOBs as number arrays like the real thing, so the gap that
hid this is closed, and byte-identity assertions on the invoice PDF and the
sample COA both fail if the normalization is removed — checked by removing it.

### What has still not been run against the live database

Nothing has touched the production D1. This session has no Cloudflare
credentials and `wrangler login` needs a browser, so the check above used a
local D1 in workerd. Same engine, same bindings, same BLOB behaviour — but the
live migration still has to be applied by someone who can authenticate:

```bash
cd worker
export CLOUDFLARE_API_TOKEN=...
npx wrangler d1 execute aragocor --remote -y --file schema.sql
npx wrangler d1 execute aragocor --remote -y --file patches/live.sql
```

or the **Deploy to Cloudflare** action with `seed: skip`, which does both.
*(Historical: since 29 Sep 2026 the action has no inputs and `patches/live.sql`
no longer exists; the mechanism is `worker/migrations/`, see `worker/DEPLOY.md`.)*

---

## 10. Decisions taken, and what is still open

### The INV number space — settled

The Sales module has been minting `INV-YYYY-NNNN` into `invoices.invoice_number`
since long before this module existed (`nextDocNumber` in `services.js`). The
document register's invoice numbering produces **the same format from a separate
counter**. Left alone, both would eventually hand out `INV-2026-0042`.

**Made safe, but not resolved.** Two things stand between the two counters:

1. `doc_sequences` is primed past every number Sales has already used — on both
   backends, and again after any seed. This is a snapshot taken at boot.
2. Allocation itself skips any number already taken, checked at the moment of
   issue against both `documents.doc_number` and `invoices.invoice_number`
   (`allocateDocNumber`, in `doc-numbering.js` on both backends).

The second is the one that actually holds. Priming alone is not enough: Sales
keeps issuing invoices while the process runs, so the primed sequence drifts
behind it within minutes of a restart. That was caught by running the system
rather than by reading it — a fresh boot primed the sequence to 0006, Sales
issued `INV-2026-0006` through the normal order-to-invoice flow, and the
register would have handed out the same number. The allocator now skips it.

The base number is what gets compared, so `INV-2026-0006-CA-STK-01` and
`INV-2026-0006` cannot both exist — they are both the sixth invoice of 2026.

**Decided (2026-09-02): option 1.** An invoice document carries its invoice
record's number. `numberFor()` in `documents.js` reads `invoice_number` from the
linked invoice and allocates nothing; an invoice document that is not linked to
an invoice cannot be issued at all. Every other type allocates from the
register's own sequence, and the collision guard in `allocateDocNumber` stays as
a belt-and-braces measure.

The options that were on the table:

1. **An invoice PDF carries its invoice record's existing number.** The register
   links to the `invoices` row and reuses `invoice_number`; `issueDocument()`
   allocates nothing for this type. One number per invoice, which is what a
   customer and an auditor both expect.
2. **The register allocates its own number**, and an invoice ends up with two
   identifiers.
3. **Sales stops numbering and defers to the register** — the largest change,
   and it touches issued financial records.

Option 1 is what was chosen: one number per invoice, which is what a customer
and an auditor both expect.

### Document storage — settled: R2

**Decided: bytes in R2, index in D1.** Nothing binary goes in the database.

`document_files` is the index, one row per version: `r2_key`, the original
`filename` (which is not the key), `content_type`, `size`, `uploaded_by`,
`uploaded_at`, `version`, and a `note`. `documents.file_key` points at the
current version; the rest are the history.

The Express deployment has no R2, so `vault-store.js` exists twice behind one
interface — R2 on Cloudflare, the persistent data volume (the Render disk, the
Docker `/data` mount) on Express. Same keys, same calls; only where the bytes
land differs, which is what keeping the index separate buys.

Keys are never reused. A new version gets its own object, so a link to version 2
still returns version 2 after version 3 lands, and a superseded file stays
downloadable rather than being overwritten.

Two consequences worth stating:

- **The 850 KB cap is gone.** It was a D1 row limit. What remains is the
  transport — base64 in a JSON body, which inflates by a third and is held in
  memory at both ends — so the limit is now 25 MB, which covers a deck. A
  presigned upload straight to the bucket is the right answer above that, and
  `decodeFile` is where it would go.
- **The bucket must exist before the migration lands.** Without it every other
  module keeps working and only document storage fails, with a 503 naming the
  missing binding and the command to create it — checked, not assumed.

The write order is bytes first, then the index row. An object with no index row
is unreferenced clutter; an index row with no object is a broken download, which
is worse. A read that finds the index but not the object returns 404 rather than
an empty file.

Attachments and sample documents are untouched and remain D1 blobs: they are
small evidence photos and COAs sitting next to the record they support, and
moving them was not part of this decision.

### Smaller items

- **Capability one-pager** is in spec §5 but has no prefix in `numbering.ts`, so
  it is not in the `doc_type` CHECK. It needs a prefix before it can be built.
- **`uploaded`** is in the CHECK, per Task 4 (the assets vault). It carries no
  document number.
- **`linked_type`** accepts `sale`, `invoice`, `sample`, `customer`, `site`,
  `expense`. The spec lists the first four; `invoice` and `expense` are here
  because this repo's invoice PDFs and purchase orders point at those tables.
- Items 1–6 in spec §9 (logo files, palette migration, legal footer wording,
  company block, invoice terms) are unchanged and still open. The legal footer
  in the config remains a placeholder awaiting approval, and no customer-facing
  legal or payment-terms copy has been written.

---

## 11. Tests

`server/test/documents.test.js` — 28 tests covering the brand seed, the loader's
merge and fallback, version pinning, sequence priming, the register's guarantees
(no duplicate numbers, drafts carry none, statuses constrained, revisions keep
the original number), and allocation (consecutive per type and year, skipping
numbers Sales holds, site-scoped numbers not escaping their plain twin).

`server/test/invoice-documents.test.js` — 17 tests driving Task 3 over HTTP:
raise an invoice in Sales, map it, register it, walk the approval tier, issue,
download the stored bytes, reissue, void. The worker smoke test walks the same
flow against a D1 shim, so both backends are held to the same behaviour.

`server/test/document-register.test.js` — 16 tests on browsing and the row
actions: the customer and source resolve through each link type, filters combine,
search matches number/title/customer, an uploaded file is a register row that
carries no number and returns its bytes unchanged, a reissue keeps the number, a
void needs a reason and leaves the row browsable, and there is no delete.

`server/test/brand-screen.test.js` — 15 tests on the versioning rules: a save
writes a new version and leaves the old one byte-identical, exactly one version
is active, a document's pin does not move when the brand changes, validation
refuses bad input, and only admins may edit.

```bash
npm run generate --prefix server   # rebuild the derived artifacts
npm test --prefix server           # 131 tests: 17 samples + 28 documents + 17 invoice documents
                                   #            + 15 brand screen + 16 register + 14 quotes
                                   #            + 11 technical data sheets + 13 vault
npm test --prefix client           # 23 template checks — renders real PDFs
npm test --prefix worker           # worker smoke test, documents + brand flows included
```

Beyond the suites, the system was booted on a fresh database and exercised over
HTTP: every module endpoint returns 200 with seeded data, and the write path
(customer → order → confirm → invoice) works end to end. That run is what
surfaced the sequence-drift gap described above.
