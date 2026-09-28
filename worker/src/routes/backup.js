import { Hono } from 'hono';
import { all } from '../db.js';
import { requireRole } from '../auth.js';
import { today } from '../validate.js';
import * as svc from '../services.js';

// On D1 there is no database file to download, so the backup is a JSON export
// of every table, listed so that each comes after the tables it references: a
// restore can replay it row for row with foreign keys on. Cloudflare's own D1
// Time Travel additionally keeps 30 days of point-in-time restore server-side.
export const BACKUP_TABLES = [
  'users', 'minerals', 'warehouses', 'mine_sites', 'customers', 'equipment',
  'maintenance_logs', 'stock_movements', 'production_records', 'orders',
  'order_items', 'invoices', 'invoice_items', 'payments', 'shipments',
  'expenses', 'expense_approvals', 'budgets',
  'site_inputs', 'site_markets', 'equipment_schedule', 'site_obligations',
  'contacts', 'samples', 'sample_followups',
  // The documents module. Its files are not in the database at all — they live
  // in R2 — so what a restore needs from here is document_files, the index of
  // where every version of every file is kept.
  'brand_config', 'doc_sequences', 'documents', 'document_revisions',
  'document_approvals', 'document_files', 'document_emails',
  'domains', 'asset_links', 'asset_files',
  'web_reports', 'ad_campaigns', 'ad_results',
  'notify_recipients', 'settings',
  'lead_details', 'customer_activities', 'quote_outcomes', 'lead_attribution',
  'user_profiles', 'comments', 'tasks',
  // Google Ads: what was reported back, which campaign each lead's click came
  // from, and the days behind the Ads page. Google keeps clicks for 90 days
  // and the script sends the last 30, so these cannot be fetched again.
  'ads_conversions', 'ads_clicks', 'ads_daily',
];

// Left out on purpose. These hold file bytes inside the row (receipt photos,
// sample COAs), and D1 hands a BLOB back as an array of numbers, which would
// turn every stored scan into megabytes of JSON; Time Travel covers them.
// worker/test/smoke.mjs fails on any table in neither list, so a new table
// cannot go missing from the export the way the documents module did.
// login_attempts is a 15-minute sign-in back-off, nothing worth restoring;
// notifications is the log of mails already sent; web_daily, web_pages and
// sync_runs are what the Google Analytics pull fills in again every morning;
// ads_search_terms is replaced by every Google Ads sync; lead_nudges only
// spaces out the going-cold reminders; connection_keys
// holds the keys for outside services, which never leave in a download
// (keys.js).
export const NOT_IN_BACKUP = ['attachments', 'sample_documents', 'login_attempts', 'notifications', 'web_daily', 'web_pages', 'sync_runs', 'connection_keys', 'inbox_items', 'ads_search_terms', 'lead_nudges'];

const router = new Hono();

// The export comes in parts of at most PART_SIZE tables — one query per
// table, and D1 allows 50 per request on the Free plan. The Users page fetches
// every part and saves them as one file, in the same format as before.
export const PART_SIZE = 30;
export const PARTS = Math.ceil(BACKUP_TABLES.length / PART_SIZE);

router.get('/info', requireRole('admin'), (c) => c.json({ kind: 'json-parts', parts: PARTS, tables: BACKUP_TABLES.length }));

router.get('/', requireRole('admin'), async (c) => {
  const q = c.req.query('part');
  if (q === undefined && PARTS > 1) {
    return c.json({ error: `The backup comes in ${PARTS} parts — download it from Users & Access, which puts them together` }, 409);
  }
  const part = Number(q ?? 0);
  if (!Number.isInteger(part) || part < 0 || part >= PARTS) return c.json({ error: `Part must be 0 to ${PARTS - 1}` }, 400);
  const dump = { format: 'aragocor-backup', version: 1, exported_at: new Date().toISOString(), part, parts: PARTS, tables: {} };
  for (const table of BACKUP_TABLES.slice(part * PART_SIZE, (part + 1) * PART_SIZE)) {
    dump.tables[table] = await all(`SELECT * FROM ${table}`);
  }
  const stamp = today();
  return new Response(JSON.stringify(dump, null, 1), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="aragocor-backup-${stamp}${PARTS > 1 ? `-part${part + 1}` : ''}.json"`,
    },
  });
});

// ---- QuickBooks export ------------------------------------------------------
// CSVs for the monthly handoff to QuickBooks (the ledger of record).
// US-format dates, quoted/escaped fields, CRLF rows. Only approved expenses
// and non-void invoices are ledger events. Manager and up (finance).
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

function csvResponse(name, content) {
  return new Response(content, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
    },
  });
}

// month=YYYY-MM (preferred), or from/to (YYYY-MM-DD), else everything.
function rangeFilter(c, column) {
  const month = c.req.query('month');
  if (/^\d{4}-\d{2}$/.test(String(month))) {
    return { where: `substr(${column}, 1, 7) = ?`, params: [month], stamp: month };
  }
  const from = c.req.query('from');
  const to = c.req.query('to');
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
async function sampleExpenseLines(range) {
  const rows = await all(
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

router.get('/quickbooks/expenses.csv', requireRole('manager'), async (c) => {
  const r = rangeFilter(c, 'date');
  const expenses = (
    await all(`SELECT * FROM expenses WHERE status = 'approved' AND ${r.where} ORDER BY date, id`, ...r.params)
  ).map((e) => ({
    date: e.date,
    ref: e.expense_number,
    csv: [mdy(e.date), e.expense_number, e.vendor, e.category, e.amount.toFixed(2), e.purpose, e.site_code, e.receipt_ref],
  }));
  const samples = await sampleExpenseLines(rangeFilter(c, 's.pulled_at'));
  const rows = [...expenses, ...samples].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.ref < b.ref ? -1 : 1
  );
  const csv = toCsv(
    ['Date', 'RefNumber', 'Vendor', 'Category', 'Amount', 'Memo', 'Class', 'ReceiptRef'],
    rows.map((x) => x.csv)
  );
  return csvResponse(`aragocor-qb-expenses-${r.stamp}.csv`, csv);
});

router.get('/quickbooks/invoices.csv', requireRole('manager'), async (c) => {
  const r = rangeFilter(c, 'i.issue_date');
  const rows = await all(
    `SELECT i.invoice_number, i.issue_date, i.due_date, i.notes, c2.name AS customer,
            ii.description, ii.quantity, ii.unit_price, m.code AS item_code
     FROM invoices i
     JOIN customers c2 ON c2.id = i.customer_id
     JOIN invoice_items ii ON ii.invoice_id = i.id
     LEFT JOIN minerals m ON m.id = ii.mineral_id
     WHERE i.status != 'void' AND ${r.where}
     ORDER BY i.issue_date, i.id, ii.id`, ...r.params
  );
  const csv = toCsv(
    ['InvoiceNo', 'Customer', 'InvoiceDate', 'DueDate', 'ItemName', 'ItemDescription', 'ItemQuantity', 'ItemRate', 'ItemAmount', 'Memo'],
    rows.map((x) => [x.invoice_number, x.customer, mdy(x.issue_date), mdy(x.due_date), x.item_code || 'Item',
      x.description, x.quantity, x.unit_price.toFixed(2), (x.quantity * x.unit_price).toFixed(2), x.notes])
  );
  return csvResponse(`aragocor-qb-invoices-${r.stamp}.csv`, csv);
});

router.get('/quickbooks/payments.csv', requireRole('manager'), async (c) => {
  const r = rangeFilter(c, 'p.date');
  const rows = await all(
    `SELECT p.date, p.amount, p.method, p.reference, i.invoice_number, c2.name AS customer
     FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN customers c2 ON c2.id = i.customer_id
     WHERE ${r.where} ORDER BY p.date, p.id`, ...r.params
  );
  const csv = toCsv(
    ['PaymentDate', 'Customer', 'InvoiceNo', 'Amount', 'Method', 'Reference'],
    rows.map((p) => [mdy(p.date), p.customer, p.invoice_number, p.amount.toFixed(2), p.method, p.reference])
  );
  return csvResponse(`aragocor-qb-payments-${r.stamp}.csv`, csv);
});

// Bank-style 3-column feed (Date, Description, Amount) — QuickBooks Online
// imports this natively under Transactions → Banking. Approved expenses are
// negative, customer payments positive.
router.get('/quickbooks/bank.csv', requireRole('manager'), async (c) => {
  const re = rangeFilter(c, 'date');
  const exp = await all(
    `SELECT date, expense_number, vendor, purpose, amount FROM expenses
     WHERE status = 'approved' AND ${re.where} ORDER BY date, id`, ...re.params
  );
  const rp = rangeFilter(c, 'p.date');
  const pay = await all(
    `SELECT p.date, p.amount, i.invoice_number, c2.name AS customer
     FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN customers c2 ON c2.id = i.customer_id
     WHERE ${rp.where} ORDER BY p.date, p.id`, ...rp.params
  );
  const rows = [
    ...exp.map((e) => ({ date: e.date, desc: `${e.expense_number} · ${e.vendor} · ${e.purpose}`.slice(0, 200), amount: -e.amount })),
    ...pay.map((p) => ({ date: p.date, desc: `INV ${p.invoice_number} · ${p.customer} payment`, amount: p.amount })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const csv = toCsv(['Date', 'Description', 'Amount'], rows.map((x) => [mdy(x.date), x.desc, x.amount.toFixed(2)]));
  return csvResponse(`aragocor-qb-bank-${re.stamp}.csv`, csv);
});

export default router;
