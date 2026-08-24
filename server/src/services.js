const crypto = require('node:crypto');
const { get, all, run, tx, N } = require('./db');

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
  const inv = get('SELECT status FROM invoices WHERE id = ?', invoiceId);
  if (!inv || inv.status === 'void') return;
  const { total, paid } = invoiceTotals(invoiceId);
  const status = total > 0 && paid >= total - 1e-9 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
  run('UPDATE invoices SET status = ? WHERE id = ?', status, invoiceId);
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

// ---- expense authorization (Expense Authorization & Approval Policy v1.0) ---
const EXPENSE_CATEGORIES = [
  'Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating',
];

// Approval matrix: <$500 auto-approved · $500–2,500 one approver (Site Lead) ·
// $2,500.01–10,000 two approvers · >$10,000, or capital equipment (Equipment
// category over the $2,500 materiality line): three approvers of whom at least
// two must be admins (executives), with written justification. Over-budget spend
// additionally requires an admin (executive override).
function isCapitalTier(amount, category) {
  return amount > 10000 || (category === 'Equipment' && amount > 2500);
}

function approvalRequirement(amount, category) {
  if (isCapitalTier(amount, category)) return { count: 3, minAdmin: 2 };
  if (amount > 2500) return { count: 2, minAdmin: 0 };
  if (amount >= 500) return { count: 1, minAdmin: 0 };
  return { count: 0, minAdmin: 0 };
}

function budgetState(category, month) {
  const budget = get('SELECT amount FROM budgets WHERE category = ? AND month = ?', category, month);
  const spent = get(
    `SELECT IFNULL(SUM(amount), 0) AS s FROM expenses WHERE category = ? AND substr(date, 1, 7) = ? AND status = 'approved'`,
    category, month
  ).s;
  const pending = get(
    `SELECT IFNULL(SUM(amount), 0) AS s FROM expenses WHERE category = ? AND substr(date, 1, 7) = ? AND status = 'pending'`,
    category, month
  ).s;
  return { budget: budget ? budget.amount : null, spent, pending };
}

// §4: thresholds apply per transaction "or related series of transactions" —
// entries for the same vendor and category within a 7-day window count
// together, so a split purchase is approved at the tier of the combined amount.
function seriesState(expense) {
  const row = get(
    `SELECT IFNULL(SUM(amount), 0) AS total, COUNT(*) AS n FROM expenses
     WHERE vendor = ? COLLATE NOCASE AND category = ? AND id != ?
       AND status != 'rejected' AND abs(julianday(date) - julianday(?)) <= 7`,
    expense.vendor, expense.category, expense.id ?? -1, expense.date
  );
  return { total: row.total + expense.amount, entries: row.n + 1 };
}

// The effective requirement for one expense: the §4 matrix, lifted to the
// related-series tier when applicable, plus the over-budget escalation.
function effectiveRequirement(expense) {
  const solo = approvalRequirement(expense.amount, expense.category);
  const series = seriesState(expense);
  const seriesReq = approvalRequirement(series.total, expense.category);
  const raisedBySeries =
    series.entries > 1 && (seriesReq.count > solo.count || seriesReq.minAdmin > solo.minAdmin);
  const req = raisedBySeries
    ? { count: seriesReq.count, minAdmin: seriesReq.minAdmin }
    : { count: solo.count, minAdmin: solo.minAdmin };
  const { budget, spent } = budgetState(expense.category, String(expense.date).slice(0, 7));
  const alreadyCounted = expense.status === 'approved' ? expense.amount : 0;
  const overBudget = budget !== null && spent - alreadyCounted + expense.amount > budget + 1e-9;
  if (overBudget) {
    req.count = Math.max(req.count, 1);
    req.minAdmin = Math.max(req.minAdmin, 1);
  }
  return { ...req, overBudget, series: raisedBySeries ? series : null };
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
  if (approvals.length >= req.count && adminCount >= req.minAdmin) {
    run(`UPDATE expenses SET status = 'approved', decided_at = datetime('now') WHERE id = ?`, expenseId);
  }
}

function createExpense(e, userId) {
  // e: { date, vendor, category, amount, purpose, site_code?, receipt_ref? }
  return tx(() => {
    const number = nextDocNumber('EXP', 'expenses', 'expense_number', e.date);
    const r = run(
      `INSERT INTO expenses (expense_number, date, vendor, category, amount, purpose, site_code, receipt_ref, submitted_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      number, e.date, e.vendor, e.category, e.amount, e.purpose,
      e.site_code || 'CA-STK-01', N(e.receipt_ref), userId
    );
    const id = Number(r.lastInsertRowid);
    evaluateExpense(id); // auto-approves the under-$500, within-budget tier
    return id;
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
    const override = req.overBudget && approver.role === 'admin' ? 1 : 0;
    run(
      'INSERT INTO expense_approvals (expense_id, approver_id, decision, comment, override) VALUES (?, ?, ?, ?, ?)',
      expenseId, approver.id, decision, N(comment), override
    );
    if (decision === 'rejected') {
      run(`UPDATE expenses SET status = 'rejected', decided_at = datetime('now') WHERE id = ?`, expenseId);
    } else {
      evaluateExpense(expenseId);
    }
  });
}

module.exports = {
  ApiError,
  nextDocNumber,
  EXPENSE_CATEGORIES,
  isCapitalTier,
  approvalRequirement,
  budgetState,
  effectiveRequirement,
  createExpense,
  decideExpense,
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
};
