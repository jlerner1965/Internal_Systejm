const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { db, all, DATA_DIR } = require('../db');
const { requireRole } = require('../auth');

const router = express.Router();

// Streams a consistent snapshot of the database (safe while the app is live —
// VACUUM INTO produces a clean copy even in WAL mode). Admin only.
router.get('/', requireRole('admin'), (req, res) => {
  const stamp = new Date().toISOString().slice(0, 10);
  const tmp = path.join(DATA_DIR, `backup-tmp-${process.pid}-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  res.download(tmp, `aragocor-backup-${stamp}.db`, () => fs.rm(tmp, { force: true }, () => {}));
});

// ---- QuickBooks export ------------------------------------------------------
// Mirrors worker/src/routes/backup.js: CSVs for the monthly handoff to
// QuickBooks. US-format dates, quoted/escaped fields, CRLF rows. Only
// approved expenses and non-void invoices are ledger events. Manager and up.
const esc = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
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

router.get('/quickbooks/expenses.csv', requireRole('manager'), (req, res) => {
  const r = rangeFilter(req, 'date');
  const rows = all(`SELECT * FROM expenses WHERE status = 'approved' AND ${r.where} ORDER BY date, id`, ...r.params);
  sendCsv(res, `aragocor-qb-expenses-${r.stamp}.csv`, toCsv(
    ['Date', 'RefNumber', 'Vendor', 'Category', 'Amount', 'Memo', 'Class', 'ReceiptRef'],
    rows.map((e) => [mdy(e.date), e.expense_number, e.vendor, e.category, e.amount.toFixed(2), e.purpose, e.site_code, e.receipt_ref])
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
