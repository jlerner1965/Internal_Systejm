# Documents module — integration notes

Companion to [`document-system-spec.md`](document-system-spec.md) (the source
spec) and [`document-system-handoff.md`](document-system-handoff.md) (the build
brief). Both of those describe the module as designed. This file records how it
lands **in this repository**, where that differed from the brief, and what is
still open.

Status: **Task 1 complete** (migration, brand seed, loader). Tasks 2–5 not
started.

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
`@react-pdf/renderer` will run and where the templates are consumed.

Nothing in those four files has been edited.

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

The design question still stands, and Task 3 needs the answer:

1. **An invoice PDF carries its invoice record's existing number.** The register
   links to the `invoices` row and reuses `invoice_number`; `issueDocument()`
   allocates nothing for this type. One number per invoice, which is what a
   customer and an auditor both expect.
2. **The register allocates its own number**, and an invoice ends up with two
   identifiers.
3. **Sales stops numbering and defers to the register** — the largest change,
   and it touches issued financial records.

Option 1 looks right and is the smallest change, but it is a business call about
what "the invoice number" means, so I have not built it either way. The
allocator is safe under all three.

### Document storage — R2 vs. the existing pattern

The brief says write PDFs to R2. There is **no R2 bucket** in `wrangler.toml`,
and the system's existing precedent runs the other way: attachments and sample
documents are stored as BLOBs in D1, deliberately — the comment in
`routes/attachments.js` says evidence should sit next to the record it supports
and inside D1's point-in-time recovery, and caps files at 850 KB.

`documents.file_key` is a plain `TEXT` column, so it holds an R2 key or a local
reference equally well and nothing is foreclosed. Task 4 needs the choice made:
adding R2 means provisioning a bucket in the Cloudflare account (an operator
step I cannot do) and a second backup story; staying with D1 blobs means
generated PDFs must stay small, which for a one-page invoice is realistic and
for a presentation is not.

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

```bash
npm run generate --prefix server   # rebuild the derived artifacts
npm test --prefix server           # 45 tests: 17 samples + 28 documents
npm test --prefix worker           # worker smoke test
```

Beyond the suites, the system was booted on a fresh database and exercised over
HTTP: every module endpoint returns 200 with seeded data, and the write path
(customer → order → confirm → invoice) works end to end. That run is what
surfaced the sequence-drift gap described above.
