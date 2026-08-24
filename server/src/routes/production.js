const express = require('express');
const { get, all } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isPos, isDate, isId } = require('../validate');
const svc = require('../services');

const router = express.Router();

router.get('/', (req, res) => {
  const clauses = [];
  const params = [];
  if (req.query.site_id) {
    clauses.push('pr.site_id = ?');
    params.push(Number(req.query.site_id));
  }
  if (req.query.mineral_id) {
    clauses.push('pr.mineral_id = ?');
    params.push(Number(req.query.mineral_id));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  res.json(
    all(
      `SELECT pr.*, s.name AS site, m.name AS mineral, m.code AS mineral_code, w.name AS warehouse, u.full_name AS created_by_name
       FROM production_records pr
       JOIN mine_sites s ON s.id = pr.site_id
       JOIN minerals m ON m.id = pr.mineral_id
       JOIN warehouses w ON w.id = pr.warehouse_id
       LEFT JOIN users u ON u.id = pr.created_by
       ${where}
       ORDER BY pr.date DESC, pr.id DESC
       LIMIT ?`,
      ...params,
      limit
    )
  );
});

router.post('/', (req, res) => {
  const b = req.body || {};
  if (!isId(b.site_id) || !get('SELECT id FROM mine_sites WHERE id = ?', b.site_id)) return bad(res, 'Unknown mine site');
  if (!isId(b.mineral_id) || !get('SELECT id FROM minerals WHERE id = ?', b.mineral_id)) return bad(res, 'Unknown mineral');
  if (!isId(b.warehouse_id) || !get('SELECT id FROM warehouses WHERE id = ?', b.warehouse_id)) return bad(res, 'Unknown warehouse');
  if (!isDate(b.date)) return bad(res, 'Date is required (YYYY-MM-DD)');
  if (!isPos(b.quantity)) return bad(res, 'Quantity must be greater than 0');
  const id = svc.createProduction(
    {
      site_id: b.site_id, mineral_id: b.mineral_id, warehouse_id: b.warehouse_id,
      date: b.date, quantity: b.quantity,
      grade_note: isStr(b.grade_note) ? b.grade_note.trim() : null,
      notes: isStr(b.notes) ? b.notes.trim() : null,
    },
    req.user.id
  );
  res.status(201).json(get('SELECT * FROM production_records WHERE id = ?', id));
});

router.delete('/:id', requireRole('manager'), (req, res) => {
  svc.deleteProduction(Number(req.params.id));
  res.json({ ok: true });
});

module.exports = router;
