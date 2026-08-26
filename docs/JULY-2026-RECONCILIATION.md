# July 2026 payment schedule — system vs the hand-built sheet

First run of the system-generated monthly payment schedule (update §4.2),
compared line by line against the **Stockton 7/15/2026 California Payment
Schedule (Actual)** — the June operating cycle, paid 2026-07-15.

**Comparison target.** The original workbook
(`Stockton_07_15_2026_California_Payment_Schedule_-_Actual.xlsx`) is not
stored in this repository. The comparison below is against its row-by-row
transcription — the historical-actuals load applied to the live database in
deploy run 14 (commit `6696323`), whose line comments record the sheet's own
totals — cross-checked against the monthly actuals table in Business Plan
v1.1 §3. If the original file surfaces, re-run the export and diff again;
nothing here was adjusted to force a match.

Generated from the live data (after the pending 2026-08 migration patch):
`GET /api/plan/CA-STK-01/payment-schedule.xlsx?month=2026-07` — also in this
folder as [exports/CA-STK-01-payment-schedule-2026-07.csv](exports/CA-STK-01-payment-schedule-2026-07.csv)
and [exports/CA-STK-01-payment-schedule-2026-07.xlsx](exports/CA-STK-01-payment-schedule-2026-07.xlsx).

## Line-by-line

All twenty cash rows of the sheet are present in the system with identical
amounts. Nineteen are approved; one is **held** (below). No line differs in
amount; no line is missing; no extra line exists.

| Sheet line (7/15/26) | Amount | System entry | Status |
|---|---:|---|---|
| SSA — stevedore discharge, partial | 109,000.00 | EXP-2026-0035 | match |
| Cargo supplier — FOB payment | 110,000.00 | EXP-2026-0036 | match |
| Cargo supplier — tug deposit | 40,000.00 | EXP-2026-0037 | match |
| LSI — concrete pad & warehouse lease | 22,215.60 | EXP-2026-0038 | match |
| Working People — porters & engineer | 13,000.00 | EXP-2026-0039 | match |
| Dryer supplier — purchase installment | 9,178.50 | EXP-2026-0040 | match (capital purchase) |
| Big Dawg Diesel — dryer/hopper repair | 7,844.00 | EXP-2026-0041 | match |
| Powerscreen — monthly (lease-to-own) | 18,530.00 | EXP-2026-0042 | match (rental tier) |
| Office, computer, software (QuickBooks) | 3,700.00 | EXP-2026-0043 | match |
| Insurer — site insurance | 1,949.00 | EXP-2026-0044 | match |
| DP Engineering — materials lab | 800.00 | EXP-2026-0045 | match |
| LSI — super sack filling ($10/t × 576 t) | 5,760.00 | EXP-2026-0046 | match |
| LSI — rental: two conveyors, Bobcat, generator | 6,000.00 | EXP-2026-0047 | match (confirmed rental, not capital) |
| **LSI — OTHER (“To be Questioned”)** | **9,115.20** | **EXP-2026-0048** | **HELD — see difference 1** |
| LSI — inbound/outbound handling ($4/t) | 3,456.00 | EXP-2026-0049 | match |
| Zaxis Finance — wheel loader lease | 5,568.69 | EXP-2026-0050 | match |
| Pacific States — natural gas | 3,321.27 | EXP-2026-0051 | match |
| LSI — diesel fuel | 3,505.85 | EXP-2026-0052 | match |
| Shane (BRS) — site-lead compensation | 10,000.00 | EXP-2026-0053 | match |
| LHT — retained payment ($20/t × 1,500 t) | 30,000.00 | EXP-2026-0054 | match |

## Totals

| | Hand-built sheet | System export | Difference |
|---|---:|---:|---:|
| Payments | 412,944.11 | 403,828.91 (approved) + 9,115.20 (held) | −9,115.20 in the approved total |
| GEO receipt (INV 2026006) | 390,000.00 | 390,000.00 | — |
| Net for the month | −22,944.11 (shortfall) | −13,828.91 (shortfall) + 9,115.20 pending | −9,115.20 pending resolution |

## Differences, and why they are not adjusted away

1. **LSI “OTHER” $9,115.20 (EXP-2026-0048) is held as pending, not approved.**
   Data correction per update §4.3, recorded as an adjustment on the entry
   itself (not a silent edit): LSI is issuing a revised invoice expected to
   remove **$7,963.20** and re-itemize each charge (the $6,000 conveyor /
   Bobcat / generator rental is already itemized separately as
   EXP-2026-0047, category Equipment, **rental — not capital**). The entry
   appears in the schedule's **Held** section so the month's open question
   stays visible. When the revised invoice arrives, approve the corrected
   amount (or reject and resubmit) and the July figures close.
2. **Presentation:** the sheet lists payments in payment order; the system
   groups by vendor with subtotals and a running committed total, and adds
   the approval reference per line. Amounts are unchanged.
3. **Historical approval references** read “historical actual (pre-system)” —
   these payments predate the approval workflow and carry no approval votes.

## Related notes from the April–July actuals (outside July)

- **April “Office, computer, software” $4,980 (EXP-2026-0008)** stays
  recorded at $4,980 — confirmed with management 2026-08-25. The source cell
  was stored as text (`$4.980.00`) and dropped from that sheet's own
  displayed total, so the system's April total ($309,433.00) is $4,980
  higher than the sheet's displayed $304,453.00. The system total is
  treated as correct.
- **Memo / non-cash lines** (“Paid Already”, control totals, proposed capex
  memos) were never loaded as expenses — verified: the live data contains
  exactly the cash payment rows above, nothing else, for each cycle.
- The **May cycle was paid 2026-06-15** and the June cycle on 2026-07-15, so
  schedule months key on the payment date (the sheet titled “7/15/2026”
  covers the June operating cycle — same convention here).
