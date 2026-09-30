import { Hono } from 'hono';
import { get, all, run, N } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isNum, isNonNeg, isDate, isId, readBody, today, billingAddress } from '../validate.js';
import * as leads from '../leads.js';

// Generic CRUD router for master-data entities, mirroring the Express factory.
// Reads are open to all roles; writes require manager unless `writeRole` says
// otherwise (records a staff role keeps, such as marketing figures), and
// deletes require `deleteRole`, which defaults to the write role. `parse` returns a
// column->value object or throws a 400; it also gets the context, for tables
// that record who made the change. `inUse` returns a blocking message or null.
// `conflict` is the 409 message when a UNIQUE column collides. `listParams`
// supplies the values for any `?` in `listSql` at request time (today's date,
// for one).
export function crudRouter({
  table, orderBy = 'name', listSql, listParams, listMap, parse, inUse, after,
  conflict = 'A record with that name/code already exists',
  writeRole = 'manager', deleteRole = writeRole,
}) {
  const router = new Hono();
  // `after(row, c)` runs once a write has landed — for a table whose writes
  // can raise a notification.

  const byId = (id) => get(`SELECT * FROM ${table} WHERE id = ?`, id);

  // `listMap(rows)` finishes the list in code — the lead score, for one.
  router.get('/', async (c) => {
    const rows = listSql
      ? await all(listSql, ...(listParams ? listParams() : []))
      : await all(`SELECT * FROM ${table} ORDER BY ${orderBy}`);
    return c.json(listMap ? listMap(rows) : rows);
  });

  router.post('/', requireRole(writeRole), async (c) => {
    const row = await parse(await readBody(c), c);
    const cols = Object.keys(row);
    try {
      const r = await run(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        ...cols.map((col) => N(row[col]))
      );
      const saved = await byId(Number(r.lastInsertRowid));
      if (after) await after(saved, c);
      return c.json(saved, 201);
    } catch (err) {
      if (/UNIQUE constraint/.test(String(err?.message))) return c.json({ error: conflict }, 409);
      throw err;
    }
  });

  router.put('/:id', requireRole(writeRole), async (c) => {
    const id = Number(c.req.param('id'));
    if (!(await byId(id))) return c.json({ error: 'Not found' }, 404);
    const row = await parse(await readBody(c), c);
    const cols = Object.keys(row);
    try {
      await run(`UPDATE ${table} SET ${cols.map((col) => `${col} = ?`).join(', ')} WHERE id = ?`, ...cols.map((col) => N(row[col])), id);
      const saved = await byId(id);
      if (after) await after(saved, c);
      return c.json(saved);
    } catch (err) {
      if (/UNIQUE constraint/.test(String(err?.message))) return c.json({ error: conflict }, 409);
      throw err;
    }
  });

  router.delete('/:id', requireRole(deleteRole), async (c) => {
    const id = Number(c.req.param('id'));
    if (!(await byId(id))) return c.json({ error: 'Not found' }, 404);
    const blocked = inUse ? await inUse(id) : null;
    if (blocked) return c.json({ error: blocked }, 409);
    await run(`DELETE FROM ${table} WHERE id = ?`, id);
    return c.json({ ok: true });
  });

  return router;
}

const count = async (sql, id) => (await get(sql, id)).c;

// ---- minerals / products ----------------------------------------------------
export const minerals = crudRouter({
  table: 'minerals',
  parse(b) {
    if (!isStr(b.name)) throw badReq('Name is required');
    if (!isStr(b.code)) throw badReq('Code is required');
    if (!isNonNeg(b.price_per_unit)) throw badReq('Price per unit must be a number ≥ 0');
    if (!isNonNeg(b.min_stock)) throw badReq('Minimum stock must be a number ≥ 0');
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
  async inUse(id) {
    const m = await count('SELECT COUNT(*) AS c FROM stock_movements WHERE mineral_id = ?', id);
    if (m) return `Cannot delete: product has ${m} stock movement(s)`;
    const o = await count('SELECT COUNT(*) AS c FROM order_items WHERE mineral_id = ?', id);
    if (o) return `Cannot delete: product is used in ${o} order line(s)`;
    const p = await count('SELECT COUNT(*) AS c FROM production_records WHERE mineral_id = ?', id);
    if (p) return `Cannot delete: product has ${p} production record(s)`;
    return null;
  },
});

// ---- warehouses -------------------------------------------------------------
export const warehouses = crudRouter({
  table: 'warehouses',
  parse(b) {
    if (!isStr(b.name)) throw badReq('Name is required');
    if (b.capacity != null && b.capacity !== '' && !isNonNeg(b.capacity)) throw badReq('Capacity must be a number ≥ 0');
    return {
      name: b.name.trim(),
      location: b.location?.trim(),
      capacity: isNum(b.capacity) ? b.capacity : null,
      notes: b.notes?.trim(),
    };
  },
  async inUse(id) {
    const m = await count('SELECT COUNT(*) AS c FROM stock_movements WHERE warehouse_id = ?', id);
    if (m) return `Cannot delete: warehouse has ${m} stock movement(s)`;
    const o = await count('SELECT COUNT(*) AS c FROM orders WHERE warehouse_id = ?', id);
    if (o) return `Cannot delete: warehouse is used by ${o} order(s)`;
    const p = await count('SELECT COUNT(*) AS c FROM production_records WHERE warehouse_id = ?', id);
    if (p) return `Cannot delete: warehouse has ${p} production record(s)`;
    const s = await count('SELECT COUNT(*) AS c FROM shipments WHERE origin_warehouse_id = ?', id);
    if (s) return `Cannot delete: warehouse is used by ${s} shipment(s)`;
    return null;
  },
});

// ---- mine sites -------------------------------------------------------------
const SITE_STATUSES = ['active', 'paused', 'closed'];
const SITE_CODE_RE = /^[A-Z]{2}-[A-Z0-9]{2,6}-\d{2}$/;
export const sites = crudRouter({
  table: 'mine_sites',
  parse(b) {
    if (!isStr(b.name)) throw badReq('Name is required');
    if (!SITE_STATUSES.includes(b.status)) throw badReq('Status must be active, paused or closed');
    const code = isStr(b.code) ? b.code.trim().toUpperCase() : null;
    if (code && !SITE_CODE_RE.test(code)) {
      throw badReq('Site code must look like CA-STK-01 (state, short name, number)');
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
  async inUse(id) {
    const p = await count('SELECT COUNT(*) AS c FROM production_records WHERE site_id = ?', id);
    if (p) return `Cannot delete: site has ${p} production record(s)`;
    const e = await count('SELECT COUNT(*) AS c FROM equipment WHERE site_id = ?', id);
    if (e) return `Cannot delete: ${e} equipment unit(s) are assigned to this site`;
    const site = await get('SELECT code FROM mine_sites WHERE id = ?', id);
    if (site?.code) {
      const x = await count('SELECT COUNT(*) AS c FROM expenses WHERE site_code = ?', site.code);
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
sites.post('/bootstrap', requireRole('admin'), async (c) => {
  const svc = await import('../services.js');
  const { today } = await import('../validate.js');
  const b = await readBody(c);
  if (!isStr(b.name)) throw badReq('Name is required');
  if (!isStr(b.code)) throw badReq('Site code is required (e.g. TX-HOU-01)');
  const code = b.code.trim().toUpperCase();
  if (!SITE_CODE_RE.test(code)) throw badReq('Site code must look like CA-STK-01 (state, short name, number)');
  const id = await svc.bootstrapSite(
    {
      name: b.name.trim(),
      code,
      location: b.location?.trim(),
      manager_name: b.manager_name?.trim(),
      notes: b.notes?.trim(),
    },
    today().slice(0, 7)
  );
  return c.json(await get('SELECT * FROM mine_sites WHERE id = ?', id), 201);
});

// ---- customers --------------------------------------------------------------
const leadFields = (b) => {
  const out = {};
  for (const k of ['source', 'segment', 'owner_id', 'ask', 'website', 'next_step', 'next_step_at']) if (k in b) out[k] = b[k] === '' ? null : b[k];
  return out;
};
export const customers = crudRouter({
  table: 'customers',
  listSql: `SELECT * FROM (${leads.LIST_SQL}) ORDER BY name COLLATE NOCASE`,
  listMap: (rows) => {
    const day = today();
    return rows.map((r) => leads.withScore(r, day));
  },
  writeRole: 'staff',
  deleteRole: 'manager',
  after: async (row, c) => leads.upsertLead(row.id, { ...((await get('SELECT * FROM lead_details WHERE customer_id = ?', row.id)) || {}), ...leadFields(await readBody(c)) }, c.get('user').id),
  parse(b) {
    if (!isStr(b.name)) throw badReq('Name is required');
    return {
      name: b.name.trim(),
      contact_name: b.contact_name?.trim(),
      email: b.email?.trim(),
      phone: b.phone?.trim(),
      address: billingAddress(b.address),
      country: b.country?.trim(),
      notes: b.notes?.trim(),
    };
  },
  async inUse(id) {
    const o = await count('SELECT COUNT(*) AS c FROM orders WHERE customer_id = ?', id);
    if (o) return `Cannot delete: customer has ${o} order(s)`;
    const i = await count('SELECT COUNT(*) AS c FROM invoices WHERE customer_id = ?', id);
    if (i) return `Cannot delete: customer has ${i} invoice(s)`;
    const s = await count('SELECT COUNT(*) AS c FROM shipments WHERE customer_id = ?', id);
    if (s) return `Cannot delete: customer has ${s} shipment(s)`;
    const sm = await count('SELECT COUNT(*) AS c FROM samples WHERE customer_id = ?', id);
    if (sm) return `Cannot delete: customer has ${sm} sample(s)`;
    return null;
  },
});

// Named contacts per account (used by the samples program). Open to staff —
// adding a contact is a sales step, like logging maintenance is an ops step.
customers.get('/:id/contacts', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM customers WHERE id = ?', id))) return c.json({ error: 'Customer not found' }, 404);
  return c.json(await all('SELECT * FROM contacts WHERE customer_id = ? ORDER BY name', id));
});

customers.post('/:id/contacts', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM customers WHERE id = ?', id))) return c.json({ error: 'Customer not found' }, 404);
  const b = await readBody(c);
  if (!isStr(b.name)) throw badReq('Contact name is required');
  const r = await run(
    'INSERT INTO contacts (customer_id, name, title, email, phone, notes) VALUES (?, ?, ?, ?, ?, ?)',
    id, b.name.trim(), N(b.title?.trim()), N(b.email?.trim()), N(b.phone?.trim()), N(b.notes?.trim())
  );
  return c.json(await get('SELECT * FROM contacts WHERE id = ?', Number(r.lastInsertRowid)), 201);
});

// ---- equipment (+ maintenance logs) -----------------------------------------
const EQUIPMENT_STATUSES = ['operational', 'maintenance', 'out_of_service'];
export const equipment = crudRouter({
  table: 'equipment',
  listSql: `SELECT e.*, s.name AS site_name,
              (SELECT COUNT(*) FROM maintenance_logs ml WHERE ml.equipment_id = e.id) AS maintenance_count,
              (SELECT IFNULL(SUM(cost), 0) FROM maintenance_logs ml WHERE ml.equipment_id = e.id) AS maintenance_cost
            FROM equipment e LEFT JOIN mine_sites s ON s.id = e.site_id ORDER BY e.name`,
  async parse(b) {
    if (!isStr(b.name)) throw badReq('Name is required');
    if (!isStr(b.type)) throw badReq('Type is required');
    if (!EQUIPMENT_STATUSES.includes(b.status)) throw badReq('Status must be operational, maintenance or out_of_service');
    if (b.site_id != null && b.site_id !== '' && !(await get('SELECT id FROM mine_sites WHERE id = ?', b.site_id))) {
      throw badReq('Unknown site');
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
  async inUse(id) {
    const s = await count('SELECT COUNT(*) AS c FROM shipments WHERE equipment_id = ?', id);
    if (s) return `Cannot delete: equipment is assigned to ${s} shipment(s)`;
    return null;
  },
});

equipment.get('/:id/maintenance', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM equipment WHERE id = ?', id))) return c.json({ error: 'Equipment not found' }, 404);
  return c.json(await all('SELECT * FROM maintenance_logs WHERE equipment_id = ? ORDER BY date DESC, id DESC', id));
});

equipment.post('/:id/maintenance', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM equipment WHERE id = ?', id))) return c.json({ error: 'Equipment not found' }, 404);
  const b = await readBody(c);
  if (!isDate(b.date)) throw badReq('Date is required (YYYY-MM-DD)');
  if (!isStr(b.description)) throw badReq('Description is required');
  if (b.cost != null && b.cost !== '' && !isNonNeg(b.cost)) throw badReq('Cost must be a number ≥ 0');
  const r = await run(
    'INSERT INTO maintenance_logs (equipment_id, date, description, cost, performed_by) VALUES (?, ?, ?, ?, ?)',
    id, b.date, b.description.trim(), isNum(b.cost) ? b.cost : 0, N(b.performed_by?.trim())
  );
  return c.json(await get('SELECT * FROM maintenance_logs WHERE id = ?', Number(r.lastInsertRowid)), 201);
});

equipment.delete('/:id/maintenance/:logId', requireRole('manager'), async (c) => {
  const logId = Number(c.req.param('logId'));
  const log = await get('SELECT * FROM maintenance_logs WHERE id = ? AND equipment_id = ?', logId, Number(c.req.param('id')));
  if (!log) return c.json({ error: 'Log not found' }, 404);
  await run('DELETE FROM maintenance_logs WHERE id = ?', logId);
  return c.json({ ok: true });
});
