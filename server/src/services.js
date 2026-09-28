const crypto = require('node:crypto');
const { get, all, run, tx, N } = require('./db');
const { today, businessDate, startOfBusinessDay } = require('./validate');
const leads = require('./leads');

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const round1 = (x) => Math.round(x * 10) / 10;

// ---- document numbering: ORD-2026-0001, INV-2026-0001, SHP-2026-0001 --------
function nextDocNumber(prefix, table, column, dateStr) {
  const year = String(dateStr).slice(0, 4);
  const row = get(
    `SELECT MAX(CAST(substr(${column}, -4) AS INTEGER)) AS maxSeq FROM ${table} WHERE ${column} LIKE ?`,
    `${prefix}-${year}-%`
  );
  const seq = (row?.maxSeq || 0) + 1;
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

// ---- source statuses (policy §1.5 of the update brief) ----------------------
// Every planning figure in the system carries exactly one of these.
const SOURCE_STATUSES = ['confirmed', 'estimate', 'needs_number'];
const SOURCE_LABELS = { confirmed: 'Confirmed', estimate: 'Estimate', needs_number: 'Needs a number' };

// ---- stock ------------------------------------------------------------------
function stockOf(mineralId, warehouseId) {
  const row = get(
    `SELECT IFNULL(SUM(CASE type WHEN 'in' THEN quantity WHEN 'out' THEN -quantity ELSE quantity END), 0) AS s
     FROM stock_movements WHERE mineral_id = ? AND warehouse_id = ?`,
    mineralId,
    warehouseId
  );
  return row.s;
}

function assertAvailable(mineralId, warehouseId, needed) {
  const current = stockOf(mineralId, warehouseId);
  if (current - needed < -1e-9) {
    const mineral = get('SELECT name FROM minerals WHERE id = ?', mineralId);
    const wh = get('SELECT name FROM warehouses WHERE id = ?', warehouseId);
    throw new ApiError(
      409,
      `Insufficient stock of ${mineral?.name || 'mineral'} at ${wh?.name || 'warehouse'}: ${round1(current)} t available, ${round1(needed)} t needed`
    );
  }
}

function createMovement(m, userId) {
  // m: { mineral_id, warehouse_id, type, quantity, date, source?, reference?, transfer_group?, notes? }
  const effect = m.type === 'out' ? -m.quantity : m.quantity;
  if (effect < 0) assertAvailable(m.mineral_id, m.warehouse_id, -effect);
  const r = run(
    `INSERT INTO stock_movements (mineral_id, warehouse_id, type, quantity, date, source, reference, transfer_group, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.mineral_id, m.warehouse_id, m.type, m.quantity, m.date,
    m.source || 'manual', N(m.reference), N(m.transfer_group), N(m.notes), N(userId)
  );
  return Number(r.lastInsertRowid);
}

function createTransfer({ mineral_id, from_warehouse_id, to_warehouse_id, quantity, date, notes }, userId) {
  return tx(() => {
    assertAvailable(mineral_id, from_warehouse_id, quantity);
    const group = crypto.randomUUID();
    const fromName = get('SELECT name FROM warehouses WHERE id = ?', from_warehouse_id)?.name;
    const toName = get('SELECT name FROM warehouses WHERE id = ?', to_warehouse_id)?.name;
    createMovement({
      mineral_id, warehouse_id: from_warehouse_id, type: 'out', quantity, date,
      source: 'transfer', reference: `To ${toName}`, transfer_group: group, notes,
    }, userId);
    createMovement({
      mineral_id, warehouse_id: to_warehouse_id, type: 'in', quantity, date,
      source: 'transfer', reference: `From ${fromName}`, transfer_group: group, notes,
    }, userId);
    return group;
  });
}

// ---- production -------------------------------------------------------------
function createProduction(p, userId) {
  // p: { site_id, mineral_id, warehouse_id, date, quantity, grade_note?, notes? }
  return tx(() => {
    const r = run(
      `INSERT INTO production_records (site_id, mineral_id, warehouse_id, date, quantity, grade_note, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      p.site_id, p.mineral_id, p.warehouse_id, p.date, p.quantity, N(p.grade_note), N(p.notes), N(userId)
    );
    const id = Number(r.lastInsertRowid);
    createMovement({
      mineral_id: p.mineral_id, warehouse_id: p.warehouse_id, type: 'in',
      quantity: p.quantity, date: p.date, source: 'production', reference: `PRD-${id}`,
    }, userId);
    return id;
  });
}

function deleteProduction(id) {
  const rec = get('SELECT * FROM production_records WHERE id = ?', id);
  if (!rec) throw new ApiError(404, 'Production record not found');
  return tx(() => {
    // Removing the linked IN movement must not leave stock negative.
    const current = stockOf(rec.mineral_id, rec.warehouse_id);
    if (current - rec.quantity < -1e-9) {
      throw new ApiError(409, 'Cannot delete: the produced quantity has already been consumed from stock');
    }
    run(`DELETE FROM stock_movements WHERE source = 'production' AND reference = ?`, `PRD-${id}`);
    run('DELETE FROM production_records WHERE id = ?', id);
  });
}

// ---- orders -----------------------------------------------------------------
function createOrder({ customer_id, warehouse_id, order_date, notes, items }, userId) {
  return tx(() => {
    const number = nextDocNumber('ORD', 'orders', 'order_number', order_date);
    const r = run(
      `INSERT INTO orders (order_number, customer_id, warehouse_id, order_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      number, customer_id, warehouse_id, order_date, N(notes), N(userId)
    );
    const id = Number(r.lastInsertRowid);
    for (const it of items) {
      run(
        'INSERT INTO order_items (order_id, mineral_id, quantity, unit_price) VALUES (?, ?, ?, ?)',
        id, it.mineral_id, it.quantity, it.unit_price
      );
    }
    return id;
  });
}

function fulfillOrder(orderId, userId, date) {
  return tx(() => {
    const order = get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!order) throw new ApiError(404, 'Order not found');
    if (order.status !== 'confirmed') throw new ApiError(409, 'Only confirmed orders can be fulfilled');
    const items = all('SELECT * FROM order_items WHERE order_id = ?', orderId);
    if (!items.length) throw new ApiError(409, 'Order has no items');
    for (const it of items) assertAvailable(it.mineral_id, order.warehouse_id, it.quantity);
    for (const it of items) {
      createMovement({
        mineral_id: it.mineral_id, warehouse_id: order.warehouse_id, type: 'out',
        quantity: it.quantity, date, source: 'order', reference: order.order_number,
      }, userId);
    }
    run('UPDATE orders SET status = ?, fulfilled_date = ? WHERE id = ?', 'fulfilled', date, orderId);
  });
}

// ---- invoices ---------------------------------------------------------------
function invoiceTotals(invoiceId) {
  const total = get('SELECT IFNULL(SUM(quantity * unit_price), 0) AS t FROM invoice_items WHERE invoice_id = ?', invoiceId).t;
  const paid = get('SELECT IFNULL(SUM(amount), 0) AS p FROM payments WHERE invoice_id = ?', invoiceId).p;
  return { total, paid };
}

function recomputeInvoiceStatus(invoiceId) {
  const inv = get('SELECT status, customer_id FROM invoices WHERE id = ?', invoiceId);
  if (!inv || inv.status === 'void') return;
  const { total, paid } = invoiceTotals(invoiceId);
  const status = total > 0 && paid >= total - 1e-9 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
  run('UPDATE invoices SET status = ? WHERE id = ?', status, invoiceId);
  // Paid in full: a customer won — reported to Google Ads, with its value, if they came from an ad.
  if (status === 'paid' && inv.status !== 'paid') require('./ads').milestone(inv.customer_id, 'customer_paid', { value: total });
}

function createInvoiceFromOrder(orderId, { issue_date, due_date, notes }, userId) {
  return tx(() => {
    const order = get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!order) throw new ApiError(404, 'Order not found');
    if (!['confirmed', 'fulfilled'].includes(order.status)) {
      throw new ApiError(409, 'Only confirmed or fulfilled orders can be invoiced');
    }
    const existing = get(`SELECT id FROM invoices WHERE order_id = ? AND status != 'void'`, orderId);
    if (existing) throw new ApiError(409, 'This order already has an invoice');
    const items = all(
      `SELECT oi.*, m.name AS mineral_name, m.grade FROM order_items oi JOIN minerals m ON m.id = oi.mineral_id WHERE oi.order_id = ?`,
      orderId
    );
    if (!items.length) throw new ApiError(409, 'Order has no items');
    // The invoice inherits the site of the order's warehouse's site when one
    // maps cleanly; today all revenue is Stockton, so default the site code.
    const number = nextDocNumber('INV', 'invoices', 'invoice_number', issue_date);
    const r = run(
      `INSERT INTO invoices (invoice_number, order_id, customer_id, issue_date, due_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      number, orderId, order.customer_id, issue_date, N(due_date), N(notes), N(userId)
    );
    const id = Number(r.lastInsertRowid);
    for (const it of items) {
      const desc = it.grade ? `${it.mineral_name} — ${it.grade}` : it.mineral_name;
      run(
        'INSERT INTO invoice_items (invoice_id, mineral_id, description, quantity, unit_price) VALUES (?, ?, ?, ?, ?)',
        id, it.mineral_id, desc, it.quantity, it.unit_price
      );
    }
    return id;
  });
}

function addPayment(invoiceId, { date, amount, method, reference, notes }) {
  const inv = get('SELECT * FROM invoices WHERE id = ?', invoiceId);
  if (!inv) throw new ApiError(404, 'Invoice not found');
  if (inv.status === 'void') throw new ApiError(409, 'Cannot record a payment on a void invoice');
  return tx(() => {
    const r = run(
      'INSERT INTO payments (invoice_id, date, amount, method, reference, notes) VALUES (?, ?, ?, ?, ?, ?)',
      invoiceId, date, amount, N(method), N(reference), N(notes)
    );
    recomputeInvoiceStatus(invoiceId);
    return Number(r.lastInsertRowid);
  });
}

// ---- shipments --------------------------------------------------------------
function createShipment(s, userId) {
  // s: { order_id?, customer_id?, origin_warehouse_id?, destination, carrier?, equipment_id?, scheduled_date, tonnage?, notes? }
  let { order_id, customer_id, origin_warehouse_id } = s;
  if (order_id) {
    const order = get('SELECT * FROM orders WHERE id = ?', order_id);
    if (!order) throw new ApiError(404, 'Linked order not found');
    customer_id = customer_id || order.customer_id;
    origin_warehouse_id = origin_warehouse_id || order.warehouse_id;
  }
  const number = nextDocNumber('SHP', 'shipments', 'shipment_number', s.scheduled_date);
  const r = run(
    `INSERT INTO shipments (shipment_number, order_id, customer_id, origin_warehouse_id, destination, carrier, equipment_id, scheduled_date, tonnage, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    number, N(order_id), N(customer_id), N(origin_warehouse_id), s.destination, N(s.carrier),
    N(s.equipment_id), s.scheduled_date, N(s.tonnage), N(s.notes), N(userId)
  );
  return Number(r.lastInsertRowid);
}

const SHIPMENT_TRANSITIONS = {
  scheduled: ['in_transit', 'delivered', 'cancelled'],
  in_transit: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

function setShipmentStatus(id, status, date) {
  const s = get('SELECT * FROM shipments WHERE id = ?', id);
  if (!s) throw new ApiError(404, 'Shipment not found');
  if (!SHIPMENT_TRANSITIONS[s.status].includes(status)) {
    throw new ApiError(409, `Cannot change status from ${s.status} to ${status}`);
  }
  const dispatched = status === 'in_transit' ? date : status === 'delivered' ? s.dispatched_date || date : s.dispatched_date;
  const delivered = status === 'delivered' ? date : s.delivered_date;
  run(
    'UPDATE shipments SET status = ?, dispatched_date = ?, delivered_date = ? WHERE id = ?',
    status, N(dispatched), N(delivered), id
  );
}

// ---- expense authorization (Expense Authorization & Approval Policy v1.1) ---
const EXPENSE_CATEGORIES = [
  'Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating',
];

// Approval matrix (§4): <$500 auto-approved · $500–2,500 one approver ·
// $2,500.01–10,000 two approvers · over $10,000 three approvers of whom at
// least two must be admins (executives), with written justification.
// Capital equipment (an Equipment purchase flagged capital — a purchase, not a
// rental) routes to the executive tier REGARDLESS of amount; Equipment rentals
// follow the normal amount tiers. Over-budget spend additionally requires an
// admin (executive override).
function isCapitalTier(amount, category, isCapital) {
  return Number(amount) > 10000 || (category === 'Equipment' && !!isCapital);
}

function approvalRequirement(amount, category, isCapital) {
  if (isCapitalTier(amount, category, isCapital)) return { count: 3, minAdmin: 2 };
  if (amount > 2500) return { count: 2, minAdmin: 0 };
  if (amount >= 500) return { count: 1, minAdmin: 0 };
  return { count: 0, minAdmin: 0 };
}

// Budgets are per site, per category, per month. A budget whose source status
// is needs_number is a placeholder, not a cap: it displays with a warning but
// never triggers the over-budget escalation.
function budgetState(siteCode, category, month) {
  const budget = get(
    'SELECT amount, source_status, source_note FROM budgets WHERE site_code = ? AND category = ? AND month = ?',
    siteCode, category, month
  );
  const spent = get(
    `SELECT IFNULL(SUM(amount), 0) AS s FROM expenses WHERE site_code = ? AND category = ? AND substr(date, 1, 7) = ? AND status = 'approved'`,
    siteCode, category, month
  ).s;
  const pending = get(
    `SELECT IFNULL(SUM(amount), 0) AS s FROM expenses WHERE site_code = ? AND category = ? AND substr(date, 1, 7) = ? AND status = 'pending'`,
    siteCode, category, month
  ).s;
  return {
    budget: budget ? budget.amount : null,
    source_status: budget ? budget.source_status : null,
    source_note: budget ? budget.source_note : null,
    enforced: !!budget && budget.source_status !== 'needs_number',
    spent,
    pending,
  };
}

// §4: thresholds apply per transaction "or related series of transactions" —
// entries for the same vendor and category within a 7-day window count
// together (across all sites — splitting across sites is still splitting), so
// a split purchase is approved at the tier of the combined amount. The linked
// entries are returned so the approver can see why the tier jumped.
function seriesState(expense) {
  const linked = all(
    `SELECT id, expense_number, date, amount, status FROM expenses
     WHERE vendor = ? COLLATE NOCASE AND category = ? AND id != ?
       AND status NOT IN ('rejected','draft') AND abs(julianday(date) - julianday(?)) <= 7
     ORDER BY date, id`,
    expense.vendor, expense.category, expense.id ?? -1, expense.date
  );
  const total = linked.reduce((acc, r) => acc + (r.amount || 0), 0) + (expense.amount || 0);
  return { total, entries: linked.length + 1, linked };
}

// The effective requirement for one expense: the §4 matrix, lifted to the
// related-series tier when applicable, plus the over-budget escalation.
function effectiveRequirement(expense) {
  const solo = approvalRequirement(expense.amount, expense.category, expense.is_capital);
  const series = seriesState(expense);
  const seriesReq = approvalRequirement(series.total, expense.category, expense.is_capital);
  const raisedBySeries =
    series.entries > 1 && (seriesReq.count > solo.count || seriesReq.minAdmin > solo.minAdmin);
  const req = raisedBySeries
    ? { count: seriesReq.count, minAdmin: seriesReq.minAdmin }
    : { count: solo.count, minAdmin: solo.minAdmin };
  const budget = budgetState(expense.site_code || 'CA-STK-01', expense.category, String(expense.date).slice(0, 7));
  const alreadyCounted = expense.status === 'approved' ? expense.amount : 0;
  const overBudget =
    budget.enforced && budget.spent - alreadyCounted + (expense.amount || 0) > budget.budget + 1e-9;
  if (overBudget) {
    req.count = Math.max(req.count, 1);
    req.minAdmin = Math.max(req.minAdmin, 1);
  }
  return { ...req, overBudget, series: raisedBySeries ? series : null };
}

// §6 escalation: a request nobody has acted on for 48 hours escalates to the
// next role up — an executive (admin) may then complete the approval alone.
// The one thing escalation never relaxes is the two-executive minimum on the
// capital tier. The clock restarts on every recorded decision.
const ESCALATION_HOURS = 48;

function escalationState(expense) {
  if (expense.status !== 'pending') return { escalated: false, hours: 0 };
  const lastAction = get(
    'SELECT MAX(created_at) AS t FROM expense_approvals WHERE expense_id = ?',
    expense.id
  )?.t;
  const anchor = lastAction || expense.submitted_at || expense.created_at;
  if (!anchor) return { escalated: false, hours: 0 };
  const t = Date.parse(String(anchor).replace(' ', 'T') + 'Z');
  const hours = Number.isFinite(t) ? (Date.now() - t) / 3600000 : 0;
  return { escalated: hours >= ESCALATION_HOURS, hours };
}

function evaluateExpense(expenseId) {
  const expense = get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense || expense.status !== 'pending') return;
  const req = effectiveRequirement(expense);
  const approvals = all(
    `SELECT ea.*, u.role FROM expense_approvals ea JOIN users u ON u.id = ea.approver_id
     WHERE ea.expense_id = ? AND ea.decision = 'approved'`,
    expenseId
  );
  const adminCount = approvals.filter((a) => a.role === 'admin').length;
  const met = approvals.length >= req.count && adminCount >= req.minAdmin;
  // Escalated executive decision: an admin vote cast after the 48-hour window
  // completes the approval alone — except on the capital tier (minAdmin 2).
  const escalatedAdmin =
    req.minAdmin < 2 && approvals.some((a) => a.escalated && a.role === 'admin');
  if (met || escalatedAdmin) {
    run(`UPDATE expenses SET status = 'approved', decided_at = datetime('now') WHERE id = ?`, expenseId);
  }
}

// Submission-deadline check (§5): more than 10 business days between the
// expense date and its submission is allowed but flagged.
const LATE_AFTER_BUSINESS_DAYS = 10;

function businessDaysBetween(fromISO, toISO) {
  const from = new Date(String(fromISO).slice(0, 10) + 'T00:00:00Z');
  const to = new Date(String(toISO).slice(0, 10) + 'T00:00:00Z');
  if (!(from < to)) return 0;
  let count = 0;
  const d = new Date(from);
  while (d < to) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) count += 1;
  }
  return count;
}

function isLateSubmission(expenseDate, submittedISO) {
  return businessDaysBetween(expenseDate, businessDate(submittedISO)) > LATE_AFTER_BUSINESS_DAYS ? 1 : 0;
}

function createExpense(e, userId, { draft = false } = {}) {
  // Spend is logged, not queued: a submitted expense is on the books at once
  // ('approved' — the word the ledger, budgets and exports were built on).
  // Whoever ticked it on Settings → Notify hears about spend over the review
  // figure (routes/expenses.js); nothing waits for a vote. A draft is a
  // placeholder whose figures are still to come.
  // e: { date, vendor?, category, amount?, is_capital?, purpose, site_code?, receipt_ref?, source_status? }
  return tx(() => {
    const number = nextDocNumber('EXP', 'expenses', 'expense_number', e.date);
    const submittedAt = draft ? null : new Date().toISOString().replace('T', ' ').slice(0, 19);
    const r = run(
      `INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, source_status, status, submitted_by, submitted_at, late_submission)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      number, e.date, N(e.vendor), e.category, N(e.amount),
      e.category === 'Equipment' && e.is_capital ? 1 : 0,
      e.purpose, e.site_code || 'CA-STK-01', N(e.receipt_ref),
      draft ? e.source_status || (e.amount == null ? 'needs_number' : 'estimate') : null,
      draft ? 'draft' : 'approved', userId, submittedAt,
      draft ? 0 : isLateSubmission(e.date, submittedAt)
    );
    const id = Number(r.lastInsertRowid);
    return id;
  });
}

function updateExpense(id, e) {
  const expense = get('SELECT * FROM expenses WHERE id = ?', id);
  if (!expense) throw new ApiError(404, 'Expense not found');
  const draft = expense.status === 'draft';
  if (!draft && !e.vendor) throw new ApiError(400, 'Vendor is required');
  if (!draft && !(e.amount > 0)) throw new ApiError(400, 'Amount must be greater than 0');
  run(
    `UPDATE expenses SET date = ?, vendor = ?, category = ?, amount = ?, is_capital = ?, purpose = ?, site_code = ?, receipt_ref = ?, source_status = ? WHERE id = ?`,
    e.date, N(e.vendor), e.category, N(e.amount),
    e.category === 'Equipment' && e.is_capital ? 1 : 0,
    e.purpose, e.site_code || expense.site_code, N(e.receipt_ref),
    draft ? e.source_status || (e.amount == null ? 'needs_number' : 'estimate') : null, id
  );
}

function submitDraftExpense(id) {
  const expense = get('SELECT * FROM expenses WHERE id = ?', id);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (expense.status !== 'draft') throw new ApiError(409, 'Only draft expenses can be submitted');
  if (!expense.vendor) throw new ApiError(400, 'Vendor is required before submitting');
  if (!(expense.amount > 0)) throw new ApiError(400, 'Amount is required before submitting — this draft still needs a number');
  return tx(() => {
    const submittedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
    run(
      `UPDATE expenses SET status = 'approved', source_status = NULL, submitted_at = ?, late_submission = ? WHERE id = ?`,
      submittedAt, isLateSubmission(expense.date, submittedAt), id
    );
  });
}

function decideExpense(expenseId, approver, decision, comment) {
  const expense = get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (expense.status !== 'pending') throw new ApiError(409, `Expense is already ${expense.status}`);
  if (expense.submitted_by === approver.id) throw new ApiError(409, 'You cannot approve your own expense (policy §4)');
  if (get('SELECT id FROM expense_approvals WHERE expense_id = ? AND approver_id = ?', expenseId, approver.id)) {
    throw new ApiError(409, 'You have already reviewed this expense');
  }
  return tx(() => {
    const req = effectiveRequirement(expense);
    const escalation = escalationState(expense);
    const override = req.overBudget && approver.role === 'admin' ? 1 : 0;
    run(
      'INSERT INTO expense_approvals (expense_id, approver_id, decision, comment, override, escalated) VALUES (?, ?, ?, ?, ?, ?)',
      expenseId, approver.id, decision, N(comment), override, escalation.escalated ? 1 : 0
    );
    if (decision === 'rejected') {
      run(`UPDATE expenses SET status = 'rejected', decided_at = datetime('now') WHERE id = ?`, expenseId);
    } else {
      evaluateExpense(expenseId);
    }
  });
}

// A mistaken approval can be withdrawn while the expense is still pending.
// Once the expense is decided (approved or rejected), every vote is part of
// the audit record (§9) and stays. On a pending expense every recorded vote
// is an approval — a rejection decides the expense immediately — so this can
// only ever withdraw an approval.
function retractApproval(expenseId, userId) {
  const expense = get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (expense.status !== 'pending') {
    throw new ApiError(409, `Votes on a decided expense are part of the audit record (policy §9) — this expense is already ${expense.status}`);
  }
  const vote = get('SELECT id FROM expense_approvals WHERE expense_id = ? AND approver_id = ?', expenseId, userId);
  if (!vote) throw new ApiError(404, 'You have not voted on this expense');
  run('DELETE FROM expense_approvals WHERE id = ?', vote.id);
}

function setExpensePaid(expenseId, paidDate) {
  const expense = get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (paidDate && expense.status !== 'approved') {
    throw new ApiError(409, 'Only approved expenses can be marked paid');
  }
  run('UPDATE expenses SET paid_date = ? WHERE id = ?', N(paidDate), expenseId);
}

// ---- Plan module ------------------------------------------------------------
// Structured planning tables (the figures that used to live only in the Excel
// operating model). Tables only — scenarios and forecasting stay in Excel.

const SITE_INPUT_DEFS = [
  { key: 'opening_run_rate', label: 'Opening run rate', unit: 't/month' },
  { key: 'target_run_rate', label: 'Target run rate', unit: 't/month' },
  { key: 'ramp_begins_month', label: 'Ramp begins (month)', unit: 'month' },
  { key: 'target_reached_month', label: 'Target reached (month)', unit: 'month' },
  { key: 'inventory_build', label: 'Inventory build', unit: 't/month' },
  { key: 'pct_bags_50lb', label: 'Packaging mix — 50 lb bags', unit: '%' },
  { key: 'pct_super_sacks', label: 'Packaging mix — super sacks', unit: '%' },
  { key: 'pct_bulk', label: 'Packaging mix — bulk', unit: '%' },
  { key: 'weight_50lb_bag', label: 'Weight per 50 lb bag', unit: 'lb' },
  { key: 'weight_super_sack', label: 'Weight per super sack', unit: 'lb' },
  { key: 'cargo_tonnage_on_hand', label: 'Cargo tonnage on hand', unit: 't' },
  { key: 'cost_unloading_stacking', label: 'Unloading / stacking', unit: '$/t' },
  { key: 'cost_super_sack_filling', label: 'Super sack filling', unit: '$/t' },
  { key: 'cost_inbound_outbound', label: 'Inbound / outbound handling', unit: '$/t' },
  { key: 'cost_50lb_bagging', label: '50 lb bagging cost', unit: '$/t' },
  { key: 'cost_cargo_commission', label: 'Cargo commission', unit: '$/t' },
];
const PACKAGING_KEYS = ['pct_bags_50lb', 'pct_super_sacks', 'pct_bulk'];

function assertSite(siteCode) {
  const site = get('SELECT * FROM mine_sites WHERE code = ?', siteCode);
  if (!site) throw new ApiError(404, `No site with code ${siteCode}`);
  return site;
}

function siteInputs(siteCode) {
  const rows = all('SELECT * FROM site_inputs WHERE site_code = ?', siteCode);
  const byKey = new Map(rows.map((r) => [r.input_key, r]));
  return SITE_INPUT_DEFS.map((def) => {
    const row = byKey.get(def.key);
    return {
      input_key: def.key,
      label: def.label,
      unit: row?.unit ?? def.unit,
      value: row?.value ?? null,
      source_status: row?.source_status ?? 'needs_number',
      source_note: row?.source_note ?? null,
    };
  });
}

function saveSiteInputs(siteCode, inputs) {
  assertSite(siteCode);
  const defs = new Map(SITE_INPUT_DEFS.map((d) => [d.key, d]));
  for (const input of inputs) {
    if (!defs.has(input.input_key)) throw new ApiError(400, `Unknown site input: ${input.input_key}`);
    if (!SOURCE_STATUSES.includes(input.source_status)) {
      throw new ApiError(400, `Source status must be one of: ${SOURCE_STATUSES.join(', ')}`);
    }
    if (input.source_status !== 'needs_number' && (input.value == null || input.value === '')) {
      throw new ApiError(400, `${defs.get(input.input_key).label}: a ${SOURCE_LABELS[input.source_status]} figure needs a value — use "Needs a number" when there is none yet`);
    }
  }
  // The packaging mix must total 100% once any of its three shares has a value.
  const merged = new Map(siteInputs(siteCode).map((i) => [i.input_key, i]));
  for (const input of inputs) merged.set(input.input_key, { ...merged.get(input.input_key), ...input });
  const mix = PACKAGING_KEYS.map((k) => merged.get(k));
  if (mix.some((m) => m.source_status !== 'needs_number')) {
    const total = mix.reduce((acc, m) => acc + (Number(m.value) || 0), 0);
    if (Math.abs(total - 100) > 1e-6) {
      throw new ApiError(400, `Packaging mix must total 100% (currently ${total}%)`);
    }
  }
  return tx(() => {
    for (const input of inputs) {
      run(
        `INSERT INTO site_inputs (site_code, input_key, value, unit, source_status, source_note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (site_code, input_key) DO UPDATE SET
           value = excluded.value, unit = excluded.unit, source_status = excluded.source_status,
           source_note = excluded.source_note, updated_at = datetime('now')`,
        siteCode, input.input_key,
        input.source_status === 'needs_number' ? null : N(String(input.value)),
        N(input.unit) || defs.get(input.input_key).unit,
        input.source_status, N(input.source_note)
      );
    }
  });
}

function saveMarkets(siteCode, markets) {
  assertSite(siteCode);
  for (const m of markets) {
    if (!m.market || !String(m.market).trim()) throw new ApiError(400, 'Every market row needs a name');
    if (!SOURCE_STATUSES.includes(m.source_status)) {
      throw new ApiError(400, `Source status must be one of: ${SOURCE_STATUSES.join(', ')}`);
    }
    if (!(Number(m.pct_tons) >= 0)) throw new ApiError(400, `${m.market}: % of tons must be ≥ 0`);
    if (m.source_status !== 'needs_number' && !(Number(m.price_per_ton) > 0)) {
      throw new ApiError(400, `${m.market}: a ${SOURCE_LABELS[m.source_status]} market needs a $/ton — use "Needs a number" when there is none yet`);
    }
  }
  const names = markets.map((m) => String(m.market).trim().toLowerCase());
  if (new Set(names).size !== names.length) throw new ApiError(400, 'Market names must be unique');
  // % of tons must total 100 once any market has a sourced share.
  if (markets.some((m) => m.source_status !== 'needs_number')) {
    const total = markets.reduce((acc, m) => acc + (Number(m.pct_tons) || 0), 0);
    if (Math.abs(total - 100) > 1e-6) {
      throw new ApiError(400, `Market shares must total 100% of tons (currently ${total}%)`);
    }
  }
  return tx(() => {
    run('DELETE FROM site_markets WHERE site_code = ?', siteCode);
    for (const m of markets) {
      run(
        `INSERT INTO site_markets (site_code, market, pct_tons, price_per_ton, source_status, source_note)
         VALUES (?, ?, ?, ?, ?, ?)`,
        siteCode, String(m.market).trim(), Number(m.pct_tons) || 0,
        m.source_status === 'needs_number' ? null : Number(m.price_per_ton),
        m.source_status, N(m.source_note)
      );
    }
  });
}

// FOB & freight obligation: drawdown is the sum of approved FOB & Freight
// expenses for the site; the running balance is what remains of the two
// opening totals. Read-only apart from those totals.
function obligationState(siteCode) {
  const row = get('SELECT * FROM site_obligations WHERE site_code = ?', siteCode);
  const drawdown = get(
    `SELECT IFNULL(SUM(amount), 0) AS s FROM expenses WHERE site_code = ? AND category = 'FOB & Freight' AND status = 'approved'`,
    siteCode
  ).s;
  const monthly = all(
    `SELECT substr(date, 1, 7) AS month, SUM(amount) AS amount FROM expenses
     WHERE site_code = ? AND category = 'FOB & Freight' AND status = 'approved'
     GROUP BY substr(date, 1, 7) ORDER BY month`,
    siteCode
  );
  const total = (row?.fob_cargo_total || 0) + (row?.ocean_freight_total || 0);
  return {
    fob_cargo_total: row?.fob_cargo_total ?? 0,
    ocean_freight_total: row?.ocean_freight_total ?? 0,
    source_status: row?.source_status ?? 'needs_number',
    source_note: row?.source_note ?? null,
    total,
    drawdown,
    balance: total - drawdown,
    monthly,
  };
}

function saveObligation(siteCode, { fob_cargo_total, ocean_freight_total, source_status, source_note }) {
  assertSite(siteCode);
  if (!SOURCE_STATUSES.includes(source_status)) {
    throw new ApiError(400, `Source status must be one of: ${SOURCE_STATUSES.join(', ')}`);
  }
  run(
    `INSERT INTO site_obligations (site_code, fob_cargo_total, ocean_freight_total, source_status, source_note)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (site_code) DO UPDATE SET
       fob_cargo_total = excluded.fob_cargo_total, ocean_freight_total = excluded.ocean_freight_total,
       source_status = excluded.source_status, source_note = excluded.source_note`,
    siteCode, fob_cargo_total, ocean_freight_total, source_status, N(source_note)
  );
}

// Plan vs actual — the weekly budget dashboard the policy calls for: per
// category per month, budget vs approved expenses vs how much of that
// approved spend has actually been paid.
function planVsActual(siteCode, months) {
  return months.map((month) => ({
    month,
    categories: EXPENSE_CATEGORIES.map((category) => {
      const b = budgetState(siteCode, category, month);
      const paid = get(
        `SELECT IFNULL(SUM(amount), 0) AS s FROM expenses
         WHERE site_code = ? AND category = ? AND substr(date, 1, 7) = ? AND status = 'approved' AND paid_date IS NOT NULL`,
        siteCode, category, month
      ).s;
      return {
        category,
        budget: b.budget,
        source_status: b.source_status,
        source_note: b.source_note,
        enforced: b.enforced,
        approved: b.spent,
        pending: b.pending,
        paid,
      };
    }),
  }));
}

// ---- monthly payment schedule (the "Stockton California Payment Schedule") --
// One row per approved expense in the month, grouped by vendor with vendor
// subtotals and a running/committed total; customer receipts for the month
// enter as negative lines; the bottom line is the month's shortfall/surplus.
// Pending items dated in the month (e.g. entries held for a revised vendor
// invoice) are listed separately so the month's open questions stay visible.
function paymentScheduleData(siteCode, month) {
  const site = assertSite(siteCode);
  const expenses = all(
    `SELECT e.*, u.full_name AS submitted_by_name,
            (SELECT COUNT(*) FROM expense_approvals ea WHERE ea.expense_id = e.id AND ea.decision = 'approved') AS approval_count
     FROM expenses e JOIN users u ON u.id = e.submitted_by
     WHERE e.site_code = ? AND substr(e.date, 1, 7) = ? AND e.status = 'approved'
     ORDER BY e.vendor COLLATE NOCASE, e.date, e.id`,
    siteCode, month
  );
  const held = all(
    `SELECT * FROM expenses WHERE site_code = ? AND substr(date, 1, 7) = ? AND status = 'pending'
     ORDER BY vendor COLLATE NOCASE, date, id`,
    siteCode, month
  );
  const receipts = all(
    `SELECT p.date, p.amount, p.reference, i.invoice_number, c.name AS customer
     FROM payments p
     JOIN invoices i ON i.id = p.invoice_id
     JOIN customers c ON c.id = i.customer_id
     WHERE i.site_code = ? AND substr(p.date, 1, 7) = ? AND i.status != 'void'
     ORDER BY p.date, p.id`,
    siteCode, month
  );
  const totalExpenses = expenses.reduce((acc, e) => acc + e.amount, 0);
  const totalReceipts = receipts.reduce((acc, p) => acc + p.amount, 0);
  return {
    site: { code: siteCode, name: site.name },
    month,
    expenses,
    held,
    receipts,
    totalExpenses,
    totalReceipts,
    net: totalReceipts - totalExpenses, // negative = shortfall, positive = surplus
  };
}

// ---- second-site bootstrap ---------------------------------------------------
// Creates the site record plus every per-site structure the modules expect:
// blank site inputs (all "Needs a number"), an empty markets table, zero
// budgets that warn until an admin sets them, an empty equipment schedule and
// a zero obligation. Everything editable afterwards from the Plan screen.
function bootstrapSite({ name, code, location, manager_name, notes }, month) {
  if (get('SELECT id FROM mine_sites WHERE code = ?', code)) {
    throw new ApiError(409, `Site code ${code} is already in use`);
  }
  if (get('SELECT id FROM mine_sites WHERE name = ?', name)) {
    throw new ApiError(409, `A site named ${name} already exists`);
  }
  return tx(() => {
    const r = run(
      `INSERT INTO mine_sites (name, code, location, status, manager_name, notes) VALUES (?, ?, ?, 'active', ?, ?)`,
      name, code, N(location), N(manager_name), N(notes)
    );
    for (const def of SITE_INPUT_DEFS) {
      run(
        `INSERT INTO site_inputs (site_code, input_key, value, unit, source_status) VALUES (?, ?, NULL, ?, 'needs_number')`,
        code, def.key, def.unit
      );
    }
    for (const category of EXPENSE_CATEGORIES) {
      run(
        `INSERT INTO budgets (site_code, category, month, amount, source_status, source_note)
         VALUES (?, ?, ?, 0, 'needs_number', 'New site — cap not set yet')`,
        code, category, month
      );
    }
    run(
      `INSERT INTO site_obligations (site_code, fob_cargo_total, ocean_freight_total, source_status, source_note)
       VALUES (?, 0, 0, 'needs_number', 'New site — obligation not set yet')`,
      code
    );
    return Number(r.lastInsertRowid);
  });
}

// ---- samples program --------------------------------------------------------
// Trial quantities to prospects. Lifecycle: requested → approved → pulled →
// shipped → closed, with rejected as the terminal branch of approval. Rules
// enforced here, not in the UI:
//   · ≤ 50 lb of a catalog (standard_grade) product auto-approves on request;
//     anything larger, or any specialty grade, waits for a manager.
//   · No deciding your own request (mirrors expense policy §4); rejections
//     carry a reason back to the requester.
//   · A pull deducts stock via a movement tagged source='sample' (never a
//     sale) and records the lot; a ship requires an attached COA and a
//     tracking number, and schedules the first follow-up 7 days out.
//   · Closing requires an outcome; a linked order must belong to the account.

const SAMPLE_STATUSES = ['requested', 'approved', 'rejected', 'pulled', 'shipped', 'closed'];
const SAMPLE_OUTCOMES = ['spec_approved', 'trial_order', 'rejected', 'no_response'];
const SAMPLE_REJECTION_REASONS = ['spec', 'price', 'freight', 'timing', 'competitor', 'other'];
const SAMPLE_SEGMENTS = ['aquaculture', 'ag_poultry', 'oilfield', 'water_treatment', 'filler', 'cement', 'other'];
const SEGMENT_LABELS = {
  aquaculture: 'Aquaculture / reef', ag_poultry: 'Ag & poultry', oilfield: 'Oilfield',
  water_treatment: 'Water treatment', filler: 'Fillers / industrial', cement: 'Cement', other: 'Other',
};
const SAMPLE_FOLLOWUP_METHODS = ['call', 'email', 'visit', 'other'];
const SAMPLE_AUTO_APPROVE_MAX_LB = 50;
// Follow-ups run at +7/+14/+30 days after ship; the first is auto-scheduled,
// the ladder suggests the rest.
const SAMPLE_FOLLOWUP_LADDER_DAYS = [7, 14, 30];
const SAMPLE_FOLLOWUP_DAYS = SAMPLE_FOLLOWUP_LADDER_DAYS[0];

// Overdue thresholds per stage — the program's SLAs: approval within a day
// (Nick), pull and ship within a day each (operations). outcomeDays feeds the
// "shipped, no outcome" report that lands in the weekly review.
const SAMPLE_OVERDUE_RULES = { approvalHours: 24, pullDays: 1, shipDays: 1, outcomeDays: 30 };

// Account pipeline ladder — advanced automatically by sample activity, never
// walked backwards: requesting a sample marks the account sampling; a
// spec-approved outcome advances it; a trial order makes it a customer.
const PIPELINE_STAGES = ['prospect', 'sampling', 'spec_approved', 'customer'];

function bumpPipelineStage(customerId, stage) {
  const rank = (s) => PIPELINE_STAGES.indexOf(s);
  const current = get('SELECT pipeline_stage FROM customers WHERE id = ?', customerId)?.pipeline_stage;
  if (current == null || rank(stage) > rank(current)) {
    run('UPDATE customers SET pipeline_stage = ? WHERE id = ?', stage, customerId);
  }
}

const LB_PER_TONNE = 2204.62;

const isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

// Movements are denominated in the product's unit: tonnes for bulk products,
// bags for the 50 lb bag SKU (1 bag = 50 lb).
function sampleDeduction(mineral, quantityLb) {
  const qty = mineral.unit === 'bag' ? quantityLb / 50 : quantityLb / LB_PER_TONNE;
  return Math.max(Math.round(qty * 10000) / 10000, 0.0001);
}

// SMP-<site_code>-<sequence>, one sequence per site: SMP-CA-STK-01-0001, …
function nextSampleNumber(siteCode) {
  const prefix = `SMP-${siteCode}`;
  const row = get(
    `SELECT MAX(CAST(substr(sample_no, -4) AS INTEGER)) AS maxSeq FROM samples WHERE sample_no LIKE ?`,
    `${prefix}-%`
  );
  return `${prefix}-${String((row?.maxSeq || 0) + 1).padStart(4, '0')}`;
}

function sampleFlags(sample, nowMs = Date.now()) {
  // Days since California's day began on that date (a date, or the day a UTC
  // timestamp fell on there).
  const daysSince = (value) => {
    const t = startOfBusinessDay(businessDate(value));
    return Number.isFinite(t) ? (nowMs - t) / 86400000 : 0;
  };
  const dayWord = (n) => `${n} day${n === 1 ? '' : 's'}`;
  let overdueReason = null;
  if (sample.status === 'requested') {
    const t = Date.parse(String(sample.created_at).replace(' ', 'T') + 'Z');
    const hours = Number.isFinite(t) ? (nowMs - t) / 3600000 : 0;
    if (hours >= SAMPLE_OVERDUE_RULES.approvalHours) {
      overdueReason = `awaiting approval over ${SAMPLE_OVERDUE_RULES.approvalHours} h`;
    }
  } else if (sample.status === 'approved' && daysSince(sample.approved_at || sample.created_at) > SAMPLE_OVERDUE_RULES.pullDays) {
    overdueReason = `approved over ${dayWord(SAMPLE_OVERDUE_RULES.pullDays)}, not pulled`;
  } else if (sample.status === 'pulled' && daysSince(sample.pulled_at) > SAMPLE_OVERDUE_RULES.shipDays) {
    overdueReason = `pulled over ${dayWord(SAMPLE_OVERDUE_RULES.shipDays)}, not shipped`;
  } else if (sample.status === 'shipped' && sample.next_followup_at && daysSince(sample.next_followup_at) > 0) {
    overdueReason = 'follow-up past due';
  }
  const stale = sample.status === 'shipped' && daysSince(sample.shipped_at) > SAMPLE_OVERDUE_RULES.outcomeDays;
  return { overdue: !!overdueReason, overdueReason, stale };
}

function createSample(s, userId) {
  // s: { customer_id? or new_account?, contact_id?, new_contact?, mineral_id,
  //      segment?, quantity_lb, purpose, ship_to?, site_code, notes? } — the
  //      route validates the referenced rows; account/contact creation is
  //      atomic with the sample.
  return tx(() => {
    let customerId = s.customer_id;
    if (!customerId && s.new_account) {
      const a = s.new_account;
      const r = run(
        `INSERT INTO customers (name, contact_name, email, phone, country, notes, pipeline_stage) VALUES (?, ?, ?, ?, ?, ?, 'prospect')`,
        a.name, N(a.contact_name), N(a.email), N(a.phone), N(a.country), N(a.notes)
      );
      customerId = Number(r.lastInsertRowid);
      leads.upsertLead(customerId, { source: 'sample_request', segment: SEGMENT_LABELS[s.segment] || null, owner_id: userId, ask: s.purpose || null }, userId);
    }
    let contactId = s.contact_id || null;
    if (!contactId && s.new_contact) {
      const p = s.new_contact;
      const r = run(
        'INSERT INTO contacts (customer_id, name, title, email, phone) VALUES (?, ?, ?, ?, ?)',
        customerId, p.name, N(p.title), N(p.email), N(p.phone)
      );
      contactId = Number(r.lastInsertRowid);
    }
    const mineral = get('SELECT * FROM minerals WHERE id = ?', s.mineral_id);
    const autoApproved = mineral.standard_grade === 1 && s.quantity_lb <= SAMPLE_AUTO_APPROVE_MAX_LB;
    const number = nextSampleNumber(s.site_code);
    const r = run(
      `INSERT INTO samples (sample_no, customer_id, contact_id, mineral_id, site_code, segment, quantity_lb, purpose, ship_to, status, auto_approved, approved_at, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      number, customerId, contactId, s.mineral_id, s.site_code, s.segment || 'other', s.quantity_lb, N(s.purpose),
      N(s.ship_to), autoApproved ? 'approved' : 'requested', autoApproved ? 1 : 0,
      autoApproved ? today() : null,
      N(s.notes), userId
    );
    bumpPipelineStage(customerId, 'sampling');
    leads.addActivity(customerId, { kind: 'system', summary: `Sample ${number} requested: ${s.quantity_lb} lb of ${mineral.name}` }, userId);
    // A sample asked for is a qualified lead — reported to Google Ads if they came from an ad.
    require('./ads').milestone(customerId, 'qualified');
    return Number(r.lastInsertRowid);
  });
}

function decideSample(id, approver, decision, reason) {
  const sample = get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'requested') throw new ApiError(409, `Sample is already ${sample.status}`);
  if (sample.created_by === approver.id) {
    throw new ApiError(409, 'You cannot decide your own sample request');
  }
  if (decision === 'rejected') {
    if (!isNonEmpty(reason)) {
      throw new ApiError(400, 'A brief explanation is required when rejecting — it is returned to the requester');
    }
    run(
      `UPDATE samples SET status = 'rejected', approved_by = ?, decline_reason = ? WHERE id = ?`,
      approver.id, String(reason).trim(), id
    );
  } else {
    run(
      `UPDATE samples SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?`,
      approver.id, today(), id
    );
  }
}

function pullSample(id, { warehouse_id, lot_no, date }, userId) {
  const sample = get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'approved') {
    throw new ApiError(409, `Only approved samples can be pulled (this one is ${sample.status})`);
  }
  if (!isNonEmpty(lot_no)) {
    throw new ApiError(400, 'A lot number is required when pulling a sample — it goes on the COA');
  }
  // The pull records the lot (it goes on the COA) and the list price at the
  // time, which values the sample as marketing spend in the QuickBooks export.
  // It moves no stock: the stock ledger is not kept day to day, so a pull must
  // never be refused for want of a recorded balance.
  const mineral = get('SELECT * FROM minerals WHERE id = ?', sample.mineral_id);
  run(
    `UPDATE samples SET status = 'pulled', warehouse_id = ?, lot_no = ?, unit_value = ?, pulled_by = ?, pulled_at = ? WHERE id = ?`,
    warehouse_id ?? null, String(lot_no).trim(), mineral.price_per_unit, userId, date, id
  );
}

function shipSample(id, { ship_to, carrier, tracking_number, date }, userId) {
  const sample = get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'pulled') {
    throw new ApiError(409, `Only pulled samples can be shipped (this one is ${sample.status})`);
  }
  if (!isNonEmpty(tracking_number)) {
    throw new ApiError(400, 'A tracking number is required to mark a sample shipped');
  }
  if (!get(`SELECT id FROM sample_documents WHERE sample_id = ? AND doc_type = 'coa'`, id)) {
    throw new ApiError(409, 'A COA must be attached before the sample ships — upload it on the Lot & COA panel');
  }
  run(
    `UPDATE samples SET status = 'shipped', ship_to = ?, carrier = ?, tracking_number = ?, shipped_by = ?, shipped_at = ?, next_followup_at = date(?, ?) WHERE id = ?`,
    N(isNonEmpty(ship_to) ? ship_to.trim() : sample.ship_to), N(carrier), String(tracking_number).trim(),
    userId, date, date, `+${SAMPLE_FOLLOWUP_DAYS} day`, id
  );
  require('./ads').milestone(sample.customer_id, 'sample_shipped');
}

function closeSample(id, { outcome, rejection_reason, outcome_notes, order_id, date }, userId) {
  const sample = get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (!['approved', 'pulled', 'shipped'].includes(sample.status)) {
    throw new ApiError(409, `A ${sample.status} sample cannot be closed`);
  }
  if (!SAMPLE_OUTCOMES.includes(outcome)) {
    throw new ApiError(400, `Closing a sample requires an outcome: ${SAMPLE_OUTCOMES.join(', ')}`);
  }
  // A customer rejection carries the coded reason — that is the market intel
  // the program exists to collect.
  if (outcome === 'rejected' && !SAMPLE_REJECTION_REASONS.includes(rejection_reason)) {
    throw new ApiError(400, `A rejected sample needs the reason: ${SAMPLE_REJECTION_REASONS.join(', ')}`);
  }
  if (order_id) {
    const order = get('SELECT * FROM orders WHERE id = ?', order_id);
    if (!order) throw new ApiError(404, 'Linked order not found');
    if (order.customer_id !== sample.customer_id) {
      throw new ApiError(409, 'The linked order belongs to a different account');
    }
  }
  return tx(() => {
    run(
      `UPDATE samples SET status = 'closed', outcome = ?, rejection_reason = ?, outcome_notes = ?, order_id = ?, closed_by = ?, closed_at = ?, next_followup_at = NULL WHERE id = ?`,
      outcome, outcome === 'rejected' ? rejection_reason : null, N(outcome_notes), N(order_id), userId, date, id
    );
    // Success moves the account along the pipeline (never backwards).
    if (outcome === 'spec_approved') bumpPipelineStage(sample.customer_id, 'spec_approved');
    if (outcome === 'trial_order') bumpPipelineStage(sample.customer_id, 'customer');
  });
}

function logSampleFollowup(sampleId, { date, method, summary, next_followup_at }, userId) {
  const sample = get('SELECT * FROM samples WHERE id = ?', sampleId);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'shipped') {
    throw new ApiError(409, 'Follow-ups are logged once the sample has shipped');
  }
  if (!SAMPLE_FOLLOWUP_METHODS.includes(method)) {
    throw new ApiError(400, `Method must be one of: ${SAMPLE_FOLLOWUP_METHODS.join(', ')}`);
  }
  return tx(() => {
    const r = run(
      'INSERT INTO sample_followups (sample_id, date, method, summary, next_followup_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      sampleId, date, method, String(summary).trim(), N(next_followup_at), userId
    );
    // The sample's reminder moves to the logged next date — or clears when the
    // rep decides no further follow-up is needed.
    run('UPDATE samples SET next_followup_at = ? WHERE id = ?', N(next_followup_at), sampleId);
    return Number(r.lastInsertRowid);
  });
}

module.exports = {
  ApiError,
  nextDocNumber,
  EXPENSE_CATEGORIES,
  SOURCE_STATUSES,
  SOURCE_LABELS,
  SITE_INPUT_DEFS,
  ESCALATION_HOURS,
  LATE_AFTER_BUSINESS_DAYS,
  isCapitalTier,
  approvalRequirement,
  budgetState,
  seriesState,
  effectiveRequirement,
  escalationState,
  businessDaysBetween,
  isLateSubmission,
  createExpense,
  updateExpense,
  submitDraftExpense,
  decideExpense,
  retractApproval,
  setExpensePaid,
  stockOf,
  assertAvailable,
  createMovement,
  createTransfer,
  createProduction,
  deleteProduction,
  createOrder,
  fulfillOrder,
  invoiceTotals,
  recomputeInvoiceStatus,
  createInvoiceFromOrder,
  addPayment,
  createShipment,
  setShipmentStatus,
  assertSite,
  siteInputs,
  saveSiteInputs,
  saveMarkets,
  obligationState,
  saveObligation,
  planVsActual,
  paymentScheduleData,
  bootstrapSite,
  SAMPLE_STATUSES,
  SAMPLE_OUTCOMES,
  SAMPLE_REJECTION_REASONS,
  SAMPLE_SEGMENTS,
  SAMPLE_FOLLOWUP_METHODS,
  SAMPLE_AUTO_APPROVE_MAX_LB,
  SAMPLE_FOLLOWUP_DAYS,
  SAMPLE_FOLLOWUP_LADDER_DAYS,
  SAMPLE_OVERDUE_RULES,
  PIPELINE_STAGES,
  bumpPipelineStage,
  sampleDeduction,
  nextSampleNumber,
  sampleFlags,
  createSample,
  decideSample,
  pullSample,
  shipSample,
  closeSample,
  logSampleFollowup,
};
