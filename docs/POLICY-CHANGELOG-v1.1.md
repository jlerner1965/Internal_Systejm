# Expense policy — changes to write into v1.1

The code is authoritative; the written Expense Authorization & Approval
Policy should be reissued as **v1.1** to match it. This is the complete list
of behavioral changes from v1.0 (as coded before the 2026-08 update) to what
the system enforces now. Everything not listed is unchanged.

## §4 Approval matrix

1. **Capital equipment routes to the executive tier at any amount.**
   - v1.0 (as coded): only Equipment expenses **over $2,500** required the
     executive tier (3 approvers, ≥2 executives, written justification).
   - v1.1: every Equipment expense flagged **capital purchase** requires the
     executive tier regardless of amount — a $900 capital purchase needs
     three approvers including two executives. The submitter declares
     capital vs rental on the form; the flag is stored on the expense
     (`is_capital`) and shown to approvers.
2. **Equipment rentals and leases follow the normal amount tiers.**
   - v1.0 (as coded): an Equipment *rental* over $2,500 (e.g. the $5,568.69
     monthly loader lease, the $6,000 LSI rental) was forced into the
     executive tier.
   - v1.1: rentals/leases tier by amount like any other expense
     ($500–2,500 one approver; $2,501–10,000 two; over $10,000 executive
     tier — so the $18,530 Powerscreen lease still lands in the executive
     tier by amount).
3. **Related-series rule (unchanged 7-day window, now visible).** Same
   vendor + same category within 7 days still approves at the combined
   tier. New: the approval view shows the combined amount and the linked
   expense numbers so the approver can see why the tier jumped. The window
   spans sites (splitting a purchase across sites is still splitting).

## §5 Documentation & submission

4. **Submission deadline is now tracked.** An expense submitted more than
   **10 business days** after its expense date is accepted but stored and
   displayed as a **late submission** (queue badge, dashboard count).
   Nothing is blocked.
5. Receipt images continue to be attached in-app (unchanged from the
   2026-08-24 update); the receipt/invoice reference field remains.

## §6 Escalation

6. **The 48-hour escalation now reroutes, not just flags.** v1.0 (as
   coded): items pending over 48 hours were only flagged. v1.1: when no
   decision has been recorded for 48 hours (the clock restarts on every
   recorded approval/rejection), the request escalates to the next role up —
   **an executive (admin) may then complete the approval alone**, whatever
   count of approvers the tier normally requires. The escalated decision is
   recorded in the approval history ("after 48h escalation").
   **Exception:** the capital tier's two-executive minimum never relaxes;
   escalation never lets one person approve a capital purchase.

## §7 Budgets

7. **Budgets are per site** (site code × category × month). The over-budget
   executive-override rule applies against the site's own cap.
8. **Budgets carry a source status and source note.** Exactly three
   statuses everywhere a planning figure lives: **Confirmed / Estimate /
   Needs a number**. A budget marked "Needs a number" is a placeholder — it
   displays with a warning banner and is **not enforced** (it cannot trigger
   the over-budget override) until an admin sets a real cap.
   Current Stockton caps: Equipment $50,000 (Estimate), FOB & Freight
   $215,389 (Confirmed); Processing Supplies, Marketing, Travel &
   Entertainment and Other Operating are "Needs a number" pending
   management-set caps (decision 2026-08-25).

## New in v1.1 (no v1.0 counterpart)

9. **Draft expenses.** A planning placeholder (e.g. the Phase 2 equipment
   intake) can be saved as a **draft** — vendor and amount may be empty
   ("Needs a number") — and edited until submitted. Drafts are not in the
   approval queue, count toward no budget, and only enter §4 approval on
   submission (when all required fields are enforced).
10. **Paid marking.** A manager can mark an approved expense paid (date
    recorded). "Approved" is the commitment; "paid" is cash out. The
    plan-vs-actual view (the policy's weekly budget dashboard) shows budget
    vs approved vs paid per category per month, and the monthly payment
    schedule shows each line's paid state.
11. **The monthly payment schedule is produced by the system** (CSV/XLSX,
    per site, per month): approved expenses grouped by vendor with a running
    committed total, customer receipts as negative lines, the month's
    shortfall/surplus, and a "Held" section for pending items dated in the
    month.
12. **Site scoping.** Every expense and invoice carries a site code
    validated against the site registry; budgets, plan tables and exports
    are per site. The §4 tiers and the series rule remain company-wide.

## Not changed

- The six expense categories, the $500 / $2,500 / $10,000 amount
  thresholds, no self-approval, one vote per approver, rejection requires an
  explanation, approved expenses are undeletable audit records (§9), the
  QuickBooks CSV handoff, roles and authentication.
