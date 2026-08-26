# Sample Program — implementation notes

[docs/sample-program.md](sample-program.md) is the source spec. This file
records where the implementation follows it exactly, where it adapts it to
this system's existing conventions, and why. Decision rule used throughout:
usefulness, usability, and simple enough for a six-person team.

## Followed exactly

- `sample_no` auto-numbering `SMP-<site_code>-<sequence>` (per-site).
- Auto-approve ≤ 50 lb of a standard grade; otherwise approver (Nick's
  manager tier) — plus a no-self-approval rule borrowed from expense policy.
- Pull requires the lot; deducts stock via a movement tagged `sample`,
  excluded from sales tonnage, exported to QuickBooks as Marketing.
- Ship requires an attached COA and tracking number; sets
  `next_followup_at = shipped_at + 7 days`.
- Close requires an outcome; a **customer rejection requires the coded
  reason** (`spec, price, freight, timing, competitor, other`).
- Outcomes are the spec's four: `spec_approved, trial_order, rejected,
  no_response`.
- `segment` on every sample (spec's seven values) — new-sample field, list
  filter, and the funnel's market lens.
- `ship_to` on the sample (set at request or at ship).
- **Pipeline rule**: requesting a sample marks the account `sampling`;
  `spec_approved` advances it; `trial_order` makes it a `customer`. Stored
  as `customers.pipeline_stage`, never walked backwards, shown as a badge
  on the Customers page.
- SLAs as overdue thresholds: approval 24 h · pull 1 day · ship 1 day ·
  follow-ups at +7/+14/+30 (first auto-scheduled, ladder suggested when
  logging) · 30 days with no outcome surfaces on the dashboard's
  "Shipped, no outcome" card — the weekly-review list.
- All UI: list with overdue highlighting and status/segment/owner filters,
  stage stepper, lot + COA panel, follow-up log, close form, account picker
  with inline create, and the four dashboard widgets.

## Adapted (and why)

- **accounts → the existing `customers` table** (+ a new `contacts` table).
  Orders, invoices and shipments already reference customers, so conversion
  links directly. Column names stay `customer_id`. The spec's
  `current_supplier` / `warm_path` fields belong to the future pipeline
  module and are not built; `segment` lives on the sample (one account can
  trial different markets), `pipeline_stage` on the account.
- **`lot_id` FK lots → `lot_no` text + `warehouse_id`.** No lots table
  exists anywhere in this system — inventory is a mineral × warehouse
  ledger. The lot number is recorded at pull (it goes on the COA) and the
  deduction converts pounds into the product's ledger unit (2,204.62 lb/t;
  50 lb/bag). Real lot tracking would be a system-wide inventory feature.
- **`grade` FK products/grades → `mineral_id`** + a `standard_grade` flag
  on minerals. There is no separate grades entity; the flag is what the
  auto-approval rule needs.
- **No `followup` status.** A shipped sample carries its follow-up cycle in
  `next_followup_at` + the log; a separate status would add a transition
  to remember with no information gain. `rejected` (approver declines the
  request, with a written `decline_reason`) is a terminal status the spec
  lacked — distinct from the customer-rejection outcome.
- **`contact_id` stays optional.** GEO has no named contact on file;
  forcing one invites placeholder people.
- **`PATCH /:id/status` → per-action routes** (`/approve /reject /pull
  /ship /close`), matching the house convention (orders `/confirm`,
  `/fulfill`; shipments `/status`). Same rules, clearer per-action
  validation.
- **Documents: base64 JSON → database blobs, not multipart → R2.** This
  stack has no R2 anywhere; receipts and invoice PDFs already live as
  small blobs in the same database (850 KB cap, client-side downscaling),
  covered by D1 Time Travel. Confirmed with management at kickoff.
- **`GET /metrics?month=`** ends the six-month cohort funnel at the given
  month; the attention lists (overdue, stale, follow-ups due) are always
  current state — a past month's "overdue" is not a meaningful question.
- **Funnel "converted" = `trial_order`** — the sample-to-order KPI.
  `spec_approved` is progress, not conversion; it moves the account's
  pipeline stage instead.
- Naming: `tracking_number` (not `tracking_no`), `created_by` (not
  `requested_by`), follow-up `method`/`summary` (not `channel`/`notes`),
  stage stamps as dates (house convention) with `created_at` as the
  request timestamp. Extra actor stamps (`shipped_by`, `closed_by`) and
  fields (`purpose`, `auto_approved`, `unit_value`, `site_code`,
  `outcome_notes`, `order_id`) are additions the spec didn't forbid.
- **Pull/ship role**: this system has no operations role; manager (Shane /
  Nick's tier) guards the stock-moving steps. Sales steps stay open to
  staff. Confirmed with management at kickoff.
