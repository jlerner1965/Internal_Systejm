const express = require('express');
const { get, all, run, N } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isNonNeg, isNum, isDate, isId } = require('../validate');

// Generic CRUD router for master-data entities. Reads are open to all roles;
// writes require manager unless `writeRole` says otherwise (records a staff
// role keeps, such as marketing figures), and deletes require `deleteRole`,
// which defaults to the write role. `parse` returns a column->value object or null after
// sending a 400; it also gets the request, for tables that record who made the
// change. `inUse` returns a message blocking deletion, or null. `conflict` is
// the 409 message when a UNIQUE column collides. `listParams` supplies the
// values for any `?` in `listSql` at request time (today's date, for one).
function crudRouter({
  table, orderBy = 'name', listSql, listParams, listMap, parse, inUse, after,
  conflict = 'A record with that name/code already exists',
  writeRole = 'manager', deleteRole = writeRole,
}) {
  const router = express.Router();
  // `after(row, req)` runs once a write has landed — for a table whose writes
  // can raise a notification.

  const byId = (id) => get(`SELECT * FROM ${table} WHERE id = ?`, id);

  // `listMap(rows)` finishes the list in code — the lead score, for one.
  router.get('/', (req, res) => {
    const rows = listSql ? all(listSql, ...(listParams ? listParams() : [])) : all(`SELECT * FROM ${table} ORDER BY ${orderBy}`);
    res.json(listMap ? listMap(rows) : rows);
  });

  router.post('/', requireRole(writeRole), (req, res) => {
    const row = parse(req.body || {}, res, req);
    if (!row) return;
    const cols = Object.keys(row);
    try {
      const r = run(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        ...cols.map((c) => N(row[c]))
      );
      const saved = byId(Number(r.lastInsertRowid));
      if (after) after(saved, req);
      res.status(201).json(saved);
    } catch (err) {
      if (/UNIQUE constraint/.test(err.message)) return res.status(409).json({ error: conflict });
      throw err;
    }
  });

  router.put('/:id', requireRole(writeRole), (req, res) => {
    const id = Number(req.params.id);
    if (!byId(id)) return res.status(404).json({ error: 'Not found' });
    const row = parse(req.body || {}, res, req);
    if (!row) return;
    const cols = Object.keys(row);
    try {
      run(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => N(row[c])), id);
      const saved = byId(id);
      if (after) after(saved, req);
      res.json(saved);
    } catch (err) {
      if (/UNIQUE constraint/.test(err.message)) return res.status(409).json({ error: conflict });
      throw err;
    }
  });

  router.delete('/:id', requireRole(deleteRole), (req, res) => {
    const id = Number(req.params.id);
    if (!byId(id)) return res.status(404).json({ error: 'Not found' });
    const blocked = inUse ? inUse(id) : null;
    if (blocked) return res.status(409).json({ error: blocked });
    run(`DELETE FROM ${table} WHERE id = ?`, id);
    res.json({ ok: true });
  });

  return router;
}

const count = (sql, id) => get(sql, id).c;

// ---- minerals ---------------------------------------------------------------
const minerals = crudRouter({
  table: 'minerals',
  parse(b, res) {
    if (!isStr(b.name)) return bad(res, 'Name is required');
    if (!isStr(b.code)) return bad(res, 'Code is required');
    if (!isNonNeg(b.price_per_unit)) return bad(res, 'Price per tonne must be a number ≥ 0');
    if (!isNonNeg(b.min_stock)) return bad(res, 'Minimum stock must be a number ≥ 0');
    return {
      name: b.name.trim(),
      code: b.code.trim().toUpperCase(),
      grade: b.grade?.trim(),
      unit: isStr(b.unit) ? b.unit.trim() : 't',
      price_per_unit: b.price_per_unit,
      min_stock: b.min_stock,
      description: b.description?.trim(),
    };
  },
  inUse(id) {
    const m = count('SELECT COUNT(*) AS c FROM stock_movements WHERE mineral_id = ?', id);
    if (m) return `Cannot delete: mineral has ${m} stock movement(s)`;
    const o = count('SELECT COUNT(*) AS c FROM order_items WHERE mineral_id = ?', id);
    if (o) return `Cannot delete: mineral is used in ${o} order line(s)`;
    const p = count('SELECT COUNT(*) AS c FROM production_records WHERE mineral_id = ?', id);
    if (p) return `Cannot delete: mineral has ${p} production record(s)`;
    return null;
  },
});

// ---- warehouses -------------------------------------------------------------
const warehouses = crudRouter({
  table: 'warehouses',
  parse(b, res) {
    if (!isStr(b.name)) return bad(res, 'Name is required');
    if (b.capacity != null && b.capacity !== '' && !isNonNeg(b.capacity)) return bad(res, 'Capacity must be a number ≥ 0');
    return {
      name: b.name.trim(),
      location: b.location?.trim(),
      capacity: isNum(b.capacity) ? b.capacity : null,
      notes: b.notes?.trim(),
    };
  },
  inUse(id) {
    const m = count('SELECT COUNT(*) AS c FROM stock_movements WHERE warehouse_id = ?', id);
    if (m) return `Cannot delete: warehouse has ${m} stock movement(s)`;
    const o = count('SELECT COUNT(*) AS c FROM orders WHERE warehouse_id = ?', id);
    if (o) return `Cannot delete: warehouse is used by ${o} order(s)`;
    const p = count('SELECT COUNT(*) AS c FROM production_records WHERE warehouse_id = ?', id);
    if (p) return `Cannot delete: warehouse has ${p} production record(s)`;
    const s = count('SELECT COUNT(*) AS c FROM shipments WHERE origin_warehouse_id = ?', id);
    if (s) return `Cannot delete: warehouse is used by ${s} shipment(s)`;
    return null;
  },
});

// ---- mine sites -------------------------------------------------------------
const SITE_STATUSES = ['active', 'paused', 'closed'];
const SITE_CODE_RE = /^[A-Z]{2}-[A-Z0-9]{2,6}-\d{2}$/;
const sites = crudRouter({
  table: 'mine_sites',
  parse(b, res) {
    if (!isStr(b.name)) return bad(res, 'Name is required');
    if (!SITE_STATUSES.includes(b.status)) return bad(res, 'Status must be active, paused or closed');
    const code = isStr(b.code) ? b.code.trim().toUpperCase() : null;
    if (code && !SITE_CODE_RE.test(code)) {
      return bad(res, 'Site code must look like CA-STK-01 (state, short name, number)');
    }
    return {
      name: b.name.trim(),
      code,
      location: b.location?.trim(),
      status: b.status,
      manager_name: b.manager_name?.trim(),
      notes: b.notes?.trim(),
    };
  },
  inUse(id) {
    const p = count('SELECT COUNT(*) AS c FROM production_records WHERE site_id = ?', id);
    if (p) return `Cannot delete: site has ${p} production record(s)`;
    const e = count('SELECT COUNT(*) AS c FROM equipment WHERE site_id = ?', id);
    if (e) return `Cannot delete: ${e} equipment unit(s) are assigned to this site`;
    const site = get('SELECT code FROM mine_sites WHERE id = ?', id);
    if (site?.code) {
      const x = count('SELECT COUNT(*) AS c FROM expenses WHERE site_code = ?', site.code);
      if (x) return `Cannot delete: ${x} expense(s) carry site code ${site.code}`;
    }
    return null;
  },
});

// Admin "New site" action (transferable site model): creates the site record
// with everything the modules expect — blank site inputs, an empty markets
// table, zero budgets that warn until an admin sets them, an empty equipment
// schedule and a zero FOB obligation. After this, an expense can be submitted
// against the new site code immediately.
sites.post('/bootstrap', requireRole('admin'), (req, res) => {
  const b = req.body || {};
  const svc = require('../services');
  const { today } = require('../validate');
  if (!isStr(b.name)) return bad(res, 'Name is required');
  if (!isStr(b.code)) return bad(res, 'Site code is required (e.g. TX-HOU-01)');
  const code = b.code.trim().toUpperCase();
  if (!SITE_CODE_RE.test(code)) return bad(res, 'Site code must look like CA-STK-01 (state, short name, number)');
  const id = svc.bootstrapSite(
    {
      name: b.name.trim(),
      code,
      location: b.location?.trim(),
      manager_name: b.manager_name?.trim(),
      notes: b.notes?.trim(),
    },
    today().slice(0, 7)
  );
  res.status(201).json(get('SELECT * FROM mine_sites WHERE id = ?', id));
});

// ---- customers --------------------------------------------------------------
// The lead fields a company form may carry, saved beside the row (leads.js).
const leadFields = (b) => {
  const out = {};
  for (const k of ['source', 'segment', 'owner_id', 'ask', 'website', 'next_step', 'next_step_at']) if (k in b) out[k] = b[k] === '' ? null : b[k];
  return out;
};
const leads = require('../leads');
const customers = crudRouter({
  table: 'customers',
  // Every company with its lead details and what has happened with it.
  listSql: `SELECT * FROM (${leads.LIST_SQL}) ORDER BY name COLLATE NOCASE`,
  listMap: (rows) => {
    const day = require('../validate').today();
    return rows.map((r) => leads.withScore(r, day));
  },
  // Adding a company is a sales step: anyone. Managers delete.
  writeRole: 'staff',
  deleteRole: 'manager',
  after: (row, req) => leads.upsertLead(row.id, { ...(get('SELECT * FROM lead_details WHERE customer_id = ?', row.id) || {}), ...leadFields(req.body || {}) }, req.user.id),
  parse(b, res) {
    if (!isStr(b.name)) return bad(res, 'Name is required');
    return {
      name: b.name.trim(),
      contact_name: b.contact_name?.trim(),
      email: b.email?.trim(),
      phone: b.phone?.trim(),
      address: b.address?.trim(),
      country: b.country?.trim(),
      notes: b.notes?.trim(),
    };
  },
  inUse(id) {
    const o = count('SELECT COUNT(*) AS c FROM orders WHERE customer_id = ?', id);
    if (o) return `Cannot delete: customer has ${o} order(s)`;
    const i = count('SELECT COUNT(*) AS c FROM invoices WHERE customer_id = ?', id);
    if (i) return `Cannot delete: customer has ${i} invoice(s)`;
    const s = count('SELECT COUNT(*) AS c FROM shipments WHERE customer_id = ?', id);
    if (s) return `Cannot delete: customer has ${s} shipment(s)`;
    const sm = count('SELECT COUNT(*) AS c FROM samples WHERE customer_id = ?', id);
    if (sm) return `Cannot delete: customer has ${sm} sample(s)`;
    return null;
  },
});

// Named contacts per account (used by the samples program). Open to staff —
// adding a contact is a sales step, like logging maintenance is an ops step.
customers.get('/:id/contacts', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM customers WHERE id = ?', id)) return res.status(404).json({ error: 'Customer not found' });
  res.json(all('SELECT * FROM contacts WHERE customer_id = ? ORDER BY name', id));
});

customers.post('/:id/contacts', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM customers WHERE id = ?', id)) return res.status(404).json({ error: 'Customer not found' });
  const b = req.body || {};
  if (!isStr(b.name)) return bad(res, 'Contact name is required');
  const r = run(
    'INSERT INTO contacts (customer_id, name, title, email, phone, notes) VALUES (?, ?, ?, ?, ?, ?)',
    id, b.name.trim(), N(b.title?.trim()), N(b.email?.trim()), N(b.phone?.trim()), N(b.notes?.trim())
  );
  res.status(201).json(get('SELECT * FROM contacts WHERE id = ?', Number(r.lastInsertRowid)));
});

// ---- equipment (+ maintenance logs) -----------------------------------------
const EQUIPMENT_STATUSES = ['operational', 'maintenance', 'out_of_service'];
const equipment = crudRouter({
  table: 'equipment',
  listSql: `SELECT e.*, s.name AS site_name,
              (SELECT COUNT(*) FROM maintenance_logs ml WHERE ml.equipment_id = e.id) AS maintenance_count,
              (SELECT IFNULL(SUM(cost), 0) FROM maintenance_logs ml WHERE ml.equipment_id = e.id) AS maintenance_cost
            FROM equipment e LEFT JOIN mine_sites s ON s.id = e.site_id ORDER BY e.name`,
  parse(b, res) {
    if (!isStr(b.name)) return bad(res, 'Name is required');
    if (!isStr(b.type)) return bad(res, 'Type is required');
    if (!EQUIPMENT_STATUSES.includes(b.status)) return bad(res, 'Status must be operational, maintenance or out_of_service');
    if (b.site_id != null && b.site_id !== '' && !get('SELECT id FROM mine_sites WHERE id = ?', b.site_id)) {
      return bad(res, 'Unknown site');
    }
    return {
      name: b.name.trim(),
      type: b.type.trim(),
      plate_or_serial: b.plate_or_serial?.trim(),
      site_id: isId(b.site_id) ? b.site_id : null,
      status: b.status,
      notes: b.notes?.trim(),
    };
  },
  inUse(id) {
    const s = count('SELECT COUNT(*) AS c FROM shipments WHERE equipment_id = ?', id);
    if (s) return `Cannot delete: equipment is assigned to ${s} shipment(s)`;
    return null;
  },
});

equipment.get('/:id/maintenance', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM equipment WHERE id = ?', id)) return res.status(404).json({ error: 'Equipment not found' });
  res.json(all('SELECT * FROM maintenance_logs WHERE equipment_id = ? ORDER BY date DESC, id DESC', id));
});

equipment.post('/:id/maintenance', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM equipment WHERE id = ?', id)) return res.status(404).json({ error: 'Equipment not found' });
  const b = req.body || {};
  if (!isDate(b.date)) return bad(res, 'Date is required (YYYY-MM-DD)');
  if (!isStr(b.description)) return bad(res, 'Description is required');
  if (b.cost != null && b.cost !== '' && !isNonNeg(b.cost)) return bad(res, 'Cost must be a number ≥ 0');
  const r = run(
    'INSERT INTO maintenance_logs (equipment_id, date, description, cost, performed_by) VALUES (?, ?, ?, ?, ?)',
    id, b.date, b.description.trim(), isNum(b.cost) ? b.cost : 0, N(b.performed_by?.trim())
  );
  res.status(201).json(get('SELECT * FROM maintenance_logs WHERE id = ?', Number(r.lastInsertRowid)));
});

equipment.delete('/:id/maintenance/:logId', requireRole('manager'), (req, res) => {
  const logId = Number(req.params.logId);
  const log = get('SELECT * FROM maintenance_logs WHERE id = ? AND equipment_id = ?', logId, Number(req.params.id));
  if (!log) return res.status(404).json({ error: 'Log not found' });
  run('DELETE FROM maintenance_logs WHERE id = ?', logId);
  res.json({ ok: true });
});

module.exports = { minerals, warehouses, sites, customers, equipment, crudRouter };
