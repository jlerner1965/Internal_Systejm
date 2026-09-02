# Documents module — integration notes

Companion to [`document-system-spec.md`](document-system-spec.md) (the source
spec) and [`document-system-handoff.md`](document-system-handoff.md) (the build
brief). Both of those describe the module as designed. This file records how it
lands **in this repository**, where that differed from the brief, and what is
still open.

Status: **Task 1 complete** (migration, brand seed, loader) and **Task 3
complete** (invoice generation end to end). Task 2 (Settings → Brand screen),
Task 4 (register UI / vault) and Task 5 (quote template) not started.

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

**Three import specifiers were changed; nothing else.** The delivered files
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

Run the action with **`seed: skip`** (a data-preserving update). Empty
`patches/live.sql` in a follow-up commit once applied, per the convention in
`worker/DEPLOY.md`.

Both statements in the patch are idempotent; a re-run changes nothing.

Validated before proposing: a replica of the live database (schema at the
previous commit, plus users and invoices already carrying `INV-2026-…` numbers)
was upgraded with the generated `schema.sql` and then the patch. Existing rows
survived, the brand row seeded active, sequences primed past the highest
existing invoice, a second application changed nothing, the `brand_version`
foreign key held, and `PRAGMA integrity_check` returned `ok`.

---

## 3a. Task 3 — invoice generation end to end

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

## 4. Open questions

### The INV number space — needs a decision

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

### Document storage — R2 vs. the existing pattern

The brief says write PDFs to R2. There is **no R2 bucket** in `wrangler.toml`,
and the system's existing precedent runs the other way: attachments and sample
documents are stored as BLOBs in D1, deliberately — the comment in
`routes/attachments.js` says evidence should sit next to the record it supports
and inside D1's point-in-time recovery, and caps files at 850 KB.

**Built on the existing pattern for now**, because R2 needs a bucket
provisioned in the Cloudflare account and that is an operator step. Files go in
`document_files`, keyed by `documents.file_key` — the same indirection an R2
key would use, so moving over later means resolving that key against a bucket
instead of a table, with no change above it. A rendered one-page invoice is
about 4 KB, so the 850 KB cap is not close to binding; a presentation would be
a different matter, and that is when the R2 question becomes real.

Still worth deciding before Task 4 puts presentations in the vault.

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

## 5. Tests

`server/test/documents.test.js` — 28 tests covering the brand seed, the loader's
merge and fallback, version pinning, sequence priming, the register's guarantees
(no duplicate numbers, drafts carry none, statuses constrained, revisions keep
the original number), and allocation (consecutive per type and year, skipping
numbers Sales holds, site-scoped numbers not escaping their plain twin).

`server/test/invoice-documents.test.js` — 17 tests driving Task 3 over HTTP:
raise an invoice in Sales, map it, register it, walk the approval tier, issue,
download the stored bytes, reissue, void. The worker smoke test walks the same
flow against a D1 shim, so both backends are held to the same behaviour.

```bash
npm run generate --prefix server   # rebuild the derived artifacts
npm test --prefix server           # 62 tests: 17 samples + 28 documents + 17 invoice documents
npm test --prefix worker           # worker smoke test, documents flow included
```

Beyond the suites, the system was booted on a fresh database and exercised over
HTTP: every module endpoint returns 200 with seeded data, and the write path
(customer → order → confirm → invoice) works end to end. That run is what
surfaced the sequence-drift gap described above.
