const express = require('express');
const { get, all, run, tx, N } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isPos, isNonNeg, isDate, isId, today } = require('../validate');
const svc = require('../services');

const router = express.Router();

const LIST_SQL = `
  SELECT o.*, c.name AS customer, w.name AS warehouse,
         (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count,
         (SELECT IFNULL(SUM(oi.quantity * oi.unit_price), 0) FROM order_items oi WHERE oi.order_id = o.id) AS total,
         (SELECT MAX(i.id) FROM invoices i WHERE i.order_id = o.id AND i.status != 'void') AS invoice_id
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  JOIN warehouses w ON w.id = o.warehouse_id`;

router.get('/', (req, res) => {
  const status = req.query.status;
  if (status) return res.json(all(`${LIST_SQL} WHERE o.status = ? ORDER BY o.id DESC`, status));
  res.json(all(`${LIST_SQL} ORDER BY o.id DESC`));
});

router.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  const order = get(`${LIST_SQL} WHERE o.id = ?`, id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  order.items = all(
    `SELECT oi.*, m.name AS mineral, m.code AS mineral_code, m.unit
     FROM order_items oi JOIN minerals m ON m.id = oi.mineral_id WHERE oi.order_id = ? ORDER BY oi.id`,
    id
  );
  order.shipments = all(
    'SELECT id, shipment_number, status, scheduled_date, delivered_date FROM shipments WHERE order_id = ? ORDER BY id',
    id
  );
  order.invoice = order.invoice_id
    ? get('SELECT id, invoice_number, status, issue_date, due_date FROM invoices WHERE id = ?', order.invoice_id)
    : null;
  res.json(order);
});

function parseHeaderAndItems(b, res) {
  if (!isId(b.customer_id) || !get('SELECT id FROM customers WHERE id = ?', b.customer_id)) return bad(res, 'Unknown customer');
  if (!isId(b.warehouse_id) || !get('SELECT id FROM warehouses WHERE id = ?', b.warehouse_id)) return bad(res, 'Unknown warehouse');
  if (!isDate(b.order_date)) return bad(res, 'Order date is required (YYYY-MM-DD)');
  if (!Array.isArray(b.items) || b.items.length === 0) return bad(res, 'At least one line item is required');
  for (const it of b.items) {
    if (!isId(it.mineral_id) || !get('SELECT id FROM minerals WHERE id = ?', it.mineral_id)) return bad(res, 'Unknown mineral in line items');
    if (!isPos(it.quantity)) return bad(res, 'Line item quantity must be greater than 0');
    if (!isNonNeg(it.unit_price)) return bad(res, 'Line item unit price must be ≥ 0');
  }
  return {
    customer_id: b.customer_id,
    warehouse_id: b.warehouse_id,
    order_date: b.order_date,
    notes: isStr(b.notes) ? b.notes.trim() : null,
    items: b.items.map((it) => ({ mineral_id: it.mineral_id, quantity: it.quantity, unit_price: it.unit_price })),
  };
}

router.post('/', requireRole('manager'), (req, res) => {
  const parsed = parseHeaderAndItems(req.body || {}, res);
  if (!parsed) return;
  const id = svc.createOrder(parsed, req.user.id);
  res.status(201).json(get(`${LIST_SQL} WHERE o.id = ?`, id));
});

router.put('/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const order = get('SELECT * FROM orders WHERE id = ?', id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (order.status !== 'draft') return res.status(409).json({ error: 'Only draft orders can be edited' });
  const parsed = parseHeaderAndItems(req.body || {}, res);
  if (!parsed) return;
  tx(() => {
    run(
      'UPDATE orders SET customer_id = ?, warehouse_id = ?, order_date = ?, notes = ? WHERE id = ?',
      parsed.customer_id, parsed.warehouse_id, parsed.order_date, N(parsed.notes), id
    );
    run('DELETE FROM order_items WHERE order_id = ?', id);
    for (const it of parsed.items) {
      run('INSERT INTO order_items (order_id, mineral_id, quantity, unit_price) VALUES (?, ?, ?, ?)', id, it.mineral_id, it.quantity, it.unit_price);
    }
  });
  res.json(get(`${LIST_SQL} WHERE o.id = ?`, id));
});

function transition(req, res, from, to, extra = {}) {
  const id = Number(req.params.id);
  const order = get('SELECT * FROM orders WHERE id = ?', id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (!from.includes(order.status)) {
    return res.status(409).json({ error: `Cannot ${to} an order in ${order.status} status` });
  }
  const sets = ['status = ?'];
  const params = [to];
  for (const [col, val] of Object.entries(extra)) {
    sets.push(`${col} = ?`);
    params.push(val);
  }
  run(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`, ...params, id);
  res.json(get(`${LIST_SQL} WHERE o.id = ?`, id));
}

router.post('/:id/confirm', requireRole('manager'), (req, res) => transition(req, res, ['draft'], 'confirmed'));
router.post('/:id/revert', requireRole('manager'), (req, res) => transition(req, res, ['confirmed'], 'draft'));
router.post('/:id/cancel', requireRole('manager'), (req, res) => transition(req, res, ['draft', 'confirmed'], 'cancelled'));

router.post('/:id/fulfill', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  svc.fulfillOrder(id, req.user.id, today());
  res.json(get(`${LIST_SQL} WHERE o.id = ?`, id));
});

router.post('/:id/invoice', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const dueDays = Number.isInteger(req.body?.due_days) && req.body.due_days > 0 ? req.body.due_days : 30;
  const issue = today();
  const due = new Date();
  due.setDate(due.getDate() + dueDays);
  const invoiceId = svc.createInvoiceFromOrder(id, { issue_date: issue, due_date: due.toISOString().slice(0, 10) }, req.user.id);
  res.status(201).json({ invoice_id: invoiceId });
});

router.delete('/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const order = get('SELECT * FROM orders WHERE id = ?', id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (!['draft', 'cancelled'].includes(order.status)) {
    return res.status(409).json({ error: 'Only draft or cancelled orders can be deleted' });
  }
  if (get('SELECT id FROM invoices WHERE order_id = ?', id)) {
    return res.status(409).json({ error: 'Cannot delete: order has an invoice' });
  }
  if (get('SELECT id FROM shipments WHERE order_id = ?', id)) {
    return res.status(409).json({ error: 'Cannot delete: order has shipments' });
  }
  run('DELETE FROM orders WHERE id = ?', id);
  res.json({ ok: true });
});

module.exports = router;
