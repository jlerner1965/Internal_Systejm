# Claude Code handoff — Documents module

Paste this as your opening message in Claude Code, from the repo root of the
AragoCor internal management system.

---

We're adding a Documents module to this system. Four files are already in place
and are the foundation — read them first, don't rewrite them:

- `src/brand/brand.config.ts` — brand tokens, company block, logo constraints.
  Single source of truth. No template may hardcode a color, face, or address.
- `src/documents/primitives.tsx` — shared react-pdf layout components.
- `src/documents/templates/Invoice.tsx` — the first working template.
- `src/documents/numbering.ts` — register schema and the issue transaction.

Full reasoning is in `docs/document-system-spec.md`. Read that before starting.

## Constraints that are not negotiable

1. **The logo needs a dark ground.** The asset has a white outline and a pale
   photographic fill — it is illegible on light backgrounds. Every document
   header is a filled ink band. This is structural, not stylistic.
2. **The logo is capped at 1.2in.** It is 398px wide with a hard-thresholded
   alpha channel; it stair-steps above that size. Anything larger uses
   `WordmarkLockup` from primitives instead. Do not scale the raster past the
   cap to "make it work".
3. **`aqua` and `leaf` are controlled accents.** Never page grounds, never more
   than a rule, badge, or single figure, never adjacent to each other, one
   accent per page. Body copy is `ink` on `bone`/`paper` — never `tide`, never
   `shore`.
4. **Numbers allocate at issue, not at draft.** Already implemented in
   `numbering.ts`. Don't move it earlier in the flow.
5. **Documents are voided, never deleted.** The register is the audit trail.
6. **Every document pins `brand_version` at generation.** A reissue must
   reproduce the letterhead of its own date, not today's.

## Task 1 — migration and brand config

Run the `SCHEMA` export in `numbering.ts` as a migration against both the local
SQLite dev DB and D1. Seed `brand_config` version 1 from the values in
`brand.config.ts`, `is_active = 1`.

Add a loader that reads the active `brand_config` row and falls back to the
static export if the table is empty, so the module works before the seed lands.

## Task 2 — Settings → Brand screen

Read-mostly at first. Displays the active config: color swatches with tokens and
hex, type roles, logo variants with the size cap shown, company block, both
legal footer variants. Editable only by the top approval tier.

Saving writes a NEW `brand_config` row with an incremented version and flips
`is_active` — never an UPDATE in place. Existing documents keep pointing at the
version they were generated under.

## Task 3 — invoice generation end to end

Wire `Invoice.tsx` to the Sales module:

- "Generate invoice" action on a sale record
- Maps the sale's customer, line items, grades, and quantities into `InvoiceData`
- Preview in-app before issue
- Route through the existing expense-approval tier matrix — same approver logic
  already enforced for expenses, don't build a parallel one
- On approval, call `issueDocument()`, write the PDF to R2, insert the register
  row
- Download and attach-to-email from the register

Render client-side. Do not add a headless browser — we're on Workers.

## Task 4 — document register UI

Browsable list: filter by type, customer, date range, status. Row actions —
view, download, void (reason required), reissue. Reissue creates a
`document_revisions` row, keeps the original number, does not allocate a new one.

This is also the assets vault. Allow uploading non-generated files (lab COAs,
OMRI listing, signed contracts) into the same register with
`doc_type = 'uploaded'` so there's one place to look for any AragoCor document.

## Task 5 — quote template

`src/documents/templates/Quote.tsx`. Shares nearly everything with the invoice.
Differences: validity period instead of a due date, no remittance block, an
acceptance signature block at the foot, and a "convert to invoice" action that
carries the line items across and links the two register rows.

## Stop and ask me before

- Changing anything in `brand.config.ts` — that's a brand decision, not a code
  decision
- Adding a document type not listed in the spec
- Adding a rendering dependency beyond `@react-pdf/renderer`, `pptxgenjs`,
  `docx`, `exceljs`
- Writing any customer-facing legal or payment-terms copy — the legal footer in
  the config is a placeholder awaiting approval

Start with Task 1 and show me the migration before running it against D1.
