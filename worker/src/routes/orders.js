import { Hono } from 'hono';
import { get, all, run, batch, N } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isNonNeg, isDate, isId, today, addDays, readBody } from '../validate.js';
import * as svc from '../services.js';
import * as deletion from '../deletion.js';

const router = new Hono();

const LIST_SQL = `
  SELECT o.*, c.name AS customer, w.name AS warehouse,
         (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count,
         (SELECT IFNULL(SUM(oi.quantity * oi.unit_price), 0) FROM order_items oi WHERE oi.order_id = o.id) AS total,
         (SELECT MAX(i.id) FROM invoices i WHERE i.order_id = o.id AND i.status != 'void') AS invoice_id
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  JOIN warehouses w ON w.id = o.warehouse_id`;

router.get('/', async (c) => {
  const status = c.req.query('status');
  if (status) return c.json(await all(`${LIST_SQL} WHERE o.status = ? ORDER BY o.id DESC`, status));
  return c.json(await all(`${LIST_SQL} ORDER BY o.id DESC`));
});

router.get('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const order = await get(`${LIST_SQL} WHERE o.id = ?`, id);
  if (!order) return c.json({ error: 'Order not found' }, 404);
  order.items = await all(
    `SELECT oi.*, m.name AS mineral, m.code AS mineral_code, m.unit
     FROM order_items oi JOIN minerals m ON m.id = oi.mineral_id WHERE oi.order_id = ? ORDER BY oi.id`,
    id
  );
  order.shipments = await all(
    'SELECT id, shipment_number, status, scheduled_date, delivered_date FROM shipments WHERE order_id = ? ORDER BY id',
    id
  );
  order.invoice = order.invoice_id
    ? await get('SELECT id, invoice_number, status, issue_date, due_date FROM invoices WHERE id = ?', order.invoice_id)
    : null;
  return c.json(order);
});

async function parseHeaderAndItems(b) {
  if (!isId(b.customer_id) || !(await get('SELECT id FROM customers WHERE id = ?', b.customer_id))) throw badReq('Unknown customer');
  if (!isId(b.warehouse_id) || !(await get('SELECT id FROM warehouses WHERE id = ?', b.warehouse_id))) throw badReq('Unknown warehouse');
  if (!isDate(b.order_date)) throw badReq('Order date is required (YYYY-MM-DD)');
  if (!Array.isArray(b.items) || b.items.length === 0) throw badReq('At least one line item is required');
  for (const it of b.items) {
    if (!isId(it.mineral_id) || !(await get('SELECT id FROM minerals WHERE id = ?', it.mineral_id))) throw badReq('Unknown product in line items');
    if (!isPos(it.quantity)) throw badReq('Line item quantity must be greater than 0');
    if (!isNonNeg(it.unit_price)) throw badReq('Line item unit price must be ≥ 0');
  }
  return {
    customer_id: b.customer_id,
    warehouse_id: b.warehouse_id,
    order_date: b.order_date,
    notes: isStr(b.notes) ? b.notes.trim() : null,
    items: b.items.map((it) => ({ mineral_id: it.mineral_id, quantity: it.quantity, unit_price: it.unit_price })),
  };
}

router.post('/', requireRole('manager'), async (c) => {
  const parsed = await parseHeaderAndItems(await readBody(c));
  const id = await svc.createOrder(parsed, c.get('user').id);
  return c.json(await get(`${LIST_SQL} WHERE o.id = ?`, id), 201);
});

router.put('/:id', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const order = await get('SELECT * FROM orders WHERE id = ?', id);
  if (!order) return c.json({ error: 'Order not found' }, 404);
  if (order.status !== 'draft') return c.json({ error: 'Only draft orders can be edited' }, 409);
  const parsed = await parseHeaderAndItems(await readBody(c));
  await batch([
    {
      sql: 'UPDATE orders SET customer_id = ?, warehouse_id = ?, order_date = ?, notes = ? WHERE id = ?',
      params: [parsed.customer_id, parsed.warehouse_id, parsed.order_date, N(parsed.notes), id],
    },
    { sql: 'DELETE FROM order_items WHERE order_id = ?', params: [id] },
    ...parsed.items.map((it) => ({
      sql: 'INSERT INTO order_items (order_id, mineral_id, quantity, unit_price) VALUES (?, ?, ?, ?)',
      params: [id, it.mineral_id, it.quantity, it.unit_price],
    })),
  ]);
  return c.json(await get(`${LIST_SQL} WHERE o.id = ?`, id));
});

async function transition(c, from, to, extra = {}) {
  const id = Number(c.req.param('id'));
  const order = await get('SELECT * FROM orders WHERE id = ?', id);
  if (!order) return c.json({ error: 'Order not found' }, 404);
  if (!from.includes(order.status)) {
    return c.json({ error: `Cannot ${to} an order in ${order.status} status` }, 409);
  }
  const sets = ['status = ?'];
  const params = [to];
  for (const [col, val] of Object.entries(extra)) {
    sets.push(`${col} = ?`);
    params.push(val);
  }
  await run(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`, ...params, id);
  return c.json(await get(`${LIST_SQL} WHERE o.id = ?`, id));
}

router.post('/:id/confirm', requireRole('manager'), (c) => transition(c, ['draft'], 'confirmed'));
router.post('/:id/revert', requireRole('manager'), (c) => transition(c, ['confirmed'], 'draft'));
router.post('/:id/cancel', requireRole('manager'), (c) => transition(c, ['draft', 'confirmed'], 'cancelled'));

router.post('/:id/fulfill', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  await svc.fulfillOrder(id, c.get('user').id, today());
  return c.json(await get(`${LIST_SQL} WHERE o.id = ?`, id));
});

router.post('/:id/invoice', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  const dueDays = Number.isInteger(b?.due_days) && b.due_days > 0 ? b.due_days : 30;
  const issue = today();
  const invoiceId = await svc.createInvoiceFromOrder(
    id,
    { issue_date: issue, due_date: addDays(issue, dueDays) },
    c.get('user').id
  );
  return c.json({ invoice_id: invoiceId }, 201);
});

// A manager deletes a draft or cancelled order with nothing raised from it;
// an admin deletes any order (what was raised from it stays, and lets go of
// it). Either way a copy is kept in deleted_records (deletion.js).
router.delete('/:id', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const order = await get('SELECT * FROM orders WHERE id = ?', id);
  if (!order) return c.json({ error: 'Order not found' }, 404);
  if (c.get('user').role !== 'admin') {
    if (!['draft', 'cancelled'].includes(order.status)) {
      return c.json({ error: 'Only draft or cancelled orders can be deleted' }, 409);
    }
    if (await get('SELECT id FROM invoices WHERE order_id = ?', id)) {
      return c.json({ error: 'Cannot delete: order has an invoice' }, 409);
    }
    if (await get('SELECT id FROM shipments WHERE order_id = ?', id)) {
      return c.json({ error: 'Cannot delete: order has shipments' }, 409);
    }
  }
  const b = await c.req.json().catch(() => ({}));
  return c.json({ ok: true, ...(await deletion.remove('order', id, c.get('user').id, b?.reason)) });
});

export default router;
