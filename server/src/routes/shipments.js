const express = require('express');
const { get, all, run, N } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isPos, isDate, isId, today } = require('../validate');
const svc = require('../services');

const router = express.Router();

const LIST_SQL = `
  SELECT s.*, c.name AS customer, w.name AS origin_warehouse, o.order_number, e.name AS equipment_name
  FROM shipments s
  LEFT JOIN customers c ON c.id = s.customer_id
  LEFT JOIN warehouses w ON w.id = s.origin_warehouse_id
  LEFT JOIN orders o ON o.id = s.order_id
  LEFT JOIN equipment e ON e.id = s.equipment_id`;

router.get('/', (req, res) => {
  const status = req.query.status;
  if (status) return res.json(all(`${LIST_SQL} WHERE s.status = ? ORDER BY s.scheduled_date DESC, s.id DESC`, status));
  res.json(
    all(`${LIST_SQL}
         ORDER BY CASE s.status WHEN 'in_transit' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END,
                  s.scheduled_date DESC, s.id DESC`)
  );
});

function parseShipment(b, res) {
  if (b.order_id != null && b.order_id !== '' && (!isId(b.order_id) || !get('SELECT id FROM orders WHERE id = ?', b.order_id))) {
    return bad(res, 'Unknown order');
  }
  if (b.customer_id != null && b.customer_id !== '' && (!isId(b.customer_id) || !get('SELECT id FROM customers WHERE id = ?', b.customer_id))) {
    return bad(res, 'Unknown customer');
  }
  if (b.origin_warehouse_id != null && b.origin_warehouse_id !== '' && (!isId(b.origin_warehouse_id) || !get('SELECT id FROM warehouses WHERE id = ?', b.origin_warehouse_id))) {
    return bad(res, 'Unknown warehouse');
  }
  if (b.equipment_id != null && b.equipment_id !== '' && (!isId(b.equipment_id) || !get('SELECT id FROM equipment WHERE id = ?', b.equipment_id))) {
    return bad(res, 'Unknown equipment');
  }
  if (!isStr(b.destination)) return bad(res, 'Destination is required');
  if (!isDate(b.scheduled_date)) return bad(res, 'Scheduled date is required (YYYY-MM-DD)');
  if (b.tonnage != null && b.tonnage !== '' && !isPos(b.tonnage)) return bad(res, 'Tonnage must be greater than 0');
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

router.post('/', (req, res) => {
  const parsed = parseShipment(req.body || {}, res);
  if (!parsed) return;
  const id = svc.createShipment(parsed, req.user.id);
  res.status(201).json(get(`${LIST_SQL} WHERE s.id = ?`, id));
});

router.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  const shipment = get('SELECT * FROM shipments WHERE id = ?', id);
  if (!shipment) return res.status(404).json({ error: 'Shipment not found' });
  if (shipment.status !== 'scheduled') return res.status(409).json({ error: 'Only scheduled shipments can be edited' });
  const parsed = parseShipment(req.body || {}, res);
  if (!parsed) return;
  run(
    `UPDATE shipments SET order_id = ?, customer_id = ?, origin_warehouse_id = ?, equipment_id = ?,
       destination = ?, carrier = ?, scheduled_date = ?, tonnage = ?, notes = ? WHERE id = ?`,
    N(parsed.order_id), N(parsed.customer_id), N(parsed.origin_warehouse_id), N(parsed.equipment_id),
    parsed.destination, N(parsed.carrier), parsed.scheduled_date, N(parsed.tonnage), N(parsed.notes), id
  );
  res.json(get(`${LIST_SQL} WHERE s.id = ?`, id));
});

router.post('/:id/status', (req, res) => {
  const id = Number(req.params.id);
  const status = req.body?.status;
  if (!['in_transit', 'delivered', 'cancelled'].includes(status)) {
    return bad(res, 'Status must be in_transit, delivered or cancelled');
  }
  svc.setShipmentStatus(id, status, today());
  res.json(get(`${LIST_SQL} WHERE s.id = ?`, id));
});

router.delete('/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const shipment = get('SELECT * FROM shipments WHERE id = ?', id);
  if (!shipment) return res.status(404).json({ error: 'Shipment not found' });
  if (!['scheduled', 'cancelled'].includes(shipment.status)) {
    return res.status(409).json({ error: 'Only scheduled or cancelled shipments can be deleted' });
  }
  run('DELETE FROM shipments WHERE id = ?', id);
  res.json({ ok: true });
});

module.exports = router;
