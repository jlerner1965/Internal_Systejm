# QuickBooks handoff — monthly ritual

QuickBooks is the ledger of record; the internal system is the operational
system of record. Once a month (or whenever the books are done), a manager
pulls the CSVs below and brings them into QuickBooks. All exports are US-date
(MM/DD/YYYY), properly quoted CSVs.

## Where the buttons are

- **Expenses & Budgets page**, under **Export** (with the month picker set to
  the month you're closing):
  - **QB expenses CSV** — every *approved* expense for that month:
    `Date, RefNumber, Vendor, Category, Amount, Memo, Class, ReceiptRef`.
    Pending and rejected items are excluded — they are not ledger events.
    `Class` carries the site code (CA-STK-01), so multi-site books stay
    separable. `RefNumber` is the expense number (EXP-2026-####) — the
    receipt image lives on that expense in the system.
  - The same file carries the **sample program's material lines**: one
    `Marketing` row per sample pulled from stock that month, under the
    single vendor **"Sample program"**, `RefNumber` = the sample number
    (SMP-CA-STK-01-####), `ReceiptRef` = the lot on the COA, valued at
    the product's list price captured at pull time (the stock deduction
    itself is tagged `sample` in the movement ledger, so it never counts
    as sales). These are **non-cash** — they belong in the expense detail
    and are deliberately left out of the bank feed, which must reconcile
    against real bank transactions. Andrew's out-of-pocket sample costs
    (shipping, collateral) remain ordinary submitted expenses.
  - **QB bank feed** — the same month as a 3-column bank-style file
    (`Date, Description, Amount`): approved expenses negative, customer
    payments positive. QuickBooks Online imports this directly under
    **Transactions → Bank transactions → Upload from file**, then you
    categorize with QuickBooks' own rules.
- **Invoices page**, under **Export**:
  - **QB invoices CSV** — every non-void invoice with line items
    (`InvoiceNo, Customer, InvoiceDate, DueDate, ItemName, ItemDescription,
    ItemQuantity, ItemRate, ItemAmount, Memo`) — the column shape QuickBooks
    Online's invoice import expects (Settings → Import data → Invoices).
  - **QB payments CSV** — received payments with invoice numbers.
  - Both accept `?month=YYYY-MM` on the URL to limit the range; the
    menu items export everything by default (a handful of GEO invoices today).

## One-time setup in QuickBooks

On the first import, map the system's six expense categories to your chart
of accounts and save the mapping — QuickBooks remembers it:
Equipment · FOB & Freight · Processing Supplies · Marketing ·
Travel & Entertainment · Other Operating. Add GEO as a customer and the
recurring vendors (LSI/Transhold, SSA, LHT, DMCT, Zaxis Finance, Pacific
States, Working People, DP Engineering) as vendors.

## Which file to use

- **QuickBooks Online, simplest path:** the *bank feed* CSV — native import,
  one file per month, categorize inside QuickBooks.
- **Detail-preserving path:** the *expenses* CSV for the bookkeeper (or a
  CSV-import tool) so vendor, category, memo and reference come across
  line-for-line; the *invoices* CSV through the built-in invoice import;
  the *payments* CSV to record receipts against those invoices.
- **QuickBooks Desktop:** hand the CSVs to the bookkeeper — Desktop's
  native format is IIF, and these CSVs carry every field needed to enter
  or convert.

Reconcile after import: the month's expense total in QuickBooks should
equal the month's approved total on the Expenses page, and receivables
should match the dashboard. Keep the monthly JSON backup (admin, Users &
Access area) alongside the books for the 7-year retention rule.
