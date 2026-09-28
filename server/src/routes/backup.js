const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { all, DATA_DIR } = require('../db');
const { requireRole } = require('../auth');
const { today } = require('../validate');
const svc = require('../services');
const backups = require('../backups');

const router = express.Router();

// What kind of backup this server gives: the database file itself. (The
// Worker's comes as JSON in parts; the Users page asks first.)
router.get('/info', requireRole('admin'), (req, res) => res.json({ kind: 'file' }));

// Streams a consistent snapshot of the database (safe while the app is live —
// VACUUM INTO produces a clean copy even in WAL mode). Admin only.
router.get('/', requireRole('admin'), (req, res) => {
  const stamp = today();
  const tmp = path.join(DATA_DIR, `backup-tmp-${process.pid}-${Date.now()}.db`);
  try {
    backups.snapshot(tmp);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  res.download(tmp, `aragocor-backup-${stamp}.db`, () => fs.rm(tmp, { force: true }, () => {}));
});

// The nightly copies (backups.js): the list, and each file.
router.get('/stored', requireRole('admin'), (req, res) => res.json({
  kind: 'file', keep: { days: backups.KEEP_DAYS, months: backups.KEEP_MONTHS }, backups: backups.listStored(),
}));
router.get('/stored/:day/:name', requireRole('admin'), (req, res) => {
  const file = backups.storedPath(req.params.day, req.params.name);
  if (!file) return res.status(404).json({ error: 'No such backup' });
  res.download(file, `aragocor-backup-${req.params.day}.db`);
});

// ---- QuickBooks export ------------------------------------------------------
// Mirrors worker/src/routes/backup.js: CSVs for the monthly handoff to
// QuickBooks. US-format dates, quoted/escaped fields, CRLF rows. Only
// approved expenses and non-void invoices are ledger events. Manager and up.
// A cell a spreadsheet would run as a formula (=, +, -, @, tab or CR first)
// gets a leading apostrophe, so text typed into a vendor or purpose field
// cannot execute when the export is opened in Excel. Plain numbers — the
// bank feed's negative amounts — pass unchanged.
const esc = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const mdy = (iso) => {
  const s = String(iso || '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : s;
};
const toCsv = (header, rows) =>
  [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';

function sendCsv(res, name, content) {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${name}"`);
  res.send(content);
}

function rangeFilter(req, column) {
  const { month, from, to } = req.query;
  if (/^\d{4}-\d{2}$/.test(String(month))) {
    return { where: `substr(${column}, 1, 7) = ?`, params: [month], stamp: month };
  }
  const clauses = [];
  const params = [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(from))) { clauses.push(`${column} >= ?`); params.push(from); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(to))) { clauses.push(`${column} <= ?`); params.push(to); }
  return { where: clauses.length ? clauses.join(' AND ') : '1=1', params, stamp: 'all' };
}

// Pulled samples are marketing spend: the material given away, in the
// product's unit, valued at the list-price snapshot taken at pull. They export
// as Marketing lines under one "Sample program" vendor — non-cash, so they
// appear here and never in the bank feed.
function sampleExpenseLines(range) {
  const rows = all(
    `SELECT s.sample_no, s.pulled_at, s.site_code, s.lot_no, s.quantity_lb, s.unit_value,
            c.name AS customer, m.name AS mineral, m.unit AS unit
     FROM samples s
     JOIN customers c ON c.id = s.customer_id
     JOIN minerals m ON m.id = s.mineral_id
     WHERE s.pulled_at IS NOT NULL AND ${range.where}
     ORDER BY s.pulled_at, s.id`,
    ...range.params
  );
  return rows.map((s) => ({
    date: s.pulled_at,
    ref: s.sample_no,
    csv: [
      mdy(s.pulled_at), s.sample_no, 'Sample program', 'Marketing',
      (svc.sampleDeduction({ unit: s.unit }, s.quantity_lb) * (s.unit_value || 0)).toFixed(2),
      `${s.quantity_lb} lb ${s.mineral} to ${s.customer} — sample material at pull-time list value`,
      s.site_code, s.lot_no,
    ],
  }));
}

router.get('/quickbooks/expenses.csv', requireRole('manager'), (req, res) => {
  const r = rangeFilter(req, 'date');
  const expenses = all(`SELECT * FROM expenses WHERE status = 'approved' AND ${r.where} ORDER BY date, id`, ...r.params)
    .map((e) => ({
      date: e.date,
      ref: e.expense_number,
      csv: [mdy(e.date), e.expense_number, e.vendor, e.category, e.amount.toFixed(2), e.purpose, e.site_code, e.receipt_ref],
    }));
  const samples = sampleExpenseLines(rangeFilter(req, 's.pulled_at'));
  const rows = [...expenses, ...samples].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.ref < b.ref ? -1 : 1
  );
  sendCsv(res, `aragocor-qb-expenses-${r.stamp}.csv`, toCsv(
    ['Date', 'RefNumber', 'Vendor', 'Category', 'Amount', 'Memo', 'Class', 'ReceiptRef'],
    rows.map((x) => x.csv)
  ));
});

router.get('/quickbooks/invoices.csv', requireRole('manager'), (req, res) => {
  const r = rangeFilter(req, 'i.issue_date');
  const rows = all(
    `SELECT i.invoice_number, i.issue_date, i.due_date, i.notes, c2.name AS customer,
            ii.description, ii.quantity, ii.unit_price, m.code AS item_code
     FROM invoices i
     JOIN customers c2 ON c2.id = i.customer_id
     JOIN invoice_items ii ON ii.invoice_id = i.id
     LEFT JOIN minerals m ON m.id = ii.mineral_id
     WHERE i.status != 'void' AND ${r.where}
     ORDER BY i.issue_date, i.id, ii.id`, ...r.params
  );
  sendCsv(res, `aragocor-qb-invoices-${r.stamp}.csv`, toCsv(
    ['InvoiceNo', 'Customer', 'InvoiceDate', 'DueDate', 'ItemName', 'ItemDescription', 'ItemQuantity', 'ItemRate', 'ItemAmount', 'Memo'],
    rows.map((x) => [x.invoice_number, x.customer, mdy(x.issue_date), mdy(x.due_date), x.item_code || 'Item',
      x.description, x.quantity, x.unit_price.toFixed(2), (x.quantity * x.unit_price).toFixed(2), x.notes])
  ));
});

router.get('/quickbooks/payments.csv', requireRole('manager'), (req, res) => {
  const r = rangeFilter(req, 'p.date');
  const rows = all(
    `SELECT p.date, p.amount, p.method, p.reference, i.invoice_number, c2.name AS customer
     FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN customers c2 ON c2.id = i.customer_id
     WHERE ${r.where} ORDER BY p.date, p.id`, ...r.params
  );
  sendCsv(res, `aragocor-qb-payments-${r.stamp}.csv`, toCsv(
    ['PaymentDate', 'Customer', 'InvoiceNo', 'Amount', 'Method', 'Reference'],
    rows.map((p) => [mdy(p.date), p.customer, p.invoice_number, p.amount.toFixed(2), p.method, p.reference])
  ));
});

router.get('/quickbooks/bank.csv', requireRole('manager'), (req, res) => {
  const re = rangeFilter(req, 'date');
  const exp = all(
    `SELECT date, expense_number, vendor, purpose, amount FROM expenses
     WHERE status = 'approved' AND ${re.where} ORDER BY date, id`, ...re.params
  );
  const rp = rangeFilter(req, 'p.date');
  const pay = all(
    `SELECT p.date, p.amount, i.invoice_number, c2.name AS customer
     FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN customers c2 ON c2.id = i.customer_id
     WHERE ${rp.where} ORDER BY p.date, p.id`, ...rp.params
  );
  const rows = [
    ...exp.map((e) => ({ date: e.date, desc: `${e.expense_number} · ${e.vendor} · ${e.purpose}`.slice(0, 200), amount: -e.amount })),
    ...pay.map((p) => ({ date: p.date, desc: `INV ${p.invoice_number} · ${p.customer} payment`, amount: p.amount })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  sendCsv(res, `aragocor-qb-bank-${re.stamp}.csv`, toCsv(
    ['Date', 'Description', 'Amount'],
    rows.map((x) => [mdy(x.date), x.desc, x.amount.toFixed(2)])
  ));
});

module.exports = router;
