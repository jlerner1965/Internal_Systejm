import { Hono } from 'hono';
import { get, all, run, N } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isDate, isId, today, readBody } from '../validate.js';
import * as svc from '../services.js';
import * as deletion from '../deletion.js';

const router = new Hono();

const LIST_SQL = `
  SELECT s.*, c.name AS customer, w.name AS origin_warehouse, o.order_number, e.name AS equipment_name
  FROM shipments s
  LEFT JOIN customers c ON c.id = s.customer_id
  LEFT JOIN warehouses w ON w.id = s.origin_warehouse_id
  LEFT JOIN orders o ON o.id = s.order_id
  LEFT JOIN equipment e ON e.id = s.equipment_id`;

router.get('/', async (c) => {
  const status = c.req.query('status');
  if (status) return c.json(await all(`${LIST_SQL} WHERE s.status = ? ORDER BY s.scheduled_date DESC, s.id DESC`, status));
  return c.json(
    await all(`${LIST_SQL}
         ORDER BY CASE s.status WHEN 'in_transit' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END,
                  s.scheduled_date DESC, s.id DESC`)
  );
});

async function parseShipment(b) {
  if (b.order_id != null && b.order_id !== '' && (!isId(b.order_id) || !(await get('SELECT id FROM orders WHERE id = ?', b.order_id)))) {
    throw badReq('Unknown order');
  }
  if (b.customer_id != null && b.customer_id !== '' && (!isId(b.customer_id) || !(await get('SELECT id FROM customers WHERE id = ?', b.customer_id)))) {
    throw badReq('Unknown customer');
  }
  if (b.origin_warehouse_id != null && b.origin_warehouse_id !== '' && (!isId(b.origin_warehouse_id) || !(await get('SELECT id FROM warehouses WHERE id = ?', b.origin_warehouse_id)))) {
    throw badReq('Unknown warehouse');
  }
  if (b.equipment_id != null && b.equipment_id !== '' && (!isId(b.equipment_id) || !(await get('SELECT id FROM equipment WHERE id = ?', b.equipment_id)))) {
    throw badReq('Unknown equipment');
  }
  if (!isStr(b.destination)) throw badReq('Destination is required');
  if (!isDate(b.scheduled_date)) throw badReq('Scheduled date is required (YYYY-MM-DD)');
  if (b.tonnage != null && b.tonnage !== '' && !isPos(b.tonnage)) throw badReq('Tonnage must be greater than 0');
  return {
    order_id: isId(b.order_id) ? b.order_id : null,
    customer_id: isId(b.customer_id) ? b.customer_id : null,
    origin_warehouse_id: isId(b.origin_warehouse_id) ? b.origin_warehouse_id : null,
    equipment_id: isId(b.equipment_id) ? b.equipment_id : null,
    destination: b.destination.trim(),
    carrier: isStr(b.carrier) ? b.carrier.trim() : null,
    scheduled_date: b.scheduled_date,
    tonnage: isPos(b.tonnage) ? b.tonnage : null,
    notes: isStr(b.notes) ? b.notes.trim() : null,
  };
}

router.post('/', async (c) => {
  const parsed = await parseShipment(await readBody(c));
  const id = await svc.createShipment(parsed, c.get('user').id);
  return c.json(await get(`${LIST_SQL} WHERE s.id = ?`, id), 201);
});

router.put('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const shipment = await get('SELECT * FROM shipments WHERE id = ?', id);
  if (!shipment) return c.json({ error: 'Shipment not found' }, 404);
  if (shipment.status !== 'scheduled') return c.json({ error: 'Only scheduled shipments can be edited' }, 409);
  const parsed = await parseShipment(await readBody(c));
  await run(
    `UPDATE shipments SET order_id = ?, customer_id = ?, origin_warehouse_id = ?, equipment_id = ?,
       destination = ?, carrier = ?, scheduled_date = ?, tonnage = ?, notes = ? WHERE id = ?`,
    N(parsed.order_id), N(parsed.customer_id), N(parsed.origin_warehouse_id), N(parsed.equipment_id),
    parsed.destination, N(parsed.carrier), parsed.scheduled_date, N(parsed.tonnage), N(parsed.notes), id
  );
  return c.json(await get(`${LIST_SQL} WHERE s.id = ?`, id));
});

router.post('/:id/status', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  if (!['in_transit', 'delivered', 'cancelled'].includes(b?.status)) {
    throw badReq('Status must be in_transit, delivered or cancelled');
  }
  await svc.setShipmentStatus(id, b.status, today());
  return c.json(await get(`${LIST_SQL} WHERE s.id = ?`, id));
});

// A manager deletes a scheduled or cancelled shipment; an admin, any. Either
// way a copy is kept in deleted_records (deletion.js).
router.delete('/:id', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const shipment = await get('SELECT * FROM shipments WHERE id = ?', id);
  if (!shipment) return c.json({ error: 'Shipment not found' }, 404);
  if (c.get('user').role !== 'admin' && !['scheduled', 'cancelled'].includes(shipment.status)) {
    return c.json({ error: 'Only scheduled or cancelled shipments can be deleted' }, 409);
  }
  const b = await c.req.json().catch(() => ({}));
  return c.json({ ok: true, ...(await deletion.remove('shipment', id, c.get('user').id, b?.reason)) });
});

export default router;
