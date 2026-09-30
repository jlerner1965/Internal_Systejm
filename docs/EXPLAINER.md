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

## The sample program (Andrew)

A sample is a small trial quantity sent to a prospect
(spec: [sample-program.md](sample-program.md)). It moves through five steps,
and the system enforces every rule — the screens just make them easy:

| Step | Who | When |
|---|---|---|
| Request — account, product, market segment, pounds | Andrew (anyone) | same day |
| Approve | Nick (any manager) | within 1 day |
| Pull from stock — lot number recorded | Shane / operations (manager) | within 1 day |
| Ship — COA attached + tracking number | Shane / operations (manager) | within 1 day |
| Follow up, then close with an outcome | Andrew | +7 / +14 / +30 days |

Anything late shows red on the Samples list and the dashboard. A sample
shipped 30 days with no outcome lands on the **"Shipped, no outcome"**
card — that is the weekly-review list.

The rules worth knowing:

- **≤ 50 lb of a standard grade approves itself.** Bigger requests and
  specialty grades wait for a manager — and nobody decides their own request.
- **No COA, no shipping.** Upload the COA on the Lot & COA panel; the
  tracking number is required too. The first follow-up schedules itself
  7 days after ship.
- **Closing needs an outcome**: spec approved, trial order (link the sales
  order), rejected, or no response. A customer rejection needs the coded
  reason — spec, price, freight, timing, or competitor — that is the market
  intel the program exists to collect.
- **The Pipeline column on Customers moves by itself.** Requesting a sample
  marks the account *Sampling*; a spec approval or a trial order advances
  it. Nobody edits it by hand.
- New accounts and contacts can be created right on the request form.

Money: pulled material leaves stock tagged `sample` — it is **never counted
as sales** — and appears in the monthly QuickBooks expenses CSV as a
Marketing line under the single vendor **"Sample program"**. Andrew's
out-of-pocket sample costs (shipping, collateral) stay ordinary submitted
expenses, so nothing is counted twice.

## Fixing mistakes and clearing practice entries

Typos and test entries made while learning the system can be removed — the
one hard line is that **an approved expense can never be deleted** (it's the
audit record, policy §9): post an adjusting entry instead, or clear its paid
mark if only that was wrong.

- **Wrong expense** — open it: a *draft* is deletable by whoever created it;
  a *pending or rejected* entry is deletable by an admin ("Delete entry").
- **Clicked Approve by mistake** — open the expense while it's still
  pending → "Withdraw my approval". Once the expense is decided, votes stay.
- **Wrong budget cap** — Set budgets: clear the amount with status
  Estimate/Confirmed to remove the cap for that month, or just type the
  right number. ("Needs a number" + empty keeps the warning placeholder.)
- **Stock/movement typo** — Stock & Movements → Delete on the line
  (a transfer removes both legs; the delete refuses if stock would go
  negative; production- and order-linked movements are handled through
  their production record / order instead).
- **Production, maintenance, payments** — each has its own Delete, with the
  same can't-go-negative guards.
- **Orders and shipments** — deletable while draft/scheduled, or after
  cancelling; an invoice is deletable until it has payments (void it
  otherwise).
- **Plan figures** — set the row back to "Needs a number", or remove the
  market / equipment-schedule line.

## Opening a new site

Admin → Sites → **New site (full setup)**: name it, give it a site code
(like `CA-STK-01`), done. That creates its plan inputs (all "Needs a
number"), an empty equipment schedule and markets table. It starts with no
budgets: a manager sets them under Expenses & Budgets → **Set budgets**. Expenses can be submitted against the new site code
immediately; every report and export filters by that code.
