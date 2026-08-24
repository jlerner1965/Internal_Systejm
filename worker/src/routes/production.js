import { Hono } from 'hono';
import { get, all } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isDate, isId, readBody } from '../validate.js';
import * as svc from '../services.js';

const router = new Hono();

router.get('/', async (c) => {
  const clauses = [];
  const params = [];
  if (c.req.query('site_id')) {
    clauses.push('pr.site_id = ?');
    params.push(Number(c.req.query('site_id')));
  }
  if (c.req.query('mineral_id')) {
    clauses.push('pr.mineral_id = ?');
    params.push(Number(c.req.query('mineral_id')));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Number(c.req.query('limit')) || 200, 1000);
  return c.json(
    await all(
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

router.post('/', async (c) => {
  const b = await readBody(c);
  if (!isId(b.site_id) || !(await get('SELECT id FROM mine_sites WHERE id = ?', b.site_id))) throw badReq('Unknown site');
  if (!isId(b.mineral_id) || !(await get('SELECT id FROM minerals WHERE id = ?', b.mineral_id))) throw badReq('Unknown product');
  if (!isId(b.warehouse_id) || !(await get('SELECT id FROM warehouses WHERE id = ?', b.warehouse_id))) throw badReq('Unknown warehouse');
  if (!isDate(b.date)) throw badReq('Date is required (YYYY-MM-DD)');
  if (!isPos(b.quantity)) throw badReq('Quantity must be greater than 0');
  const id = await svc.createProduction(
    {
      site_id: b.site_id, mineral_id: b.mineral_id, warehouse_id: b.warehouse_id,
      date: b.date, quantity: b.quantity,
      grade_note: isStr(b.grade_note) ? b.grade_note.trim() : null,
      notes: isStr(b.notes) ? b.notes.trim() : null,
    },
    c.get('user').id
  );
  return c.json(await get('SELECT * FROM production_records WHERE id = ?', id), 201);
});

router.delete('/:id', requireRole('manager'), async (c) => {
  await svc.deleteProduction(Number(c.req.param('id')));
  return c.json({ ok: true });
});

export default router;
