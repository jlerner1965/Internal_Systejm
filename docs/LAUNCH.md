# Launch runbook — the day Shane's documents arrive

Everything is pre-staged so the arrival of Shane's equipment and cost sheets
turns into orders, budgets and a reissued plan in one working session, not a
rebuild. "Launch" here means: Phase 2 of the buildout is approved and ordered,
the plan moves to v1.2 with grounded figures, and the decision gates are
re-scored with evidence.

## What we are waiting on, and what each unlocks

| Input | Unlocks | Owner |
|---|---|---|
| Shane's equipment list (use `docs/intake/Shane_Equipment_Costs_Input.xlsx`) | Phase 2 equipment list, Equipment budget grounding, capital approvals, resolution of the $25,000 proposal vs $78,000 memo | Shane |
| Shane's version of costs (same workbook, Costs tab) | Steady-state cost base for the model; corrections to the payment-schedule actuals | Shane |
| Revised LSI invoice (−$7,963.20, re-itemized) | Booking the credit; re-baselining the LSI contract; resubmitting the disputed expense | Nick / LSI |
| LHT/DMCT statements + SSA balance (~$108,278.76) | Replacing the $215,389/month FOB & Freight placeholder with agreed installments | Nick |
| Distributor quotes (50 lb bags, super sacks) + signed recurring orders | Commercial demand gate; real prices on ARG-50 / ARG-SS in the system | Andrew / Donald |
| Bagging line + bag house quotes, COA, permits, witnessed capacities | Product/capacity gate | Shane |
| Committed funding plan (~$537k near-term / ~$1.46M cargo cycle) | Funding gate — no buildout capital before this | Donald / Amit |

## The intake pack (already built and tested)

- **`docs/intake/Shane_Equipment_Costs_Input.xlsx`** — send this to Shane.
  Yellow cells are his; the actuals and every known figure are prefilled, the
  approval tier computes per row, and the reference columns tie to the three
  payment schedules (April/May variances documented in the sheet notes).
  If he prefers his own spreadsheets, accept them — the processor's checks
  are the same, entry is just manual.
- **`docs/intake/process_intake.py`** — run on the returned file:
  `python3 docs/intake/process_intake.py <returned>.xlsx`
  Writes `intake-report.md` (reconciliation vs the baseline, the $25k/$78k
  figures, budget spread, per-item approval tier, flags) and
  `capital-requests.json` (drafted expense payloads for the approval queue).
  Totals are recomputed from raw columns — never trusted from the file.

## Arrival-day sequence

1. **Intake** — run the processor on Shane's file (or hand the file to Claude,
   which runs it and fixes anything malformed). Review `intake-report.md`
   with Nick; resolve every flag (missing vendor, missing quote ref on
   capital items, unpriced rows).
2. **Costs reconciliation** — walk the deltas table with Shane; where his
   number and the schedule disagree, decide which is right and note it. The
   agreed steady-state base replaces the June baseline in the model.
3. **Submit approvals** — enter each equipment line from
   `capital-requests.json` as an Equipment expense in the system
   (https://aragocor.jameslerner7.workers.dev → Expenses & Budgets →
   Submit expense). The system routes each one: over $2,500 lands in the
   capital tier (Donald AND Amit plus Nick), the related-series guard
   catches split entries, over-budget months demand executive override.
4. **Approve** — Donald, Amit and Nick act on the queue. Anything pending
   48 hours flags as escalated on the dashboard.
5. **Order** — only after approval: place vendor orders, record quote refs,
   set the equipment rows in the register (the planned items already exist:
   conveyors, bagging line, bag house) to their real status.
6. **Budgets** — if the intake changes the monthly picture, update the
   Equipment / FOB & Freight budgets in the system for the affected months.
7. **Model + plan** — update the operating model workbook with the quoted
   costs and Shane's cost base; regenerate the plan
   (`node docs/make-plan.js`, commit as v1.2). The reconciliation section
   and gates re-score with evidence.
8. **Gates review** — with quotes and signed orders in hand, re-score the
   four gates (product/capacity, commercial demand, funding, capital) and
   decide Phase 2 go/no-go per the funding sequencing rule.

The same runbook applies at any future site — only the site code and the
vendor names change.
