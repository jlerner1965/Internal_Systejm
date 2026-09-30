// Async port of server/src/services.js for D1. Same rules, same messages.
// D1 has no interactive transactions, so each flow does its reads/validation
// first and groups dependent writes into an atomic batch() where partial
// writes would corrupt state.
import { get, all, run, batch, N } from './db.js';
import { today, businessDate, startOfBusinessDay, addDays } from './validate.js';
import * as leads from './leads.js';
import * as ads from './ads.js';
import { round2, LINE_TOTAL, INVOICE_TOTAL, INVOICE_PAID, CENT_TOLERANCE } from './money.js';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const round1 = (x) => Math.round(x * 10) / 10;
export { round2, LINE_TOTAL, INVOICE_TOTAL, INVOICE_PAID, CENT_TOLERANCE } from './money.js';

// ---- numbers that are never reused (WP-4b, DATA-5) ---------------------------
// ORD-2026-0001, INV-2026-0001, … INV, EXP, SMP, ORD and SHP numbers come from doc_sequences, the counter the documents
// module already keeps, not from "highest so far + 1": a voided invoice, or a
// deleted expense or sample, never hands its number to the next one, and a
// customer can never hold two different documents with one number. The counter
// is seeded from the highest number in the table the first time a key is used,
// so existing numbers continue; if the table has since gone past it (an older
// Worker during a rollback), the counter skips what is taken. The claim is a
// compare-and-swap: two simultaneous allocations cannot get the same number.
async function allocateNumber({ key, year, table, column, prefix }) {
  const format = (seq) => `${prefix}${String(seq).padStart(4, '0')}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    // The highest number in use, read every time: a counter row can sit behind
    // the table (the snapshot the documents module primed from, or an older
    // Worker allocating "highest + 1" during a rollback), and a number below
    // the table's highest was somebody's once even if it is free now.
    const used = await get(`SELECT MAX(CAST(substr(${column}, -4) AS INTEGER)) AS maxSeq FROM ${table} WHERE ${column} LIKE ?`, `${prefix}%`);
    const floor = (used?.maxSeq || 0) + 1;
    let row = await get('SELECT next_seq FROM doc_sequences WHERE doc_type = ? AND year = ?', key, year);
    if (!row) {
      await run('INSERT OR IGNORE INTO doc_sequences (doc_type, year, next_seq) VALUES (?, ?, ?)', key, year, floor);
      row = await get('SELECT next_seq FROM doc_sequences WHERE doc_type = ? AND year = ?', key, year);
      if (!row) continue;
    }
    const read = row.next_seq;
    let seq = Math.max(read, floor);
    while (await get(`SELECT 1 AS x FROM ${table} WHERE ${column} = ?`, format(seq))) seq++;
    const claimed = await run(
      'UPDATE doc_sequences SET next_seq = ? WHERE doc_type = ? AND year = ? AND next_seq = ?',
      seq + 1, key, year, read
    );
    if (claimed.changes === 1) return format(seq);
  }
  throw new Error(`Could not allocate a ${prefix} number after 5 attempts`);
}
// The 'invoice' key per year is the one the documents module primes from the
// invoices table (server/src/schema.js primeDocSequences), so both agree.
export const nextInvoiceNumber = (dateStr) => {
  const year = String(dateStr).slice(0, 4);
  return allocateNumber({ key: 'invoice', year: Number(year), table: 'invoices', column: 'invoice_number', prefix: `INV-${year}-` });
};
// Orders and shipments too, now that an admin can delete any of them: a
// deleted order's number is not handed to the next one.
export const nextOrderNumber = (dateStr) => {
  const year = String(dateStr).slice(0, 4);
  return allocateNumber({ key: 'order', year: Number(year), table: 'orders', column: 'order_number', prefix: `ORD-${year}-` });
};
export const nextShipmentNumber = (dateStr) => {
  const year = String(dateStr).slice(0, 4);
  return allocateNumber({ key: 'shipment', year: Number(year), table: 'shipments', column: 'shipment_number', prefix: `SHP-${year}-` });
};
export const nextExpenseNumber = (dateStr) => {
  const year = String(dateStr).slice(0, 4);
  return allocateNumber({ key: 'expense', year: Number(year), table: 'expenses', column: 'expense_number', prefix: `EXP-${year}-` });
};

// Two simultaneous writers can compute the same number; retry on that UNIQUE
// collision, and only that one, instead of failing the request. Any other
// UNIQUE failure (one invoice per quote, say) is the caller's to explain.
export const NUMBER_COLLISION = /UNIQUE constraint failed: \w+\.(invoice_number|expense_number|sample_no|order_number|shipment_number)\b/;
export async function withDocNumberRetry(fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt < 3 && NUMBER_COLLISION.test(String(err?.message))) continue;
      throw err;
    }
  }
}

// ---- stock ------------------------------------------------------------------
export async function stockOf(mineralId, warehouseId) {
  const row = await get(
    `SELECT IFNULL(SUM(CASE type WHEN 'in' THEN quantity WHEN 'out' THEN -quantity ELSE quantity END), 0) AS s
     FROM stock_movements WHERE mineral_id = ? AND warehouse_id = ?`,
    mineralId,
    warehouseId
  );
  return row.s;
}

export async function assertAvailable(mineralId, warehouseId, needed) {
  const current = await stockOf(mineralId, warehouseId);
  if (current - needed < -1e-9) {
    const mineral = await get('SELECT name FROM minerals WHERE id = ?', mineralId);
    const wh = await get('SELECT name FROM warehouses WHERE id = ?', warehouseId);
    throw new ApiError(
      409,
      `Insufficient stock of ${mineral?.name || 'mineral'} at ${wh?.name || 'warehouse'}: ${round1(current)} t available, ${round1(needed)} t needed`
    );
  }
}

const movementInsert = (m, userId) => ({
  sql: `INSERT INTO stock_movements (mineral_id, warehouse_id, type, quantity, date, source, reference, transfer_group, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  params: [
    m.mineral_id, m.warehouse_id, m.type, m.quantity, m.date,
    m.source || 'manual', N(m.reference), N(m.transfer_group), N(m.notes), N(userId),
  ],
});

export async function createMovement(m, userId) {
  const effect = m.type === 'out' ? -m.quantity : m.quantity;
  if (effect < 0) await assertAvailable(m.mineral_id, m.warehouse_id, -effect);
  const stmt = movementInsert(m, userId);
  const r = await run(stmt.sql, ...stmt.params);
  return Number(r.lastInsertRowid);
}

export async function createTransfer({ mineral_id, from_warehouse_id, to_warehouse_id, quantity, date, notes }, userId) {
  await assertAvailable(mineral_id, from_warehouse_id, quantity);
  const group = crypto.randomUUID();
  const fromName = (await get('SELECT name FROM warehouses WHERE id = ?', from_warehouse_id))?.name;
  const toName = (await get('SELECT name FROM warehouses WHERE id = ?', to_warehouse_id))?.name;
  await batch([
    movementInsert({
      mineral_id, warehouse_id: from_warehouse_id, type: 'out', quantity, date,
      source: 'transfer', reference: `To ${toName}`, transfer_group: group, notes,
    }, userId),
    movementInsert({
      mineral_id, warehouse_id: to_warehouse_id, type: 'in', quantity, date,
      source: 'transfer', reference: `From ${fromName}`, transfer_group: group, notes,
    }, userId),
  ]);
  return group;
}

// ---- production -------------------------------------------------------------
export async function createProduction(p, userId) {
  const r = await run(
    `INSERT INTO production_records (site_id, mineral_id, warehouse_id, date, quantity, grade_note, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    p.site_id, p.mineral_id, p.warehouse_id, p.date, p.quantity, N(p.grade_note), N(p.notes), N(userId)
  );
  const id = Number(r.lastInsertRowid);
  try {
    await createMovement({
      mineral_id: p.mineral_id, warehouse_id: p.warehouse_id, type: 'in',
      quantity: p.quantity, date: p.date, source: 'production', reference: `PRD-${id}`,
    }, userId);
  } catch (err) {
    await run('DELETE FROM production_records WHERE id = ?', id); // compensate
    throw err;
  }
  return id;
}

export async function deleteProduction(id) {
  const rec = await get('SELECT * FROM production_records WHERE id = ?', id);
  if (!rec) throw new ApiError(404, 'Production record not found');
  const current = await stockOf(rec.mineral_id, rec.warehouse_id);
  if (current - rec.quantity < -1e-9) {
    throw new ApiError(409, 'Cannot delete: the produced quantity has already been consumed from stock');
  }
  await batch([
    { sql: `DELETE FROM stock_movements WHERE source = 'production' AND reference = ?`, params: [`PRD-${id}`] },
    { sql: 'DELETE FROM production_records WHERE id = ?', params: [id] },
  ]);
}

// ---- orders -----------------------------------------------------------------
export async function createOrder({ customer_id, warehouse_id, order_date, notes, items }, userId) {
  return withDocNumberRetry(async () => {
    const number = await nextOrderNumber(order_date);
    const r = await run(
      `INSERT INTO orders (order_number, customer_id, warehouse_id, order_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      number, customer_id, warehouse_id, order_date, N(notes), N(userId)
    );
    const id = Number(r.lastInsertRowid);
    try {
      await batch(items.map((it) => ({
        sql: 'INSERT INTO order_items (order_id, mineral_id, quantity, unit_price) VALUES (?, ?, ?, ?)',
        params: [id, it.mineral_id, it.quantity, it.unit_price],
      })));
    } catch (err) {
      await run('DELETE FROM orders WHERE id = ?', id); // items cascade
      throw err;
    }
    return id;
  });
}

export async function fulfillOrder(orderId, userId, date) {
  const order = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw new ApiError(404, 'Order not found');
  if (order.status !== 'confirmed') throw new ApiError(409, 'Only confirmed orders can be fulfilled');
  const items = await all('SELECT * FROM order_items WHERE order_id = ?', orderId);
  if (!items.length) throw new ApiError(409, 'Order has no items');
  // Two lines of one product draw on the same stock, so check what the order
  // takes of each product in all, not line by line against the same balance.
  const needed = new Map();
  for (const it of items) needed.set(it.mineral_id, (needed.get(it.mineral_id) || 0) + it.quantity);
  for (const [mineralId, quantity] of needed) await assertAvailable(mineralId, order.warehouse_id, quantity);
  await batch([
    ...items.map((it) => movementInsert({
      mineral_id: it.mineral_id, warehouse_id: order.warehouse_id, type: 'out',
      quantity: it.quantity, date, source: 'order', reference: order.order_number,
    }, userId)),
    { sql: 'UPDATE orders SET status = ?, fulfilled_date = ? WHERE id = ?', params: ['fulfilled', date, orderId] },
  ]);
}

// ---- invoices ---------------------------------------------------------------
export async function invoiceTotals(invoiceId) {
  const row = await get(`SELECT ${INVOICE_TOTAL('?')} AS t, ${INVOICE_PAID('?')} AS p`, invoiceId, invoiceId);
  return { total: round2(row.t), paid: round2(row.p) };
}

// The status an invoice's payments put it in, as one statement, so a payment
// and its effect on the invoice go into the same batch: D1 has no
// transactions, and a status update that failed after the payment was written
// would leave the invoice showing the wrong balance state. A void invoice keeps
// its status.
// Migration 0004 re-rated every invoice once with this same CASE.
export const INVOICE_STATUS_CASE = `CASE
          WHEN ${INVOICE_TOTAL('invoices.id')} > 0
           AND ${INVOICE_PAID('invoices.id')} >= ${INVOICE_TOTAL('invoices.id')} - ${CENT_TOLERANCE}
            THEN 'paid'
          WHEN ${INVOICE_PAID('invoices.id')} > 0 THEN 'partial'
          ELSE 'unpaid' END`;
export const invoiceStatusStatement = (invoiceId) => ({
  sql: `UPDATE invoices SET status = ${INVOICE_STATUS_CASE} WHERE id = ? AND status != 'void'`,
  params: [invoiceId],
});

// All of an invoice's lines in one statement, so an invoice of any length
// costs the same two queries and lands whole or not at all with its invoice
// (WP-4a, R16: one query per line broke the 50-query limit at about 44
// lines). The lines find their invoice by number, known before the batch.
export const MAX_INVOICE_LINES = 200;
export const invoiceLinesStatement = (invoiceNumber, lines) => ({
  sql: `INSERT INTO invoice_items (invoice_id, mineral_id, description, quantity, unit_price)
        SELECT (SELECT id FROM invoices WHERE invoice_number = ?),
               json_extract(value, '$.mineral_id'), json_extract(value, '$.description'),
               json_extract(value, '$.quantity'), json_extract(value, '$.unit_price')
          FROM json_each(?) ORDER BY key`,
  params: [invoiceNumber, JSON.stringify(lines.map((l) => ({
    mineral_id: l.mineral_id ?? null, description: l.description, quantity: l.quantity, unit_price: l.unit_price,
  })))],
});
// What those lines will come to; an invoice for nothing is refused, since it
// could never be paid (the status rule needs a total above zero).
export const linesTotal = (lines) => round2(lines.reduce((sum, l) => sum + round2(Number(l.quantity) * Number(l.unit_price)), 0));
export function assertBillable(lines) {
  if (lines.length > MAX_INVOICE_LINES) throw new ApiError(400, `No more than ${MAX_INVOICE_LINES} lines on one invoice`);
  if (linesTotal(lines) <= 0) throw new ApiError(400, 'An invoice must come to more than $0.00');
}

export async function recomputeInvoiceStatus(invoiceId) {
  const { sql, params } = invoiceStatusStatement(invoiceId);
  await run(sql, ...params);
}

export async function createInvoiceFromOrder(orderId, { issue_date, due_date, notes }, userId) {
  const order = await get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw new ApiError(404, 'Order not found');
  if (!['confirmed', 'fulfilled'].includes(order.status)) {
    throw new ApiError(409, 'Only confirmed or fulfilled orders can be invoiced');
  }
  const existing = await get(`SELECT id FROM invoices WHERE order_id = ? AND status != 'void'`, orderId);
  if (existing) throw new ApiError(409, 'This order already has an invoice');
  const items = await all(
    `SELECT oi.*, m.name AS mineral_name, m.grade FROM order_items oi JOIN minerals m ON m.id = oi.mineral_id WHERE oi.order_id = ?`,
    orderId
  );
  if (!items.length) throw new ApiError(409, 'Order has no items');
  const lines = items.map((it) => ({
    mineral_id: it.mineral_id, description: it.grade ? `${it.mineral_name} — ${it.grade}` : it.mineral_name,
    quantity: it.quantity, unit_price: it.unit_price,
  }));
  assertBillable(lines);
  return withDocNumberRetry(async () => {
    const number = await nextInvoiceNumber(issue_date);
    // The invoice and its lines in one batch: no invoice without lines, ever.
    const [made] = await batch([
      {
        sql: `INSERT INTO invoices (invoice_number, order_id, customer_id, issue_date, due_date, notes, created_by)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [number, orderId, order.customer_id, issue_date, N(due_date), N(notes), N(userId)],
      },
      invoiceLinesStatement(number, lines),
    ]);
    return Number(made.meta.last_row_id);
  });
}

export async function addPayment(invoiceId, { date, amount, method, reference, notes }) {
  const inv = await get('SELECT * FROM invoices WHERE id = ?', invoiceId);
  if (!inv) throw new ApiError(404, 'Invoice not found');
  if (inv.status === 'void') throw new ApiError(409, 'Cannot record a payment on a void invoice');
  // The balance check sits inside the insert, in the same batch as the status
  // it causes: two people recording the same wire at the same moment cannot
  // both get in, whatever each read a moment earlier (WP-4a, DATA-13). The
  // batch is atomic, so the payment and the status land together or not at all.
  const [inserted] = await batch([
    {
      sql: `INSERT INTO payments (invoice_id, date, amount, method, reference, notes)
            SELECT ?, ?, ?, ?, ?, ?
             WHERE ${INVOICE_TOTAL('?')} - ${INVOICE_PAID('?')} >= ? - ${CENT_TOLERANCE}
               AND (SELECT status FROM invoices WHERE id = ?) != 'void'`,
      params: [invoiceId, date, amount, N(method), N(reference), N(notes), invoiceId, invoiceId, amount, invoiceId],
    },
    invoiceStatusStatement(invoiceId),
  ]);
  if (!inserted.meta.changes) {
    const { total, paid } = await invoiceTotals(invoiceId);
    throw new ApiError(409, `Payment exceeds outstanding balance ($${round2(total - paid).toFixed(2)})`);
  }
  // Paid in full: a customer won — reported to Google Ads, with its value, if they came from an ad.
  if (inv.status !== 'paid') {
    const now = await get(`SELECT status, ${INVOICE_TOTAL('invoices.id')} AS total FROM invoices WHERE id = ?`, invoiceId);
    if (now?.status === 'paid') await ads.milestone(inv.customer_id, 'customer_paid', { value: round2(now.total) });
  }
  return Number(inserted.meta.last_row_id);
}

// ---- shipments --------------------------------------------------------------
export async function createShipment(s, userId) {
  let { order_id, customer_id, origin_warehouse_id } = s;
  if (order_id) {
    const order = await get('SELECT * FROM orders WHERE id = ?', order_id);
    if (!order) throw new ApiError(404, 'Linked order not found');
    customer_id = customer_id || order.customer_id;
    origin_warehouse_id = origin_warehouse_id || order.warehouse_id;
  }
  return withDocNumberRetry(async () => {
    const number = await nextShipmentNumber(s.scheduled_date);
    const r = await run(
      `INSERT INTO shipments (shipment_number, order_id, customer_id, origin_warehouse_id, destination, carrier, equipment_id, scheduled_date, tonnage, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      number, N(order_id), N(customer_id), N(origin_warehouse_id), s.destination, N(s.carrier),
      N(s.equipment_id), s.scheduled_date, N(s.tonnage), N(s.notes), N(userId)
    );
    return Number(r.lastInsertRowid);
  });
}

const SHIPMENT_TRANSITIONS = {
  scheduled: ['in_transit', 'delivered', 'cancelled'],
  in_transit: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export async function setShipmentStatus(id, status, date) {
  const s = await get('SELECT * FROM shipments WHERE id = ?', id);
  if (!s) throw new ApiError(404, 'Shipment not found');
  if (!SHIPMENT_TRANSITIONS[s.status].includes(status)) {
    throw new ApiError(409, `Cannot change status from ${s.status} to ${status}`);
  }
  const dispatched = status === 'in_transit' ? date : status === 'delivered' ? s.dispatched_date || date : s.dispatched_date;
  const delivered = status === 'delivered' ? date : s.delivered_date;
  await run(
    'UPDATE shipments SET status = ?, dispatched_date = ?, delivered_date = ? WHERE id = ?',
    status, N(dispatched), N(delivered), id
  );
}

// ---- expense authorization (Expense Authorization & Approval Policy v1.1) ---
export const EXPENSE_CATEGORIES = [
  'Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating',
];

// Source statuses (§1.5 of the update brief): every planning figure carries
// exactly one of these.
export const SOURCE_STATUSES = ['confirmed', 'estimate', 'needs_number'];
export const SOURCE_LABELS = { confirmed: 'Confirmed', estimate: 'Estimate', needs_number: 'Needs a number' };

// Approval matrix (§4): <$500 auto-approved · $500–2,500 one approver ·
// $2,500.01–10,000 two approvers · over $10,000 three approvers of whom at
// least two must be admins (executives), with written justification.
// Capital equipment (an Equipment purchase flagged capital — a purchase, not a
// rental) routes to the executive tier REGARDLESS of amount; Equipment rentals
// follow the normal amount tiers. Over-budget spend additionally requires an
// admin (executive override).
export function isCapitalTier(amount, category, isCapital) {
  return Number(amount) > 10000 || (category === 'Equipment' && !!isCapital);
}

export function approvalRequirement(amount, category, isCapital) {
  if (isCapitalTier(amount, category, isCapital)) return { count: 3, minAdmin: 2 };
  if (amount > 2500) return { count: 2, minAdmin: 0 };
  if (amount >= 500) return { count: 1, minAdmin: 0 };
  return { count: 0, minAdmin: 0 };
}

// A budget is one amount per site and category, the same every month until a
// manager changes it (fixed_budgets; James, 30 Sep 2026: "fixed, no
// variations"). A category with none has no cap.
export async function budgetState(siteCode, category, month) {
  const { paid, ...state } = (await budgetTable([month], siteCode))(siteCode, category, month);
  return state;
}

// ---- reading many at once ---------------------------------------------------
// D1 allows one Worker invocation 50 queries on the Free plan (1,000 on Paid),
// counting every statement in a batch. Asked one expense or one category at a
// time, the rules here cost several queries each, and a month's expense list
// went past the cap and failed. The list views instead read what the rules
// need for all their rows in a fixed handful of queries and apply the same
// rules in memory (requirementFrom, escalationFrom).

/**
 * Budget and spend for every site and category in the given months, in two
 * queries. Returns a lookup (site, category, month) → the budgetState shape,
 * plus `paid` (approved and marked paid). The budget is the same fixed amount
 * in every month.
 */
export async function budgetTable(months, siteCode = null) {
  const list = JSON.stringify([...new Set(months)]);
  const onSite = siteCode ? ' AND site_code = ?' : '';
  const siteParams = siteCode ? [siteCode] : [];
  const budgets = await all(
    `SELECT f.site_code, f.category, f.amount, f.updated_at, u.full_name AS updated_by_name
       FROM fixed_budgets f LEFT JOIN users u ON u.id = f.updated_by
      WHERE true${onSite.replace('site_code', 'f.site_code')}`,
    ...siteParams
  );
  const sums = await all(
    `SELECT site_code, category, substr(date, 1, 7) AS month,
            IFNULL(SUM(CASE WHEN status = 'approved' THEN amount END), 0) AS spent,
            IFNULL(SUM(CASE WHEN status = 'pending' THEN amount END), 0) AS pending,
            IFNULL(SUM(CASE WHEN status = 'approved' AND paid_date IS NOT NULL THEN amount END), 0) AS paid
       FROM expenses
      WHERE substr(date, 1, 7) IN (SELECT value FROM json_each(?))${onSite}
      GROUP BY site_code, category, month`,
    list, ...siteParams
  );
  const key = (site, category, month) => `${site}|${category}|${month}`;
  const budgetOf = new Map(budgets.map((r) => [`${r.site_code}|${r.category}`, r]));
  const sumOf = new Map(sums.map((r) => [key(r.site_code, r.category, r.month), r]));
  return (site, category, month) => {
    const budget = budgetOf.get(`${site}|${category}`);
    const sum = sumOf.get(key(site, category, month));
    return {
      budget: budget ? budget.amount : null,
      updated_at: budget ? budget.updated_at : null,
      updated_by_name: budget ? budget.updated_by_name : null,
      enforced: !!budget,
      spent: sum ? sum.spent : 0,
      pending: sum ? sum.pending : 0,
      paid: sum ? sum.paid : 0,
    };
  };
}

// §4: thresholds apply per transaction "or related series of transactions" —
// entries for the same vendor and category within a 7-day window count
// together (across all sites — splitting across sites is still splitting), so
// a split purchase is approved at the tier of the combined amount. The linked
// entries are returned so the approver can see why the tier jumped.
export async function seriesState(expense) {
  const linked = await all(
    `SELECT id, expense_number, date, amount, status FROM expenses
     WHERE vendor = ? COLLATE NOCASE AND category = ? AND id != ?
       AND status NOT IN ('rejected','draft') AND abs(julianday(date) - julianday(?)) <= 7
     ORDER BY date, id`,
    expense.vendor, expense.category, expense.id ?? -1, expense.date
  );
  const total = linked.reduce((acc, r) => acc + (r.amount || 0), 0) + (expense.amount || 0);
  return { total, entries: linked.length + 1, linked };
}

export async function effectiveRequirement(expense) {
  const series = await seriesState(expense);
  const budget = await budgetState(expense.site_code || 'CA-STK-01', expense.category, String(expense.date).slice(0, 7));
  return requirementFrom(expense, series, budget);
}

function requirementFrom(expense, series, budget) {
  const solo = approvalRequirement(expense.amount, expense.category, expense.is_capital);
  const seriesReq = approvalRequirement(series.total, expense.category, expense.is_capital);
  const raisedBySeries =
    series.entries > 1 && (seriesReq.count > solo.count || seriesReq.minAdmin > solo.minAdmin);
  const req = raisedBySeries
    ? { count: seriesReq.count, minAdmin: seriesReq.minAdmin }
    : { count: solo.count, minAdmin: solo.minAdmin };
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
export const ESCALATION_HOURS = 48;

export async function escalationState(expense) {
  if (expense.status !== 'pending') return { escalated: false, hours: 0 };
  const lastAction = (await get(
    'SELECT MAX(created_at) AS t FROM expense_approvals WHERE expense_id = ?',
    expense.id
  ))?.t;
  return escalationFrom(expense, lastAction);
}

function escalationFrom(expense, lastAction) {
  if (expense.status !== 'pending') return { escalated: false, hours: 0 };
  const anchor = lastAction || expense.submitted_at || expense.created_at;
  if (!anchor) return { escalated: false, hours: 0 };
  const t = Date.parse(String(anchor).replace(' ', 'T') + 'Z');
  const hours = Number.isFinite(t) ? (Date.now() - t) / 3600000 : 0;
  return { escalated: hours >= ESCALATION_HOURS, hours };
}

// SQLite's NOCASE folds ASCII letters only; so does this.
const foldCase = (s) => String(s).replace(/[A-Z]/g, (ch) => ch.toLowerCase());
const dayNumber = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) / 86400000;

/**
 * Approvals, tier and escalation for a list of expenses in four queries,
 * whatever its length — the same answers effectiveRequirement and
 * escalationState give one row at a time.
 */
export async function expensesMeta(rows) {
  if (!rows.length) return [];
  const approvals = await all(
    `SELECT ea.expense_id, ea.decision, ea.comment, ea.override, ea.escalated, ea.created_at,
            u.full_name AS approver, u.role AS approver_role
       FROM expense_approvals ea JOIN users u ON u.id = ea.approver_id
      WHERE ea.expense_id IN (SELECT value FROM json_each(?))
      ORDER BY ea.id`,
    JSON.stringify(rows.map((r) => r.id))
  );
  const submitted = rows.filter((r) => r.status !== 'draft');
  let candidates = [];
  let budgetOf = null;
  if (submitted.length) {
    const dates = submitted.map((r) => String(r.date).slice(0, 10)).sort();
    // Everything that could be in a related series with any of these rows.
    candidates = await all(
      `SELECT id, expense_number, date, amount, status, vendor, category FROM expenses
        WHERE status NOT IN ('rejected','draft') AND date BETWEEN date(?, '-7 days') AND date(?, '+7 days')
        ORDER BY date, id`,
      dates[0], dates[dates.length - 1]
    );
    budgetOf = await budgetTable(submitted.map((r) => String(r.date).slice(0, 7)));
  }
  return rows.map((expense) => {
    const mine = approvals.filter((a) => a.expense_id === expense.id).map(({ expense_id, ...a }) => a);
    let requirement = null;
    if (expense.status !== 'draft') {
      const linked = expense.vendor == null ? [] : candidates
        .filter((x) => x.id !== expense.id && x.category === expense.category && x.vendor != null
          && foldCase(x.vendor) === foldCase(expense.vendor)
          && Math.abs(dayNumber(x.date) - dayNumber(expense.date)) <= 7)
        .map(({ vendor, category, ...x }) => x);
      const total = linked.reduce((acc, r) => acc + (r.amount || 0), 0) + (expense.amount || 0);
      const { paid, ...budget } = budgetOf(expense.site_code || 'CA-STK-01', expense.category, String(expense.date).slice(0, 7));
      requirement = requirementFrom(expense, { total, entries: linked.length + 1, linked }, budget);
    }
    const lastAction = mine.reduce((t, a) => (t && t > a.created_at ? t : a.created_at), null);
    const escalation = escalationFrom(expense, lastAction);
    return {
      approvals: mine,
      requirement,
      approvedCount: mine.filter((a) => a.decision === 'approved').length,
      adminApprovedCount: mine.filter((a) => a.decision === 'approved' && a.approver_role === 'admin').length,
      escalated: escalation.escalated,
      // Under escalation an executive may decide alone — except on the capital
      // tier, whose two-executive minimum never relaxes (policy §6).
      escalationDecidesAlone: escalation.escalated && !!requirement && requirement.minAdmin < 2,
    };
  });
}

export async function evaluateExpense(expenseId) {
  const expense = await get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense || expense.status !== 'pending') return;
  const req = await effectiveRequirement(expense);
  const approvals = await all(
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
    await run(`UPDATE expenses SET status = 'approved', decided_at = datetime('now') WHERE id = ?`, expenseId);
  }
}

// Submission-deadline check (§5): more than 10 business days between the
// expense date and its submission is allowed but flagged.
export const LATE_AFTER_BUSINESS_DAYS = 10;

export function businessDaysBetween(fromISO, toISO) {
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

export function isLateSubmission(expenseDate, submittedISO) {
  return businessDaysBetween(expenseDate, businessDate(submittedISO)) > LATE_AFTER_BUSINESS_DAYS ? 1 : 0;
}

// Spend is logged, not queued: a submitted expense is on the books at once
// ('approved' — the word the ledger, budgets and exports were built on).
// Whoever ticked it on Settings → Notify hears about spend over the review
// figure (routes/expenses.js); nothing waits for a vote. A draft is a
// placeholder whose figures are still to come.
export async function createExpense(e, userId, { draft = false } = {}) {
  return withDocNumberRetry(async () => {
    const number = await nextExpenseNumber(e.date);
    const submittedAt = draft ? null : new Date().toISOString().replace('T', ' ').slice(0, 19);
    const r = await run(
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

export async function updateExpense(id, e) {
  const expense = await get('SELECT * FROM expenses WHERE id = ?', id);
  if (!expense) throw new ApiError(404, 'Expense not found');
  const draft = expense.status === 'draft';
  if (!draft && !e.vendor) throw new ApiError(400, 'Vendor is required');
  if (!draft && !(e.amount > 0)) throw new ApiError(400, 'Amount must be greater than 0');
  await run(
    `UPDATE expenses SET date = ?, vendor = ?, category = ?, amount = ?, is_capital = ?, purpose = ?, site_code = ?, receipt_ref = ?, source_status = ? WHERE id = ?`,
    e.date, N(e.vendor), e.category, N(e.amount),
    e.category === 'Equipment' && e.is_capital ? 1 : 0,
    e.purpose, e.site_code || expense.site_code, N(e.receipt_ref),
    draft ? e.source_status || (e.amount == null ? 'needs_number' : 'estimate') : null, id
  );
}

export async function submitDraftExpense(id) {
  const expense = await get('SELECT * FROM expenses WHERE id = ?', id);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (expense.status !== 'draft') throw new ApiError(409, 'Only draft expenses can be submitted');
  if (!expense.vendor) throw new ApiError(400, 'Vendor is required before submitting');
  if (!(expense.amount > 0)) throw new ApiError(400, 'Amount is required before submitting — this draft still needs a number');
  const submittedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
  await run(
    `UPDATE expenses SET status = 'approved', source_status = NULL, submitted_at = ?, late_submission = ? WHERE id = ?`,
    submittedAt, isLateSubmission(expense.date, submittedAt), id
  );
}

export async function decideExpense(expenseId, approver, decision, comment) {
  const expense = await get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (expense.status !== 'pending') throw new ApiError(409, `Expense is already ${expense.status}`);
  if (expense.submitted_by === approver.id) throw new ApiError(409, 'You cannot approve your own expense (policy §4)');
  if (await get('SELECT id FROM expense_approvals WHERE expense_id = ? AND approver_id = ?', expenseId, approver.id)) {
    throw new ApiError(409, 'You have already reviewed this expense');
  }
  const req = await effectiveRequirement(expense);
  const escalation = await escalationState(expense);
  const override = req.overBudget && approver.role === 'admin' ? 1 : 0;
  await run(
    'INSERT INTO expense_approvals (expense_id, approver_id, decision, comment, override, escalated) VALUES (?, ?, ?, ?, ?, ?)',
    expenseId, approver.id, decision, N(comment), override, escalation.escalated ? 1 : 0
  );
  if (decision === 'rejected') {
    await run(`UPDATE expenses SET status = 'rejected', decided_at = datetime('now') WHERE id = ?`, expenseId);
  } else {
    await evaluateExpense(expenseId);
  }
}

// A mistaken approval can be withdrawn while the expense is still pending.
// Once the expense is decided (approved or rejected), every vote is part of
// the audit record (§9) and stays. On a pending expense every recorded vote
// is an approval — a rejection decides the expense immediately — so this can
// only ever withdraw an approval.
export async function retractApproval(expenseId, userId) {
  const expense = await get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (expense.status !== 'pending') {
    throw new ApiError(409, `Votes on a decided expense are part of the audit record (policy §9) — this expense is already ${expense.status}`);
  }
  const vote = await get('SELECT id FROM expense_approvals WHERE expense_id = ? AND approver_id = ?', expenseId, userId);
  if (!vote) throw new ApiError(404, 'You have not voted on this expense');
  await run('DELETE FROM expense_approvals WHERE id = ?', vote.id);
}

export async function setExpensePaid(expenseId, paidDate) {
  const expense = await get('SELECT * FROM expenses WHERE id = ?', expenseId);
  if (!expense) throw new ApiError(404, 'Expense not found');
  if (paidDate && expense.status !== 'approved') {
    throw new ApiError(409, 'Only approved expenses can be marked paid');
  }
  await run('UPDATE expenses SET paid_date = ? WHERE id = ?', N(paidDate), expenseId);
}

// ---- Plan module ------------------------------------------------------------
// Structured planning tables (the figures that used to live only in the Excel
// operating model). Tables only — scenarios and forecasting stay in Excel.

export const SITE_INPUT_DEFS = [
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

export async function assertSite(siteCode) {
  const site = await get('SELECT * FROM mine_sites WHERE code = ?', siteCode);
  if (!site) throw new ApiError(404, `No site with code ${siteCode}`);
  return site;
}

export async function siteInputs(siteCode) {
  const rows = await all('SELECT * FROM site_inputs WHERE site_code = ?', siteCode);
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

export async function saveSiteInputs(siteCode, inputs) {
  await assertSite(siteCode);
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
  const merged = new Map((await siteInputs(siteCode)).map((i) => [i.input_key, i]));
  for (const input of inputs) merged.set(input.input_key, { ...merged.get(input.input_key), ...input });
  const mix = PACKAGING_KEYS.map((k) => merged.get(k));
  if (mix.some((m) => m.source_status !== 'needs_number')) {
    const total = mix.reduce((acc, m) => acc + (Number(m.value) || 0), 0);
    if (Math.abs(total - 100) > 1e-6) {
      throw new ApiError(400, `Packaging mix must total 100% (currently ${total}%)`);
    }
  }
  await batch(inputs.map((input) => ({
    sql: `INSERT INTO site_inputs (site_code, input_key, value, unit, source_status, source_note, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT (site_code, input_key) DO UPDATE SET
            value = excluded.value, unit = excluded.unit, source_status = excluded.source_status,
            source_note = excluded.source_note, updated_at = datetime('now')`,
    params: [
      siteCode, input.input_key,
      input.source_status === 'needs_number' ? null : N(String(input.value)),
      N(input.unit) || defs.get(input.input_key).unit,
      input.source_status, N(input.source_note),
    ],
  })));
}

export async function saveMarkets(siteCode, markets) {
  await assertSite(siteCode);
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
  await batch([
    { sql: 'DELETE FROM site_markets WHERE site_code = ?', params: [siteCode] },
    ...markets.map((m) => ({
      sql: `INSERT INTO site_markets (site_code, market, pct_tons, price_per_ton, source_status, source_note)
            VALUES (?, ?, ?, ?, ?, ?)`,
      params: [
        siteCode, String(m.market).trim(), Number(m.pct_tons) || 0,
        m.source_status === 'needs_number' ? null : Number(m.price_per_ton),
        m.source_status, N(m.source_note),
      ],
    })),
  ]);
}

// FOB & freight obligation: drawdown is the sum of approved FOB & Freight
// expenses for the site; the running balance is what remains of the two
// opening totals. Read-only apart from those totals.
export async function obligationState(siteCode) {
  const row = await get('SELECT * FROM site_obligations WHERE site_code = ?', siteCode);
  const drawdown = (await get(
    `SELECT IFNULL(SUM(amount), 0) AS s FROM expenses WHERE site_code = ? AND category = 'FOB & Freight' AND status = 'approved'`,
    siteCode
  )).s;
  const monthly = await all(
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

export async function saveObligation(siteCode, { fob_cargo_total, ocean_freight_total, source_status, source_note }) {
  await assertSite(siteCode);
  if (!SOURCE_STATUSES.includes(source_status)) {
    throw new ApiError(400, `Source status must be one of: ${SOURCE_STATUSES.join(', ')}`);
  }
  await run(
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
export async function planVsActual(siteCode, months) {
  const budgetOf = await budgetTable(months, siteCode);
  return months.map((month) => ({
    month,
    categories: EXPENSE_CATEGORIES.map((category) => {
      const b = budgetOf(siteCode, category, month);
      return {
        category,
        budget: b.budget,
        enforced: b.enforced,
        approved: b.spent,
        pending: b.pending,
        paid: b.paid,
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
export async function paymentScheduleData(siteCode, month) {
  const site = await assertSite(siteCode);
  const expenses = await all(
    `SELECT e.*, u.full_name AS submitted_by_name,
            (SELECT COUNT(*) FROM expense_approvals ea WHERE ea.expense_id = e.id AND ea.decision = 'approved') AS approval_count
     FROM expenses e JOIN users u ON u.id = e.submitted_by
     WHERE e.site_code = ? AND substr(e.date, 1, 7) = ? AND e.status = 'approved'
     ORDER BY e.vendor COLLATE NOCASE, e.date, e.id`,
    siteCode, month
  );
  const held = await all(
    `SELECT * FROM expenses WHERE site_code = ? AND substr(date, 1, 7) = ? AND status = 'pending'
     ORDER BY vendor COLLATE NOCASE, date, id`,
    siteCode, month
  );
  const receipts = await all(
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
// blank site inputs (all "Needs a number"), an empty markets table, an empty
// equipment schedule and a zero obligation. It starts with no budgets (no
// cap) until a manager sets them on Expenses & Budgets. Everything else is
// editable afterwards from the Plan screen.
export async function bootstrapSite({ name, code, location, manager_name, notes }) {
  if (await get('SELECT id FROM mine_sites WHERE code = ?', code)) {
    throw new ApiError(409, `Site code ${code} is already in use`);
  }
  if (await get('SELECT id FROM mine_sites WHERE name = ?', name)) {
    throw new ApiError(409, `A site named ${name} already exists`);
  }
  const r = await run(
    `INSERT INTO mine_sites (name, code, location, status, manager_name, notes) VALUES (?, ?, ?, 'active', ?, ?)`,
    name, code, N(location), N(manager_name), N(notes)
  );
  await batch([
    ...SITE_INPUT_DEFS.map((def) => ({
      sql: `INSERT INTO site_inputs (site_code, input_key, value, unit, source_status) VALUES (?, ?, NULL, ?, 'needs_number')`,
      params: [code, def.key, def.unit],
    })),
    {
      sql: `INSERT INTO site_obligations (site_code, fob_cargo_total, ocean_freight_total, source_status, source_note)
            VALUES (?, 0, 0, 'needs_number', 'New site — obligation not set yet')`,
      params: [code],
    },
  ]);
  return Number(r.lastInsertRowid);
}

// ---- samples program --------------------------------------------------------
// Async port of the samples rules in server/src/services.js — same rules,
// same messages. Reads and validation run first; the writes that must land
// together (movement + status on a pull, log + reminder on a follow-up) go
// through one atomic batch().

export const SAMPLE_STATUSES = ['requested', 'approved', 'rejected', 'pulled', 'shipped', 'closed'];
export const SAMPLE_OUTCOMES = ['spec_approved', 'trial_order', 'rejected', 'no_response'];
export const SAMPLE_REJECTION_REASONS = ['spec', 'price', 'freight', 'timing', 'competitor', 'other'];
export const SAMPLE_SEGMENTS = ['aquaculture', 'ag_poultry', 'oilfield', 'water_treatment', 'filler', 'cement', 'other'];
const SEGMENT_LABELS = {
  aquaculture: 'Aquaculture / reef', ag_poultry: 'Ag & poultry', oilfield: 'Oilfield',
  water_treatment: 'Water treatment', filler: 'Fillers / industrial', cement: 'Cement', other: 'Other',
};
export const SAMPLE_FOLLOWUP_METHODS = ['call', 'email', 'visit', 'other'];
export const SAMPLE_AUTO_APPROVE_MAX_LB = 50;
// Follow-ups run at +7/+14/+30 days after ship; the first is auto-scheduled,
// the ladder suggests the rest.
export const SAMPLE_FOLLOWUP_LADDER_DAYS = [7, 14, 30];
export const SAMPLE_FOLLOWUP_DAYS = SAMPLE_FOLLOWUP_LADDER_DAYS[0];
// Overdue thresholds per stage — the program's SLAs: approval within a day
// (Nick), pull and ship within a day each (operations).
export const SAMPLE_OVERDUE_RULES = { approvalHours: 24, pullDays: 1, shipDays: 1, outcomeDays: 30 };
// The customer's feedback is expected this many days after the sample reached
// them, unless a date is given (30 Sep 2026).
export const SAMPLE_FEEDBACK_DAYS = 14;

// Account pipeline ladder — advanced automatically by sample activity, never
// walked backwards: requesting a sample marks the account sampling; a
// spec-approved outcome advances it; a trial order makes it a customer.
export const PIPELINE_STAGES = ['prospect', 'sampling', 'spec_approved', 'customer'];

export async function bumpPipelineStage(customerId, stage) {
  const rank = (s) => PIPELINE_STAGES.indexOf(s);
  const current = (await get('SELECT pipeline_stage FROM customers WHERE id = ?', customerId))?.pipeline_stage;
  if (current == null || rank(stage) > rank(current)) {
    await run('UPDATE customers SET pipeline_stage = ? WHERE id = ?', stage, customerId);
  }
}

// The metric ton, today's default. The business may sell by the short ton
// instead: that is a brand setting (units.js, brand.salesUnit()), and callers
// hand the figure in rather than reading a constant here.
const LB_PER_TONNE = 2204.62;

const isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

// Quantities are denominated in the product's unit: tons for bulk products
// (metric or short, per the brand's setting), bags for the 50 lb bag SKU
// (1 bag = 50 lb).
export function sampleDeduction(mineral, quantityLb, lbPerTon = LB_PER_TONNE) {
  const qty = mineral.unit === 'bag' ? quantityLb / 50 : quantityLb / lbPerTon;
  return Math.max(Math.round(qty * 10000) / 10000, 0.0001);
}

// SMP-<site_code>-<sequence>, one sequence per site: SMP-CA-STK-01-0001, …
// No year in the number, so the counter's year is 0 (the documents module's
// convention for a sequence that never restarts).
export const nextSampleNumber = (siteCode) =>
  allocateNumber({ key: `sample:${siteCode}`, year: 0, table: 'samples', column: 'sample_no', prefix: `SMP-${siteCode}-` });

export function sampleFlags(sample, nowMs = Date.now()) {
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
  } else if (sample.status === 'shipped' && sample.feedback_due_at && daysSince(sample.feedback_due_at) > 1) {
    overdueReason = 'feedback past due';
  }
  const stale = sample.status === 'shipped' && daysSince(sample.shipped_at) > SAMPLE_OVERDUE_RULES.outcomeDays;
  return { overdue: !!overdueReason, overdueReason, stale };
}

export async function createSample(s, userId) {
  // s: { customer_id? or new_account?, contact_id?, new_contact?, mineral_id,
  //      segment?, quantity_lb, purpose, ship_to?, site_code, notes? } — the
  //      route validates the referenced rows. D1 has no transactions, so a
  //      failed sample insert compensates by removing the account/contact it
  //      just created.
  let customerId = s.customer_id;
  let createdCustomer = null;
  let createdContact = null;
  try {
    if (!customerId && s.new_account) {
      const a = s.new_account;
      const r = await run(
        `INSERT INTO customers (name, contact_name, email, phone, country, address, notes, pipeline_stage) VALUES (?, ?, ?, ?, ?, ?, ?, 'prospect')`,
        a.name, N(a.contact_name), N(a.email), N(a.phone), N(a.country), N(a.address), N(a.notes)
      );
      customerId = createdCustomer = Number(r.lastInsertRowid);
      await leads.upsertLead(customerId, { source: 'sample_request', segment: SEGMENT_LABELS[s.segment] || null, owner_id: userId, ask: s.purpose || null }, userId);
    }
    let contactId = s.contact_id || null;
    if (!contactId && s.new_contact) {
      const p = s.new_contact;
      const r = await run(
        'INSERT INTO contacts (customer_id, name, title, email, phone) VALUES (?, ?, ?, ?, ?)',
        customerId, p.name, N(p.title), N(p.email), N(p.phone)
      );
      contactId = createdContact = Number(r.lastInsertRowid);
    }
    const mineral = await get('SELECT * FROM minerals WHERE id = ?', s.mineral_id);
    const autoApproved = mineral.standard_grade === 1 && s.quantity_lb <= SAMPLE_AUTO_APPROVE_MAX_LB;
    const id = await withDocNumberRetry(async () => {
      const number = await nextSampleNumber(s.site_code);
      const r = await run(
        `INSERT INTO samples (sample_no, customer_id, contact_id, mineral_id, site_code, segment, quantity_lb, purpose, ship_to, status, auto_approved, approved_at, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        number, customerId, contactId, s.mineral_id, s.site_code, s.segment || 'other', s.quantity_lb, N(s.purpose),
        N(s.ship_to), autoApproved ? 'approved' : 'requested', autoApproved ? 1 : 0,
        autoApproved ? today() : null,
        N(s.notes), userId
      );
      return Number(r.lastInsertRowid);
    });
    await bumpPipelineStage(customerId, 'sampling');
    const made = await get('SELECT sample_no FROM samples WHERE id = ?', id);
    await leads.addActivity(customerId, { kind: 'system', summary: `Sample ${made.sample_no} requested: ${s.quantity_lb} lb of ${mineral.name}` }, userId);
    // A sample asked for is a qualified lead — reported to Google Ads if they came from an ad.
    await ads.milestone(customerId, 'qualified');
    return id;
  } catch (err) {
    if (createdContact) await run('DELETE FROM contacts WHERE id = ?', createdContact); // compensate
    if (createdCustomer) await run('DELETE FROM customers WHERE id = ?', createdCustomer);
    throw err;
  }
}

export async function decideSample(id, approver, decision, reason) {
  const sample = await get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'requested') throw new ApiError(409, `Sample is already ${sample.status}`);
  if (sample.created_by === approver.id) {
    throw new ApiError(409, 'You cannot decide your own sample request');
  }
  if (decision === 'rejected') {
    if (!isNonEmpty(reason)) {
      throw new ApiError(400, 'A brief explanation is required when rejecting — it is returned to the requester');
    }
    await run(
      `UPDATE samples SET status = 'rejected', approved_by = ?, decline_reason = ? WHERE id = ?`,
      approver.id, String(reason).trim(), id
    );
  } else {
    await run(
      `UPDATE samples SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?`,
      approver.id, today(), id
    );
  }
}

export async function pullSample(id, { warehouse_id, lot_no, date }, userId) {
  const sample = await get('SELECT * FROM samples WHERE id = ?', id);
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
  const mineral = await get('SELECT * FROM minerals WHERE id = ?', sample.mineral_id);
  await run(
    `UPDATE samples SET status = 'pulled', warehouse_id = ?, lot_no = ?, unit_value = ?, pulled_by = ?, pulled_at = ? WHERE id = ?`,
    warehouse_id ?? null, String(lot_no).trim(), mineral.price_per_unit, userId, date, id
  );
}

export async function shipSample(id, { ship_to, carrier, tracking_number, date }, userId) {
  const sample = await get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'pulled') {
    throw new ApiError(409, `Only pulled samples can be shipped (this one is ${sample.status})`);
  }
  if (!isNonEmpty(tracking_number)) {
    throw new ApiError(400, 'A tracking number is required to mark a sample shipped');
  }
  if (!(await get(`SELECT id FROM sample_documents WHERE sample_id = ? AND doc_type = 'coa'`, id))) {
    throw new ApiError(409, 'A COA must be attached before the sample ships — upload it on the Lot & COA panel');
  }
  await run(
    `UPDATE samples SET status = 'shipped', ship_to = ?, carrier = ?, tracking_number = ?, shipped_by = ?, shipped_at = ?, next_followup_at = date(?, ?) WHERE id = ?`,
    N(isNonEmpty(ship_to) ? ship_to.trim() : sample.ship_to), N(carrier), String(tracking_number).trim(),
    userId, date, date, `+${SAMPLE_FOLLOWUP_DAYS} day`, id
  );
  await ads.milestone(sample.customer_id, 'sample_shipped');
}

/**
 * When a shipped sample reached the customer, and by when their feedback is
 * expected: the date given, or SAMPLE_FEEDBACK_DAYS after delivery. The
 * reminders (reminders.js) chase it once that date has passed.
 */
export async function setSampleDelivery(id, { delivered_at, feedback_due_at }) {
  const sample = await get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'shipped') throw new ApiError(409, 'Delivery and feedback dates are for a sample that has shipped and is not closed yet');
  if (delivered_at && sample.shipped_at && delivered_at < String(sample.shipped_at).slice(0, 10)) {
    throw new ApiError(400, `It cannot have been delivered before it shipped (${sample.shipped_at})`);
  }
  if (delivered_at && delivered_at > today()) throw new ApiError(400, 'The delivery date is in the future');
  const due = feedback_due_at || (delivered_at ? addDays(delivered_at, SAMPLE_FEEDBACK_DAYS) : null);
  if (due && delivered_at && due < delivered_at) throw new ApiError(400, 'Feedback cannot be expected before the sample was delivered');
  if (due && sample.shipped_at && due < String(sample.shipped_at).slice(0, 10)) throw new ApiError(400, 'Feedback cannot be expected before the sample shipped');
  await run('UPDATE samples SET delivered_at = ?, feedback_due_at = ? WHERE id = ?', N(delivered_at), N(due), id);
}

export async function closeSample(id, { outcome, rejection_reason, outcome_notes, order_id, date }, userId) {
  const sample = await get('SELECT * FROM samples WHERE id = ?', id);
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
    const order = await get('SELECT * FROM orders WHERE id = ?', order_id);
    if (!order) throw new ApiError(404, 'Linked order not found');
    if (order.customer_id !== sample.customer_id) {
      throw new ApiError(409, 'The linked order belongs to a different account');
    }
  }
  await run(
    `UPDATE samples SET status = 'closed', outcome = ?, rejection_reason = ?, outcome_notes = ?, order_id = ?, closed_by = ?, closed_at = ?, next_followup_at = NULL WHERE id = ?`,
    outcome, outcome === 'rejected' ? rejection_reason : null, N(outcome_notes), N(order_id), userId, date, id
  );
  // Success moves the account along the pipeline (never backwards).
  if (outcome === 'spec_approved') await bumpPipelineStage(sample.customer_id, 'spec_approved');
  if (outcome === 'trial_order') await bumpPipelineStage(sample.customer_id, 'customer');
}

export async function logSampleFollowup(sampleId, { date, method, summary, next_followup_at }, userId) {
  const sample = await get('SELECT * FROM samples WHERE id = ?', sampleId);
  if (!sample) throw new ApiError(404, 'Sample not found');
  if (sample.status !== 'shipped') {
    throw new ApiError(409, 'Follow-ups are logged once the sample has shipped');
  }
  if (!SAMPLE_FOLLOWUP_METHODS.includes(method)) {
    throw new ApiError(400, `Method must be one of: ${SAMPLE_FOLLOWUP_METHODS.join(', ')}`);
  }
  // The sample's reminder moves to the logged next date — or clears when the
  // rep decides no further follow-up is needed.
  await batch([
    {
      sql: 'INSERT INTO sample_followups (sample_id, date, method, summary, next_followup_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      params: [sampleId, date, method, String(summary).trim(), N(next_followup_at), userId],
    },
    { sql: 'UPDATE samples SET next_followup_at = ? WHERE id = ?', params: [N(next_followup_at), sampleId] },
  ]);
}
