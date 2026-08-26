import { Hono } from 'hono';
import { get, all, batch } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isNum, isPos, isDate, isId, readBody } from '../validate.js';
import * as svc from '../services.js';

const router = new Hono();

router.get('/stock', async (c) => {
  const warehouses = await all('SELECT id, name FROM warehouses ORDER BY name');
  const minerals = await all('SELECT id, name, code, grade, unit, price_per_unit, min_stock FROM minerals ORDER BY name');
  const sums = await all(
    `SELECT mineral_id, warehouse_id,
            SUM(CASE type WHEN 'in' THEN quantity WHEN 'out' THEN -quantity ELSE quantity END) AS qty
     FROM stock_movements GROUP BY mineral_id, warehouse_id`
  );
  const byKey = new Map(sums.map((s) => [`${s.mineral_id}:${s.warehouse_id}`, s.qty]));
  const stock = minerals.map((m) => {
    const byWarehouse = {};
    let total = 0;
    for (const w of warehouses) {
      const qty = byKey.get(`${m.id}:${w.id}`) || 0;
      byWarehouse[w.id] = qty;
      total += qty;
    }
    return {
      ...m,
      byWarehouse,
      total,
      value: total * m.price_per_unit,
      low: m.min_stock > 0 && total < m.min_stock,
    };
  });
  return c.json({ warehouses, stock });
});

router.get('/movements', async (c) => {
  const clauses = [];
  const params = [];
  if (c.req.query('mineral_id')) {
    clauses.push('sm.mineral_id = ?');
    params.push(Number(c.req.query('mineral_id')));
  }
  if (c.req.query('warehouse_id')) {
    clauses.push('sm.warehouse_id = ?');
    params.push(Number(c.req.query('warehouse_id')));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Number(c.req.query('limit')) || 200, 1000);
  return c.json(
    await all(
      `SELECT sm.*, m.name AS mineral, m.code AS mineral_code, w.name AS warehouse, u.full_name AS created_by_name
       FROM stock_movements sm
       JOIN minerals m ON m.id = sm.mineral_id
       JOIN warehouses w ON w.id = sm.warehouse_id
       LEFT JOIN users u ON u.id = sm.created_by
       ${where}
       ORDER BY sm.date DESC, sm.id DESC
       LIMIT ?`,
      ...params,
      limit
    )
  );
});

router.post('/movements', async (c) => {
  const b = await readBody(c);
  if (!isId(b.mineral_id) || !(await get('SELECT id FROM minerals WHERE id = ?', b.mineral_id))) throw badReq('Unknown product');
  if (!isId(b.warehouse_id) || !(await get('SELECT id FROM warehouses WHERE id = ?', b.warehouse_id))) throw badReq('Unknown warehouse');
  if (!['in', 'out', 'adjust'].includes(b.type)) throw badReq('Type must be in, out or adjust');
  if (b.type === 'adjust' ? !isNum(b.quantity) || b.quantity === 0 : !isPos(b.quantity)) {
    throw badReq(b.type === 'adjust' ? 'Adjustment quantity must be a non-zero number (negative to reduce)' : 'Quantity must be greater than 0');
  }
  if (!isDate(b.date)) throw badReq('Date is required (YYYY-MM-DD)');
  const id = await svc.createMovement(
    {
      mineral_id: b.mineral_id, warehouse_id: b.warehouse_id, type: b.type, quantity: b.quantity,
      date: b.date, reference: isStr(b.reference) ? b.reference.trim() : null, notes: isStr(b.notes) ? b.notes.trim() : null,
    },
    c.get('user').id
  );
  return c.json(await get('SELECT * FROM stock_movements WHERE id = ?', id), 201);
});

router.post('/transfer', async (c) => {
  const b = await readBody(c);
  if (!isId(b.mineral_id) || !(await get('SELECT id FROM minerals WHERE id = ?', b.mineral_id))) throw badReq('Unknown product');
  if (!isId(b.from_warehouse_id) || !(await get('SELECT id FROM warehouses WHERE id = ?', b.from_warehouse_id))) throw badReq('Unknown source warehouse');
  if (!isId(b.to_warehouse_id) || !(await get('SELECT id FROM warehouses WHERE id = ?', b.to_warehouse_id))) throw badReq('Unknown destination warehouse');
  if (b.from_warehouse_id === b.to_warehouse_id) throw badReq('Source and destination warehouses must differ');
  if (!isPos(b.quantity)) throw badReq('Quantity must be greater than 0');
  if (!isDate(b.date)) throw badReq('Date is required (YYYY-MM-DD)');
  const group = await svc.createTransfer(
    {
      mineral_id: b.mineral_id, from_warehouse_id: b.from_warehouse_id, to_warehouse_id: b.to_warehouse_id,
      quantity: b.quantity, date: b.date, notes: isStr(b.notes) ? b.notes.trim() : null,
    },
    c.get('user').id
  );
  return c.json({ transfer_group: group }, 201);
});

router.delete('/movements/:id', requireRole('manager'), async (c) => {
  const movement = await get('SELECT * FROM stock_movements WHERE id = ?', Number(c.req.param('id')));
  if (!movement) return c.json({ error: 'Movement not found' }, 404);
  if (movement.source === 'production') {
    return c.json({ error: 'This movement belongs to a production record — delete the production record instead' }, 409);
  }
  if (movement.source === 'order') {
    return c.json({ error: `This movement belongs to order ${movement.reference} — use an adjustment instead` }, 409);
  }
  if (movement.source === 'sample') {
    return c.json({ error: `This movement belongs to sample ${movement.reference} and backs its marketing-expense line — post an adjustment instead` }, 409);
  }
  const legs = movement.transfer_group
    ? await all('SELECT * FROM stock_movements WHERE transfer_group = ?', movement.transfer_group)
    : [movement];
  // Removing an inbound quantity must not leave that warehouse negative.
  for (const leg of legs) {
    const effect = leg.type === 'out' ? -leg.quantity : leg.quantity;
    if (effect > 0 && (await svc.stockOf(leg.mineral_id, leg.warehouse_id)) - effect < -1e-9) {
      return c.json({ error: 'Cannot delete: the quantity has already been consumed from stock' }, 409);
    }
  }
  await batch(legs.map((leg) => ({ sql: 'DELETE FROM stock_movements WHERE id = ?', params: [leg.id] })));
  return c.json({ ok: true, deleted: legs.length });
});

export default router;
