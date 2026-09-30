import { Hono } from 'hono';
import { get, all, batch, N } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isNonNeg, isDate, isId, today, readBody } from '../validate.js';
import * as svc from '../services.js';
import * as deletion from '../deletion.js';

const router = new Hono();

const LIST_SQL = `
  SELECT i.*, c.name AS customer, o.order_number,
         ${svc.INVOICE_TOTAL('i.id')} AS total,
         (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.invoice_id = i.id) AS paid
  FROM invoices i
  JOIN customers c ON c.id = i.customer_id
  LEFT JOIN orders o ON o.id = i.order_id`;

const withOverdue = (inv) => ({
  ...inv,
  overdue: !['paid', 'void'].includes(inv.status) && !!inv.due_date && inv.due_date < today(),
});

router.get('/', async (c) => c.json((await all(`${LIST_SQL} ORDER BY i.id DESC`)).map(withOverdue)));

router.get('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const invoice = await get(`${LIST_SQL} WHERE i.id = ?`, id);
  if (!invoice) return c.json({ error: 'Invoice not found' }, 404);
  invoice.items = await all(`SELECT *, ${svc.LINE_TOTAL} AS amount FROM invoice_items WHERE invoice_id = ? ORDER BY id`, id);
  invoice.payments = await all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY date, id', id);
  return c.json(withOverdue(invoice));
});

router.post('/', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  if (!isId(b.customer_id) || !(await get('SELECT id FROM customers WHERE id = ?', b.customer_id))) throw badReq('Unknown customer');
  if (!isDate(b.issue_date)) throw badReq('Issue date is required (YYYY-MM-DD)');
  if (b.due_date != null && b.due_date !== '' && !isDate(b.due_date)) throw badReq('Due date must be YYYY-MM-DD');
  const site_code = isStr(b.site_code) ? b.site_code.trim() : 'CA-STK-01';
  if (!(await get('SELECT id FROM mine_sites WHERE code = ?', site_code))) throw badReq(`Unknown site code ${site_code}`);
  if (!Array.isArray(b.items) || b.items.length === 0) throw badReq('At least one line item is required');
  for (const it of b.items) {
    if (!isStr(it.description)) throw badReq('Each line needs a description');
    if (!isPos(it.quantity)) throw badReq('Line quantity must be greater than 0');
    if (!isNonNeg(it.unit_price)) throw badReq('Line unit price must be ≥ 0');
  }
  const lines = b.items.map((it) => ({
    mineral_id: isId(it.mineral_id) ? it.mineral_id : null, description: it.description.trim(), quantity: it.quantity, unit_price: it.unit_price,
  }));
  svc.assertBillable(lines);
  const id = await svc.withDocNumberRetry(async () => {
    const number = await svc.nextInvoiceNumber(b.issue_date);
    // The invoice and every line in one batch (WP-4a, R16): two queries
    // however long the invoice, and never an invoice with half its lines.
    const [made] = await batch([
      {
        sql: `INSERT INTO invoices (invoice_number, customer_id, site_code, issue_date, due_date, notes, created_by)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [number, b.customer_id, site_code, b.issue_date, N(b.due_date), N(b.notes?.trim()), c.get('user').id],
      },
      svc.invoiceLinesStatement(number, lines),
    ]);
    return Number(made.meta.last_row_id);
  });
  return c.json(withOverdue(await get(`${LIST_SQL} WHERE i.id = ?`, id)), 201);
});

router.post('/:id/payments', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  if (!isDate(b.date)) throw badReq('Payment date is required (YYYY-MM-DD)');
  if (!isPos(b.amount)) throw badReq('Amount must be greater than 0');
  const invoice = await get('SELECT id FROM invoices WHERE id = ?', id);
  if (!invoice) return c.json({ error: 'Invoice not found' }, 404);
  // To the cent: what is owed is the rounded total less what is paid, and a
  // payment within half a cent of it settles the invoice. The insert itself
  // checks again atomically (services.addPayment), so two people recording
  // the same wire at once get one 201 and one 409.
  const amount = svc.round2(b.amount); // money is kept to the cent
  const { total, paid } = await svc.invoiceTotals(id);
  if (amount > svc.round2(total - paid) + svc.CENT_TOLERANCE) {
    return c.json({ error: `Payment exceeds outstanding balance ($${svc.round2(total - paid).toFixed(2)})` }, 409);
  }
  await svc.addPayment(id, {
    date: b.date, amount,
    method: isStr(b.method) ? b.method : null,
    reference: isStr(b.reference) ? b.reference.trim() : null,
    notes: isStr(b.notes) ? b.notes.trim() : null,
  });
  return c.json(withOverdue(await get(`${LIST_SQL} WHERE i.id = ?`, id)), 201);
});

router.delete('/:id/payments/:paymentId', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const payment = await get('SELECT * FROM payments WHERE id = ? AND invoice_id = ?', Number(c.req.param('paymentId')), id);
  if (!payment) return c.json({ error: 'Payment not found' }, 404);
  await batch([{ sql: 'DELETE FROM payments WHERE id = ?', params: [payment.id] }, svc.invoiceStatusStatement(id)]);
  return c.json({ ok: true });
});

// An admin can delete an invoice outright, payments and all (James, 30 Sep
// 2026): a copy is kept in deleted_records, its PDF stays in Documents, and
// its number is never given again (the counter does not go back).
router.delete('/:id', requireRole('admin'), async (c) => {
  const b = await c.req.json().catch(() => ({}));
  return c.json({ ok: true, ...(await deletion.remove('invoice', Number(c.req.param('id')), c.get('user').id, b?.reason)) });
});

// For everyone else, void is the only way out of an invoice (WP-4b, DATA-5),
// so a number, once given, is never given again. Voiding the invoice voids its
// documents with it, in the same batch (DATA-4): the PDF a customer was sent
// cannot stay live, or be emailed, for an invoice that no longer stands, and a
// draft of it could never be issued.
router.post('/:id/void', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const invoice = await get('SELECT * FROM invoices WHERE id = ?', id);
  if (!invoice) return c.json({ error: 'Invoice not found' }, 404);
  if (invoice.status === 'void') return c.json({ error: 'Invoice is already void' }, 409);
  if (await get('SELECT id FROM payments WHERE invoice_id = ? LIMIT 1', id)) {
    return c.json({ error: 'Cannot void an invoice with recorded payments' }, 409);
  }
  // Conditional, like every state change: a payment that lands between the
  // check above and this write keeps the invoice alive, and the batch is one
  // transaction, so the documents go void only when the invoice did.
  const [voided] = await batch([
    {
      sql: `UPDATE invoices SET status = 'void'
             WHERE id = ? AND status != 'void' AND NOT EXISTS (SELECT 1 FROM payments WHERE invoice_id = invoices.id)`,
      params: [id],
    },
    {
      sql: `UPDATE documents SET status = 'void', voided_at = datetime('now'), voided_by = ?, void_reason = ?
             WHERE doc_type = 'invoice' AND linked_type = 'invoice' AND linked_id = ? AND status != 'void'
               AND (SELECT status FROM invoices WHERE id = ?) = 'void'`,
      params: [c.get('user').id, `Invoice ${invoice.invoice_number} voided in Sales`, id, id],
    },
  ]);
  if (!voided.meta.changes) return c.json({ error: 'Cannot void an invoice with recorded payments' }, 409);
  return c.json(withOverdue(await get(`${LIST_SQL} WHERE i.id = ?`, id)));
});

export default router;
