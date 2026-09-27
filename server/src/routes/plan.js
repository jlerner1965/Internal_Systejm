const express = require('express');
const { get, all, run } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isNonNeg, isId, today } = require('../validate');
const svc = require('../services');
const { buildXlsx } = require('../xlsx');

const router = express.Router();

const isMonth = (v) => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);

// Sites that carry a plan (a site code) — the picker for every per-site view.
router.get('/sites', (req, res) => {
  res.json(all(`SELECT id, name, code, status, manager_name FROM mine_sites WHERE code IS NOT NULL ORDER BY name`));
});

router.get('/:site', (req, res) => {
  const siteCode = req.params.site;
  const site = svc.assertSite(siteCode);
  res.json({
    site,
    inputs: svc.siteInputs(siteCode),
    markets: all('SELECT * FROM site_markets WHERE site_code = ? ORDER BY pct_tons DESC, market', siteCode),
    equipment_schedule: all(
      `SELECT es.*, e.expense_number, e.status AS expense_status, e.amount AS expense_amount
       FROM equipment_schedule es LEFT JOIN expenses e ON e.id = es.expense_id
       WHERE es.site_code = ? ORDER BY es.planned_month IS NULL, es.planned_month, es.id`,
      siteCode
    ),
    obligation: svc.obligationState(siteCode),
  });
});

router.put('/:site/inputs', requireRole('manager'), (req, res) => {
  const inputs = req.body?.inputs;
  if (!Array.isArray(inputs) || !inputs.length) return bad(res, 'inputs must be a non-empty array');
  svc.saveSiteInputs(req.params.site, inputs);
  res.json({ inputs: svc.siteInputs(req.params.site) });
});

router.put('/:site/markets', requireRole('manager'), (req, res) => {
  const markets = req.body?.markets;
  if (!Array.isArray(markets)) return bad(res, 'markets must be an array');
  svc.saveMarkets(req.params.site, markets);
  res.json({ markets: all('SELECT * FROM site_markets WHERE site_code = ? ORDER BY pct_tons DESC, market', req.params.site) });
});

// ---- equipment schedule -----------------------------------------------------
function parseScheduleRow(b, res) {
  if (!isStr(b.item)) return bad(res, 'Item is required');
  if (b.planned_month != null && b.planned_month !== '' && !isMonth(b.planned_month)) return bad(res, 'Planned month must be YYYY-MM');
  const status = b.source_status || (b.cost == null || b.cost === '' ? 'needs_number' : 'estimate');
  if (!svc.SOURCE_STATUSES.includes(status)) return bad(res, 'Source status must be confirmed, estimate or needs_number');
  if (status !== 'needs_number' && !isNonNeg(b.cost)) {
    return bad(res, `${b.item}: a ${svc.SOURCE_LABELS[status]} line needs a cost — use "Needs a number" when there is none yet`);
  }
  if (b.expense_id != null && b.expense_id !== '' && (!isId(b.expense_id) || !get('SELECT id FROM expenses WHERE id = ?', b.expense_id))) {
    return bad(res, 'Linked expense not found');
  }
  return {
    item: b.item.trim(),
    planned_month: isMonth(b.planned_month) ? b.planned_month : null,
    cost: status === 'needs_number' ? null : b.cost,
    source_status: status,
    source_note: isStr(b.source_note) ? b.source_note.trim() : null,
    expense_id: isId(b.expense_id) ? b.expense_id : null,
  };
}

router.post('/:site/equipment', requireRole('manager'), (req, res) => {
  svc.assertSite(req.params.site);
  const row = parseScheduleRow(req.body || {}, res);
  if (!row) return;
  const r = run(
    `INSERT INTO equipment_schedule (site_code, item, planned_month, cost, source_status, source_note, expense_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    req.params.site, row.item, row.planned_month, row.cost, row.source_status, row.source_note, row.expense_id
  );
  res.status(201).json(get('SELECT * FROM equipment_schedule WHERE id = ?', Number(r.lastInsertRowid)));
});

router.put('/:site/equipment/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM equipment_schedule WHERE id = ? AND site_code = ?', id, req.params.site)) {
    return res.status(404).json({ error: 'Schedule line not found' });
  }
  const row = parseScheduleRow(req.body || {}, res);
  if (!row) return;
  run(
    `UPDATE equipment_schedule SET item = ?, planned_month = ?, cost = ?, source_status = ?, source_note = ?, expense_id = ? WHERE id = ?`,
    row.item, row.planned_month, row.cost, row.source_status, row.source_note, row.expense_id, id
  );
  res.json(get('SELECT * FROM equipment_schedule WHERE id = ?', id));
});

router.delete('/:site/equipment/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM equipment_schedule WHERE id = ? AND site_code = ?', id, req.params.site)) {
    return res.status(404).json({ error: 'Schedule line not found' });
  }
  run('DELETE FROM equipment_schedule WHERE id = ?', id);
  res.json({ ok: true });
});

router.put('/:site/obligation', requireRole('manager'), (req, res) => {
  const b = req.body || {};
  if (!isNonNeg(b.fob_cargo_total)) return bad(res, 'FOB cargo total must be a number ≥ 0');
  if (!isNonNeg(b.ocean_freight_total)) return bad(res, 'Ocean freight total must be a number ≥ 0');
  svc.saveObligation(req.params.site, {
    fob_cargo_total: b.fob_cargo_total,
    ocean_freight_total: b.ocean_freight_total,
    source_status: b.source_status || 'estimate',
    source_note: isStr(b.source_note) ? b.source_note.trim() : null,
  });
  res.json(svc.obligationState(req.params.site));
});

// ---- plan vs actual (the weekly budget dashboard) ---------------------------
router.get('/:site/actual', (req, res) => {
  svc.assertSite(req.params.site);
  const count = Math.min(Math.max(Number(req.query.months) || 6, 1), 24);
  const end = isMonth(String(req.query.to)) ? String(req.query.to) : today().slice(0, 7);
  const [endY, endM] = end.split('-').map(Number);
  const months = [];
  for (let i = count - 1; i >= 0; i--) {
    const m = new Date(Date.UTC(endY, endM - 1 - i, 1));
    months.push(`${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  res.json({ site: req.params.site, months: svc.planVsActual(req.params.site, months) });
});

// ---- monthly payment schedule export ----------------------------------------
// Reproduces the "<Site> California Payment Schedule" sheet the team
// exchanges monthly: approved expenses grouped by vendor with a running
// committed total, customer receipts as negative lines, and the month's
// shortfall/surplus. Pending items dated in the month are listed separately
// (held lines — e.g. awaiting a revised vendor invoice).
const money = (v) => ({ v, style: 'money' });
const moneyBold = (v) => ({ v, style: 'moneyBold' });
const bold = (v) => ({ v, style: 'bold' });

function scheduleRows(data) {
  const rows = [];
  rows.push([bold(`${data.site.name} — Payment Schedule`)]);
  rows.push([`Site ${data.site.code} · month ${data.month} · generated from approved expenses in the internal system`]);
  rows.push([]);
  rows.push(['Vendor', 'Description', 'Category', 'Amount this period', 'Running / committed total', 'Site', 'Approval reference', 'Paid'].map(bold));

  let running = 0;
  let vendor = null;
  let vendorSubtotal = 0;
  const closeVendor = () => {
    if (vendor === null) return;
    rows.push([null, bold(`${vendor} subtotal`), null, moneyBold(vendorSubtotal)]);
    vendorSubtotal = 0;
  };
  for (const e of data.expenses) {
    if (e.vendor !== vendor) {
      closeVendor();
      vendor = e.vendor;
    }
    running += e.amount;
    vendorSubtotal += e.amount;
    rows.push([
      e.vendor,
      e.purpose,
      e.category,
      money(e.amount),
      money(running),
      e.site_code,
      `${e.expense_number} · ${e.approval_count > 0 ? `${e.approval_count} approval${e.approval_count > 1 ? 's' : ''}` : e.purpose.includes('Historical actual') ? 'historical actual (pre-system)' : 'auto-approved'}`,
      e.paid_date ? `paid ${e.paid_date}` : 'unpaid',
    ]);
  }
  closeVendor();
  rows.push([null, bold('Total payments'), null, moneyBold(data.totalExpenses)]);
  rows.push([]);
  for (const p of data.receipts) {
    rows.push([
      p.customer,
      `Receipt — INV ${p.invoice_number}${p.reference ? ` (${p.reference})` : ''}`,
      'Revenue',
      money(-p.amount),
      null,
      data.site.code,
      `paid ${p.date}`,
    ]);
  }
  rows.push([null, bold('Total receipts'), null, moneyBold(-data.totalReceipts)]);
  rows.push([
    null,
    bold(data.net >= 0 ? 'Surplus for the month' : 'Shortfall for the month'),
    null,
    moneyBold(data.net),
  ]);
  if (data.held.length) {
    rows.push([]);
    rows.push([bold('Held — pending approval or a revised invoice (not in the totals above)')]);
    for (const h of data.held) {
      rows.push([h.vendor, h.purpose, h.category, money(h.amount), null, h.site_code, h.expense_number, 'held']);
    }
  }
  return rows;
}

// A cell a spreadsheet would run as a formula (=, +, -, @, tab or CR first)
// gets a leading apostrophe, so text typed into a vendor or purpose field
// cannot execute when the export is opened in Excel. Plain numbers — the
// bank feed's negative amounts — pass unchanged.
const csvEsc = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function scheduleCsv(data) {
  const plain = scheduleRows(data).map((row) =>
    row.map((cell) => {
      if (cell === null || cell === undefined) return '';
      const value = typeof cell === 'object' ? cell.v : cell;
      return typeof value === 'number' ? value.toFixed(2) : value;
    })
  );
  return plain.map((r) => r.map(csvEsc).join(',')).join('\r\n') + '\r\n';
}

router.get('/:site/payment-schedule.csv', requireRole('manager'), (req, res) => {
  const month = isMonth(String(req.query.month)) ? String(req.query.month) : today().slice(0, 7);
  const data = svc.paymentScheduleData(req.params.site, month);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${req.params.site}-payment-schedule-${month}.csv"`);
  res.send(scheduleCsv(data));
});

router.get('/:site/payment-schedule.xlsx', requireRole('manager'), (req, res) => {
  const month = isMonth(String(req.query.month)) ? String(req.query.month) : today().slice(0, 7);
  const data = svc.paymentScheduleData(req.params.site, month);
  const bytes = buildXlsx({
    sheetName: `${month} schedule`,
    columns: [{ width: 24 }, { width: 58 }, { width: 20 }, { width: 18 }, { width: 22 }, { width: 12 }, { width: 26 }, { width: 14 }],
    rows: scheduleRows(data),
  });
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="${req.params.site}-payment-schedule-${month}.xlsx"`);
  res.send(Buffer.from(bytes));
});

module.exports = router;
