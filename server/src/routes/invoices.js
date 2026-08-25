const express = require('express');
const { get, all, run, tx, N } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isPos, isNonNeg, isDate, isId, today } = require('../validate');
const svc = require('../services');

const router = express.Router();

const LIST_SQL = `
  SELECT i.*, c.name AS customer, o.order_number,
         (SELECT IFNULL(SUM(ii.quantity * ii.unit_price), 0) FROM invoice_items ii WHERE ii.invoice_id = i.id) AS total,
         (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.invoice_id = i.id) AS paid
  FROM invoices i
  JOIN customers c ON c.id = i.customer_id
  LEFT JOIN orders o ON o.id = i.order_id`;

const withOverdue = (inv) => ({
  ...inv,
  overdue: !['paid', 'void'].includes(inv.status) && !!inv.due_date && inv.due_date < today(),
});

router.get('/', (req, res) => {
  res.json(all(`${LIST_SQL} ORDER BY i.id DESC`).map(withOverdue));
});

router.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  const invoice = get(`${LIST_SQL} WHERE i.id = ?`, id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  invoice.items = all('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id', id);
  invoice.payments = all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY date, id', id);
  res.json(withOverdue(invoice));
});

router.post('/', requireRole('manager'), (req, res) => {
  const b = req.body || {};
  if (!isId(b.customer_id) || !get('SELECT id FROM customers WHERE id = ?', b.customer_id)) return bad(res, 'Unknown customer');
  if (!isDate(b.issue_date)) return bad(res, 'Issue date is required (YYYY-MM-DD)');
  if (b.due_date != null && b.due_date !== '' && !isDate(b.due_date)) return bad(res, 'Due date must be YYYY-MM-DD');
  const site_code = isStr(b.site_code) ? b.site_code.trim() : 'CA-STK-01';
  if (!get('SELECT id FROM mine_sites WHERE code = ?', site_code)) return bad(res, `Unknown site code ${site_code}`);
  if (!Array.isArray(b.items) || b.items.length === 0) return bad(res, 'At least one line item is required');
  for (const it of b.items) {
    if (!isStr(it.description)) return bad(res, 'Each line needs a description');
    if (!isPos(it.quantity)) return bad(res, 'Line quantity must be greater than 0');
    if (!isNonNeg(it.unit_price)) return bad(res, 'Line unit price must be ≥ 0');
  }
  const id = tx(() => {
    const number = svc.nextDocNumber('INV', 'invoices', 'invoice_number', b.issue_date);
    const r = run(
      `INSERT INTO invoices (invoice_number, customer_id, site_code, issue_date, due_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      number, b.customer_id, site_code, b.issue_date, N(b.due_date), N(b.notes?.trim()), req.user.id
    );
    const invId = Number(r.lastInsertRowid);
    for (const it of b.items) {
      run(
        'INSERT INTO invoice_items (invoice_id, mineral_id, description, quantity, unit_price) VALUES (?, ?, ?, ?, ?)',
        invId, isId(it.mineral_id) ? it.mineral_id : null, it.description.trim(), it.quantity, it.unit_price
      );
    }
    return invId;
  });
  res.status(201).json(withOverdue(get(`${LIST_SQL} WHERE i.id = ?`, id)));
});

router.post('/:id/payments', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!isDate(b.date)) return bad(res, 'Payment date is required (YYYY-MM-DD)');
  if (!isPos(b.amount)) return bad(res, 'Amount must be greater than 0');
  const invoice = get('SELECT id FROM invoices WHERE id = ?', id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  const { total, paid } = svc.invoiceTotals(id);
  if (b.amount > total - paid + 1e-9) {
    return res.status(409).json({ error: `Payment exceeds outstanding balance ($${(total - paid).toFixed(2)})` });
  }
  svc.addPayment(id, {
    date: b.date, amount: b.amount,
    method: isStr(b.method) ? b.method : null,
    reference: isStr(b.reference) ? b.reference.trim() : null,
    notes: isStr(b.notes) ? b.notes.trim() : null,
  });
  res.status(201).json(withOverdue(get(`${LIST_SQL} WHERE i.id = ?`, id)));
});

router.delete('/:id/payments/:paymentId', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const payment = get('SELECT * FROM payments WHERE id = ? AND invoice_id = ?', Number(req.params.paymentId), id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  tx(() => {
    run('DELETE FROM payments WHERE id = ?', payment.id);
    svc.recomputeInvoiceStatus(id);
  });
  res.json({ ok: true });
});

router.post('/:id/void', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const invoice = get('SELECT * FROM invoices WHERE id = ?', id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (invoice.status === 'void') return res.status(409).json({ error: 'Invoice is already void' });
  if (get('SELECT id FROM payments WHERE invoice_id = ? LIMIT 1', id)) {
    return res.status(409).json({ error: 'Cannot void an invoice with recorded payments' });
  }
  run(`UPDATE invoices SET status = 'void' WHERE id = ?`, id);
  res.json(withOverdue(get(`${LIST_SQL} WHERE i.id = ?`, id)));
});

router.delete('/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const invoice = get('SELECT * FROM invoices WHERE id = ?', id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (get('SELECT id FROM payments WHERE invoice_id = ? LIMIT 1', id)) {
    return res.status(409).json({ error: 'Cannot delete an invoice with recorded payments' });
  }
  run('DELETE FROM invoices WHERE id = ?', id);
  res.json({ ok: true });
});

module.exports = router;
