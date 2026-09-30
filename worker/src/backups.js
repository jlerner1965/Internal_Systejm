// Backups — what goes in one, and the copy made every night by itself.
import { all, currentEnv } from './db.js';
import { today, addDays } from './validate.js';

// On D1 there is no database file to download, so the backup is a JSON export
// of every table, listed so that each comes after the tables it references: a
// restore can replay it row for row with foreign keys on (scripts/
// backup-to-sql.js). Cloudflare's own D1 Time Travel additionally keeps a
// point-in-time restore server-side (7 days on the Free plan, 30 on Paid),
// and every night a copy lands in the R2 bucket (below).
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
// (keys.js); error_log and job_runs are the system's own recent history of
// errors and scheduled runs (problems.js), which a restored system starts
// afresh.
export const NOT_IN_BACKUP = ['attachments', 'sample_documents', 'login_attempts', 'notifications', 'web_daily', 'web_pages', 'sync_runs', 'connection_keys', 'inbox_items', 'ads_search_terms', 'lead_nudges', 'error_log', 'job_runs'];

// The export comes in parts of at most PART_SIZE tables — one query per
// table, and D1 allows 50 per request on the Free plan. The Users page fetches
// every part and saves them as one file, in the same format as before.
export const PART_SIZE = 30;
export const PARTS = Math.ceil(BACKUP_TABLES.length / PART_SIZE);

/** One part of the export: up to PART_SIZE tables, whole. */
export async function dumpPart(part) {
  const dump = { format: 'aragocor-backup', version: 1, exported_at: new Date().toISOString(), part, parts: PARTS, tables: {} };
  for (const table of BACKUP_TABLES.slice(part * PART_SIZE, (part + 1) * PART_SIZE)) {
    dump.tables[table] = await all(`SELECT * FROM ${table}`);
  }
  return dump;
}

/* ------------------------------------------------------------ every night */

// The same export, made every night into the R2 bucket under backups/DAY/,
// one part per cron hour from 10:00 UTC (3am in California) — morning.js.
// Kept for KEEP_DAYS, and the first of each month for KEEP_MONTHS. Users &
// Access lists them and puts a day's parts together into one file.
export const PREFIX = 'backups/';
export const FIRST_HOUR = 10;
export const KEEP_DAYS = 30;
export const KEEP_MONTHS = 12;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const partName = (part) => `part-${part + 1}-of-${PARTS}.json`;

const bucket = () => currentEnv().VAULT;

export async function nightlyPart(part, day = today()) {
  const store = bucket();
  if (!store || part < 0 || part >= PARTS) return null;
  const dump = await dumpPart(part);
  const rows = Object.values(dump.tables).reduce((n, t) => n + t.length, 0);
  const key = `${PREFIX}${day}/${partName(part)}`;
  await store.put(key, JSON.stringify(dump), {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { tables: String(Object.keys(dump.tables).length), rows: String(rows) },
  });
  if (part === PARTS - 1) await prune(day);
  return { key, rows };
}

async function listAll(store) {
  const objects = [];
  let cursor;
  do {
    const page = await store.list({ prefix: PREFIX, cursor, limit: 1000 });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

/** Which days to keep: the last KEEP_DAYS, and each month's first for KEEP_MONTHS. */
export function keepDays(days, day) {
  const recent = new Set(days.filter((d) => d > addDays(day, -KEEP_DAYS)));
  const firstOfMonth = new Map();
  for (const d of [...days].sort()) if (!firstOfMonth.has(d.slice(0, 7))) firstOfMonth.set(d.slice(0, 7), d);
  const yearAgo = addDays(day, -365 * KEEP_MONTHS / 12);
  for (const d of firstOfMonth.values()) if (d > yearAgo) recent.add(d);
  return recent;
}

export async function prune(day = today()) {
  const store = bucket();
  if (!store) return [];
  const objects = await listAll(store);
  const days = [...new Set(objects.map((o) => o.key.slice(PREFIX.length, PREFIX.length + 10)).filter((d) => DAY_RE.test(d)))];
  const keep = keepDays(days, day);
  const doomed = objects.filter((o) => !keep.has(o.key.slice(PREFIX.length, PREFIX.length + 10))).map((o) => o.key);
  for (let i = 0; i < doomed.length; i += 1000) await store.delete(doomed.slice(i, i + 1000));
  return doomed;
}

/** The nightly backups held, newest first, each with its parts. */
export async function listStored() {
  const store = bucket();
  if (!store) return [];
  const byDay = new Map();
  for (const o of await listAll(store)) {
    const [day, file] = o.key.slice(PREFIX.length).split('/');
    if (!DAY_RE.test(day) || !file) continue;
    const entry = byDay.get(day) || { day, files: [], size: 0 };
    entry.files.push({ name: file, size: o.size });
    entry.size += o.size;
    byDay.set(day, entry);
  }
  return [...byDay.values()]
    .map((d) => ({ ...d, files: d.files.sort((a, b) => a.name.localeCompare(b.name)), complete: d.files.length >= PARTS }))
    .sort((a, b) => b.day.localeCompare(a.day));
}

/** One stored part, for download — or null. */
export async function readStored(day, name) {
  const store = bucket();
  if (!store || !DAY_RE.test(day) || !/^part-\d+-of-\d+\.json$/.test(name)) return null;
  return store.get(`${PREFIX}${day}/${name}`);
}
