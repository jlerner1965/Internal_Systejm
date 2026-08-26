# Sample Program (Part 2)

## Data model

samples
- id integer PK
- sample_no text, auto: SMP-<site_code>-<sequence> e.g. SMP-CA-STK-01-0042
- account_id FK accounts, required
- contact_id FK contacts, required
- segment enum: aquaculture, ag_poultry, oilfield, water_treatment, filler, cement, other
- grade FK products/grades
- quantity_lb real
- lot_id FK lots, required before pulled
- status enum: requested, approved, pulled, shipped, followup, closed
- outcome enum nullable: spec_approved, trial_order, rejected, no_response
- rejection_reason enum nullable: spec, price, freight, timing, competitor, other
- ship_to text
- carrier text
- tracking_no text
- requested_at, approved_at, pulled_at, shipped_at, closed_at datetime
- next_followup_at date, auto-set on ship
- requested_by, approved_by, pulled_by FK users
- notes text

sample_documents: sample_id, doc_type (coa, spec_sheet, sds, other), r2_key, uploaded_at
sample_followups: sample_id, user_id, followed_up_at, channel, notes, next_followup_at
accounts / contacts (shared with future pipeline module): company, segment, current_supplier, warm_path, pipeline_stage

## Status rules (enforced in API, not just UI)
- approved requires approver role (Nick); auto-approve if quantity_lb <= 50 and grade is standard
- pulled requires lot_id and quantity_lb; deducts quantity_lb from lot inventory, movement tagged "sample", excluded from sales tonnage, shows in monthly QuickBooks CSV as marketing expense
- shipped requires a COA document attached and tracking_no; sets next_followup_at = shipped_at + 7 days
- closed requires outcome; rejected additionally requires rejection_reason
- spec_approved or trial_order updates the account's pipeline_stage

## API
GET    /api/samples?status=&account_id=&overdue=1
POST   /api/samples
PATCH  /api/samples/:id/status        { status, ...stage fields }
POST   /api/samples/:id/documents     multipart -> R2
POST   /api/samples/:id/followups
GET    /api/samples/metrics?month=

## UI
- Samples list: filter by status/segment/owner, overdue rows highlighted
- Sample detail: stage stepper, lot + COA panel, follow-up log, close form
- New sample: account picker with inline create, grade, qty, ship_to
- Dashboard widgets: overdue steps; shipped with no outcome > 30 days; follow-ups due this week; monthly conversion funnel

## Owners / SLAs
requested: sales (Andrew), same day · approved: Nick, 1 day · pulled + documented: operations, 1 day · shipped: operations, 1 day · follow-up: sales at +7/+14/+30 days · 30 days with no outcome escalates to Nick's weekly review
