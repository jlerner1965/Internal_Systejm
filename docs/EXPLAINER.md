# How to explain the system (one page, plain language)

**Three tools, three jobs — no overlaps:**

- **Money is approved in the system** (aragocor.jameslerner7.workers.dev).
  Every dollar we spend starts as an expense there, gets approved there, and
  the monthly payment schedule is produced from there. If it isn't in the
  system, it isn't approved.
- **Books are in QuickBooks.** Once a month a manager exports the CSVs
  (Expenses & Budgets page and Invoices page) and hands them to the
  bookkeeper. QuickBooks is the ledger of record; the system is the
  operational record.
- **Forecast is in Excel.** Scenarios, ramp curves and P&L projections live
  in the operating model workbook. The system's Plan page holds the agreed
  inputs (run rates, packaging mix, per-ton costs, markets, the equipment
  schedule, the FOB obligation) — the workbook reads from those, not the
  other way round.

## Who approves what (policy §4, v1.1)

| Spend | Who has to approve |
|---|---|
| Under $500 | Nobody — auto-approved, if the budget has room |
| $500 – $2,500 | One approver (Site Lead or any manager) |
| $2,501 – $10,000 | Two approvers |
| Over $10,000 | Three approvers, at least two executives, written justification |
| **Capital equipment purchase — any amount** | Same as over $10,000: three approvers, two executives, written justification |
| Equipment **rentals and leases** | Normal amount tiers (they are not capital) |

If nobody acts on a request for **48 hours**, it escalates: an executive can
then complete the approval alone — except capital purchases, which always
need two executives, no matter how long they sit.

## The three guards

1. **No self-approval.** You never approve your own expense, and each
   approver votes once.
2. **The 7-day related-series rule.** Purchases from the same vendor in the
   same category within 7 days count as one combined amount — splitting a
   purchase to sneak under a threshold doesn't work; the approval screen
   shows the linked entries and the combined total.
3. **Budget override.** Each site has monthly caps per category. An expense
   that would blow the month's cap needs an executive to approve it, and
   that override is recorded.

Also: submit expenses within **10 business days**. Late ones are accepted
but flagged in the queue.

## The three input statuses

Every planning number in the system (budgets, site inputs, markets, the
equipment schedule) is labeled with exactly one of:

- **Confirmed** — evidenced by an invoice, contract or schedule. Safe to act on.
- **Estimate** — our best number, source noted. Fine for planning, verify before ordering.
- **Needs a number** — no number yet. The system shows a warning and does
  not enforce it (a "Needs a number" budget blocks nothing — it nags until
  an admin sets the real cap).

Each number carries a **source note** saying where it came from
(e.g. "GEO invoices Apr–Jun 2026"). If you change a number, say why in the note.

## Opening a new site

Admin → Sites → **New site (full setup)**: name it, give it a site code
(like `CA-STK-01`), done. That creates its plan inputs (all "Needs a
number"), zero budgets (warning until set), an empty equipment schedule and
markets table. Expenses can be submitted against the new site code
immediately; every report and export filters by that code.
