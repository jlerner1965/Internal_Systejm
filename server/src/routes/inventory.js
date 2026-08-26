const express = require('express');
const { get, all, run, tx } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isNum, isPos, isDate, isId } = require('../validate');
const svc = require('../services');

const router = express.Router();

router.get('/stock', (req, res) => {
  const warehouses = all('SELECT id, name FROM warehouses ORDER BY name');
  const minerals = all('SELECT id, name, code, grade, unit, price_per_unit, min_stock FROM minerals ORDER BY name');
  const sums = all(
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
  res.json({ warehouses, stock });
});

router.get('/movements', (req, res) => {
  const clauses = [];
  const params = [];
  if (req.query.mineral_id) {
    clauses.push('sm.mineral_id = ?');
    params.push(Number(req.query.mineral_id));
  }
  if (req.query.warehouse_id) {
    clauses.push('sm.warehouse_id = ?');
    params.push(Number(req.query.warehouse_id));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  res.json(
    all(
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

router.post('/movements', (req, res) => {
  const b = req.body || {};
  if (!isId(b.mineral_id) || !get('SELECT id FROM minerals WHERE id = ?', b.mineral_id)) return bad(res, 'Unknown mineral');
  if (!isId(b.warehouse_id) || !get('SELECT id FROM warehouses WHERE id = ?', b.warehouse_id)) return bad(res, 'Unknown warehouse');
  if (!['in', 'out', 'adjust'].includes(b.type)) return bad(res, 'Type must be in, out or adjust');
  if (b.type === 'adjust' ? !isNum(b.quantity) || b.quantity === 0 : !isPos(b.quantity)) {
    return bad(res, b.type === 'adjust' ? 'Adjustment quantity must be a non-zero number (negative to reduce)' : 'Quantity must be greater than 0');
  }
  if (!isDate(b.date)) return bad(res, 'Date is required (YYYY-MM-DD)');
  const id = svc.createMovement(
    {
      mineral_id: b.mineral_id, warehouse_id: b.warehouse_id, type: b.type, quantity: b.quantity,
      date: b.date, reference: isStr(b.reference) ? b.reference.trim() : null, notes: isStr(b.notes) ? b.notes.trim() : null,
    },
    req.user.id
  );
  res.status(201).json(get('SELECT * FROM stock_movements WHERE id = ?', id));
});

router.post('/transfer', (req, res) => {
  const b = req.body || {};
  if (!isId(b.mineral_id) || !get('SELECT id FROM minerals WHERE id = ?', b.mineral_id)) return bad(res, 'Unknown mineral');
  if (!isId(b.from_warehouse_id) || !get('SELECT id FROM warehouses WHERE id = ?', b.from_warehouse_id)) return bad(res, 'Unknown source warehouse');
  if (!isId(b.to_warehouse_id) || !get('SELECT id FROM warehouses WHERE id = ?', b.to_warehouse_id)) return bad(res, 'Unknown destination warehouse');
  if (b.from_warehouse_id === b.to_warehouse_id) return bad(res, 'Source and destination warehouses must differ');
  if (!isPos(b.quantity)) return bad(res, 'Quantity must be greater than 0');
  if (!isDate(b.date)) return bad(res, 'Date is required (YYYY-MM-DD)');
  const group = svc.createTransfer(
    {
      mineral_id: b.mineral_id, from_warehouse_id: b.from_warehouse_id, to_warehouse_id: b.to_warehouse_id,
      quantity: b.quantity, date: b.date, notes: isStr(b.notes) ? b.notes.trim() : null,
    },
    req.user.id
  );
  res.status(201).json({ transfer_group: group });
});

router.delete('/movements/:id', requireRole('manager'), (req, res) => {
  const movement = get('SELECT * FROM stock_movements WHERE id = ?', Number(req.params.id));
  if (!movement) return res.status(404).json({ error: 'Movement not found' });
  if (movement.source === 'production') {
    return res.status(409).json({ error: 'This movement belongs to a production record — delete the production record instead' });
  }
  if (movement.source === 'order') {
    return res.status(409).json({ error: `This movement belongs to order ${movement.reference} — use an adjustment instead` });
  }
  if (movement.source === 'sample') {
    return res.status(409).json({ error: `This movement belongs to sample ${movement.reference} and backs its marketing-expense line — post an adjustment instead` });
  }
  const legs = movement.transfer_group
    ? all('SELECT * FROM stock_movements WHERE transfer_group = ?', movement.transfer_group)
    : [movement];
  tx(() => {
    // Removing an inbound quantity must not leave that warehouse negative.
    for (const leg of legs) {
      const effect = leg.type === 'out' ? -leg.quantity : leg.quantity;
      if (effect > 0 && svc.stockOf(leg.mineral_id, leg.warehouse_id) - effect < -1e-9) {
        throw new svc.ApiError(409, 'Cannot delete: the quantity has already been consumed from stock');
      }
    }
    for (const leg of legs) run('DELETE FROM stock_movements WHERE id = ?', leg.id);
  });
  res.json({ ok: true, deleted: legs.length });
});

module.exports = router;
