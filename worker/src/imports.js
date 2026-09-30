// Importing from a spreadsheet (James, 30 Sep 2026: "a way to input Excel or
// CSV and the system correctly puts the information in the right spot"):
// budgets, spend, and leads & customers. The browser reads the file, matches
// its columns to the fields and turns each cell into the value a form would
// send (client/src/components/importKinds.js); the rows come here a batch at a
// time and each is checked by the same rules as the one-at-a-time forms
// before anything is saved. Each row answers for itself (added, already here
// and left alone, or the reason it was not taken), so nothing is
// half-imported without anyone knowing.
//
// An import never changes what is already here: a company already on the
// list keeps what it has, spend already logged (same date, vendor, category,
// amount and site) is not logged twice, and a budget already at that amount
// writes nothing. A batch lands whole or not at all, and costs a handful of
// queries however many rows it has (one statement writes them all).
import { get, all, run, batch } from './db.js';
import { ApiError, EXPENSE_CATEGORIES, isLateSubmission, withDocNumberRetry } from './services.js';
import { SOURCE_KEYS } from './leads.js';
import { today } from './validate.js';
import * as notify from './notify.js';

/** Rows a request may carry, by kind. */
export const LIMITS = { budgets: 50, expenses: 50, customers: 50 };
const STAGES = ['prospect', 'sampling', 'spec_approved', 'customer'];

const text = (v, max = 500) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const longText = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const money = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
// A real date, between 1990 and 2100 (a time with no date reads as 1899).
const realDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v < '1990-01-01' || v > '2100-12-31') return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const dollars = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// A company's name, as it is compared: case, and runs of spaces, do not count.
const nameKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

function rowsOf(body, kind) {
  const rows = Array.isArray(body?.rows) ? body.rows : null;
  if (!rows || !rows.length) throw new ApiError(400, 'No rows to import');
  if (rows.length > LIMITS[kind]) throw new ApiError(400, `At most ${LIMITS[kind]} rows at a time`);
  if (rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw new ApiError(400, 'Each row is a set of fields');
  return rows;
}

async function siteCodes() {
  return new Set((await all('SELECT code FROM mine_sites')).map((r) => r.code));
}
const siteOf = (r) => text(r.site_code, 40) || 'CA-STK-01';

// ---- budgets ------------------------------------------------------------------
const BUDGETS_SQL = `
  INSERT INTO fixed_budgets (site_code, category, amount, updated_by, updated_at)
  SELECT json_extract(value, '$.site'), json_extract(value, '$.category'), json_extract(value, '$.amount'), ?2, datetime('now')
    FROM json_each(?1) WHERE true
  ON CONFLICT (site_code, category) DO UPDATE SET amount = excluded.amount, updated_by = excluded.updated_by, updated_at = excluded.updated_at`;
const BUDGET_CHANGES_SQL = `
  INSERT INTO budget_changes (site_code, category, amount, source, changed_by)
  SELECT json_extract(value, '$.site'), json_extract(value, '$.category'), json_extract(value, '$.amount'), 'import', ?2
    FROM json_each(?1)`;

/**
 * Budgets: one amount per site and category, as Set budgets does: a new one
 * is added, a different amount is changed (the old one stays in the history),
 * the same amount writes nothing. A blank amount is not "take it off".
 */
export async function importBudgets(body, userId) {
  const rows = rowsOf(body, 'budgets');
  const sites = await siteCodes();
  const now = new Map((await all('SELECT site_code, category, amount FROM fixed_budgets')).map((b) => [`${b.site_code}|${b.category}`, b.amount]));
  const results = [];
  const writes = [];
  const seen = new Map();
  rows.forEach((r, i) => {
    const site = siteOf(r);
    const amount = money(r.amount);
    const key = `${site}|${r.category}`;
    if (!sites.has(site)) return results.push({ status: 'error', message: `No site with the code ${site}` });
    if (!EXPENSE_CATEGORIES.includes(r.category)) return results.push({ status: 'error', message: 'Not one of the budget categories' });
    if (amount == null || amount < 0) return results.push({ status: 'error', message: 'The amount must be a number, 0 or more' });
    if (seen.has(key)) return results.push({ status: 'error', message: `${r.category} is in this file twice; the first one (row ${seen.get(key) + 1} of this batch) was used` });
    seen.set(key, i);
    const had = now.get(key);
    if (had != null && Math.abs(had - amount) < 0.005) return results.push({ status: 'same', message: 'Already that amount' });
    writes.push({ site, category: r.category, amount });
    results.push(had == null ? { status: 'added', message: 'New budget' } : { status: 'changed', message: `Was ${dollars(had)} a month` });
  });
  if (writes.length) {
    const json = JSON.stringify(writes);
    await batch([{ sql: BUDGETS_SQL, params: [json, userId ?? null] }, { sql: BUDGET_CHANGES_SQL, params: [json, userId ?? null] }]);
  }
  return results;
}

// ---- spend --------------------------------------------------------------------
/**
 * A block of numbers from the counter, for spend logged together: the same
 * rules as one at a time (services.js allocateNumber), claimed in one
 * compare-and-swap, so no number is ever handed out twice.
 */
export async function allocateNumberBlock({ key, year, table, column, prefix }, count) {
  const format = (seq) => `${prefix}${String(seq).padStart(4, '0')}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const used = await get(`SELECT MAX(CAST(substr(${column}, -4) AS INTEGER)) AS maxSeq FROM ${table} WHERE ${column} LIKE ?`, `${prefix}%`);
    const floor = (used?.maxSeq || 0) + 1;
    let row = await get('SELECT next_seq FROM doc_sequences WHERE doc_type = ? AND year = ?', key, year);
    if (!row) {
      await run('INSERT OR IGNORE INTO doc_sequences (doc_type, year, next_seq) VALUES (?, ?, ?)', key, year, floor);
      row = await get('SELECT next_seq FROM doc_sequences WHERE doc_type = ? AND year = ?', key, year);
      if (!row) continue;
    }
    const read = row.next_seq;
    let start = Math.max(read, floor);
    // A number past 9999 reads short above; skip past any in the block.
    for (let check = 0; check < 5; check++) {
      const block = Array.from({ length: count }, (_, n) => format(start + n));
      const taken = await get(`SELECT MAX(CAST(substr(${column}, ?) AS INTEGER)) AS top FROM ${table} WHERE ${column} IN (SELECT value FROM json_each(?))`, prefix.length + 1, JSON.stringify(block));
      if (!taken?.top) break;
      start = taken.top + 1;
    }
    const claimed = await run(
      'UPDATE doc_sequences SET next_seq = ? WHERE doc_type = ? AND year = ? AND next_seq = ?',
      start + count, key, year, read
    );
    if (claimed.changes === 1) return Array.from({ length: count }, (_, n) => format(start + n));
  }
  throw new Error(`Could not allocate ${count} ${prefix} numbers after 5 attempts`);
}

const EXPENSES_SQL = `
  INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, status, submitted_by, submitted_at, late_submission)
  SELECT json_extract(value, '$.number'), json_extract(value, '$.date'), json_extract(value, '$.vendor'), json_extract(value, '$.category'),
         json_extract(value, '$.amount'), json_extract(value, '$.is_capital'), json_extract(value, '$.purpose'), json_extract(value, '$.site_code'),
         json_extract(value, '$.receipt_ref'), 'approved', ?2, ?3, json_extract(value, '$.late')
    FROM json_each(?1)`;

/**
 * Spend: logged as Log spend does (on the books at once), numbered from the
 * same counter, and "logged late" by the same rule. Spend already logged (the
 * same date, vendor, category, amount, site and what it was for) is not
 * logged twice. The spend-to-review email goes once for the whole import
 * (importedSpendDone), not for each line.
 */
export async function importExpenses(body, userId) {
  const rows = rowsOf(body, 'expenses');
  const years = new Set(rows.map((r) => String(r.date ?? '').slice(0, 4)));
  if (years.size > 3) throw new ApiError(400, 'Send spend from at most three years at a time');
  const sites = await siteCodes();
  const results = rows.map(() => null);
  let good = [];
  rows.forEach((r, i) => {
    const e = {
      date: text(r.date, 10), vendor: text(r.vendor, 200), category: r.category, amount: money(r.amount),
      is_capital: r.category === 'Equipment' && r.is_capital === true ? 1 : 0,
      purpose: longText(r.purpose, 1000), site_code: siteOf(r), receipt_ref: text(r.receipt_ref, 200) || null,
    };
    const problem = !realDate(e.date) ? 'The date is not a date'
      : !e.vendor ? 'No vendor'
        : !EXPENSE_CATEGORIES.includes(e.category) ? 'Not one of the spend categories'
          : !(e.amount > 0) ? 'The amount must be more than 0'
            : !e.purpose ? 'Nothing under “what it was for”'
              : !sites.has(e.site_code) ? `No site with the code ${e.site_code}` : null;
    if (problem) results[i] = { status: 'error', message: problem };
    else good.push({ i, e });
  });
  // Already logged: the same date, vendor, category, amount, site and purpose
  // (a draft still waiting for its figures does not count). Its number says which.
  const key = (x) => `${x.date}|${nameKey(x.vendor)}|${x.category}|${Math.round(x.amount * 100)}|${x.site_code}|${nameKey(x.purpose)}`;
  if (good.length) {
    const logged = new Map((await all(
      `SELECT expense_number, date, vendor, category, amount, site_code, purpose FROM expenses
        WHERE status != 'draft' AND amount IS NOT NULL AND date IN (SELECT value FROM json_each(?))`,
      JSON.stringify([...new Set(good.map((g) => g.e.date))])
    )).map((x) => [key(x), x.expense_number]));
    const fresh = [];
    for (const g of good) {
      const k = key(g.e);
      if (logged.has(k)) results[g.i] = { status: 'same', message: logged.get(k) ? `Logged as ${logged.get(k)}` : 'Already logged in this file' };
      else { logged.set(k, null); fresh.push(g); }
    }
    good = fresh;
  }
  if (good.length) {
    await withDocNumberRetry(async () => {
      const submittedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
      for (const year of [...new Set(good.map((g) => g.e.date.slice(0, 4)))]) {
        const list = good.filter((g) => g.e.date.startsWith(year));
        const numbers = await allocateNumberBlock({ key: 'expense', year: Number(year), table: 'expenses', column: 'expense_number', prefix: `EXP-${year}-` }, list.length);
        list.forEach((g, n) => { g.e.number = numbers[n]; g.e.late = isLateSubmission(g.e.date, submittedAt); });
      }
      await run(EXPENSES_SQL, JSON.stringify(good.map((g) => g.e)), userId ?? null, submittedAt);
    });
    for (const g of good) results[g.i] = { status: 'added', message: g.e.number };
  }
  return results;
}

/**
 * After an import of spend: one "spend to review" email for the lines at or
 * over the review figure (Settings → Notifications), where Log spend sends
 * one a line. Only the importer's own lines, logged in the last day.
 */
export async function importedSpendDone(body, user) {
  const numbers = Array.isArray(body?.numbers) ? body.numbers.filter((n) => typeof n === 'string').slice(0, 5000) : [];
  const figure = await notify.spendReviewAmount();
  if (!numbers.length || !(figure > 0)) return { raised: 0 };
  const over = await all(
    `SELECT id, expense_number, date, vendor, category, amount FROM expenses
      WHERE expense_number IN (SELECT value FROM json_each(?)) AND submitted_by = ? AND amount >= ?
        AND submitted_at >= datetime('now', '-1 day') ORDER BY amount DESC`,
    JSON.stringify(numbers), user.id, figure
  );
  if (!over.length) return { raised: 0 };
  const total = over.reduce((sum, e) => sum + e.amount, 0);
  const lines = over.slice(0, 25).map((e) => `  • ${e.expense_number} · ${e.date} · ${e.vendor} · ${e.category} · ${dollars(e.amount)}`);
  if (over.length > 25) lines.push(`  …and ${over.length - 25} more`);
  const file = text(body?.file, 120);
  // Once: asked again for the same lines, it sends nothing.
  const sent = await notify.raise('spend.over', {
    once: true,
    ref: { type: 'expense_import', id: over[0].id },
    subject: `Spend to review: ${over.length} imported line${over.length === 1 ? '' : 's'} at or over ${dollars(figure)}`,
    body: `${user.full_name} imported spend${file ? ` from ${file}` : ''}; ${over.length} line${over.length === 1 ? ' is' : 's are'} at or over the ${dollars(figure)} review figure, ${dollars(total)} in all:\n${lines.join('\n')}\n\nOpen them: ${notify.link('/expenses')}`,
  });
  return { raised: sent ? over.length : 0 };
}

// ---- leads & customers --------------------------------------------------------
const CUSTOMERS_SQL = `
  INSERT INTO customers (name, contact_name, email, phone, address, country, notes, pipeline_stage)
  SELECT json_extract(value, '$.name'), json_extract(value, '$.contact_name'), json_extract(value, '$.email'), json_extract(value, '$.phone'),
         json_extract(value, '$.address'), json_extract(value, '$.country'), json_extract(value, '$.notes'), json_extract(value, '$.stage')
    FROM json_each(?1)`;
const LEADS_SQL = `
  INSERT INTO lead_details (customer_id, source, segment, owner_id, ask, website, updated_by, updated_at)
  SELECT c.id, json_extract(j.value, '$.source'), json_extract(j.value, '$.segment'), json_extract(j.value, '$.owner_id'),
         json_extract(j.value, '$.ask'), json_extract(j.value, '$.website'), ?2, datetime('now')
    FROM json_each(?1) j JOIN customers c ON c.name = json_extract(j.value, '$.name')`;
const IMPORTED_SQL = `
  INSERT INTO customer_activities (customer_id, kind, summary, happened_at, created_by)
  SELECT c.id, 'system', ?2, ?3, ?4
    FROM json_each(?1) j JOIN customers c ON c.name = json_extract(j.value, '$.name')`;

/**
 * Leads & customers: each company not already here (by name, whatever the
 * case) is added as Add a company would, with a line on its timeline saying
 * it was imported. One already here is left as it is.
 */
export async function importCustomers(body, userId) {
  const rows = rowsOf(body, 'customers');
  const existing = new Set((await all('SELECT name FROM customers')).map((r) => nameKey(r.name)));
  const people = new Set((await all('SELECT id FROM users WHERE active = 1')).map((u) => u.id));
  const results = [];
  const adds = [];
  for (const r of rows) {
    const name = text(r.name, 200);
    const email = text(r.email, 200);
    const address = longText(r.address, 400);
    if (!name) { results.push({ status: 'error', message: 'No company name' }); continue; }
    if (existing.has(nameKey(name))) { results.push({ status: 'same', message: null }); continue; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { results.push({ status: 'error', message: `“${email}” is not an email address` }); continue; }
    if (address.split('\n').filter((l) => l.trim()).length > 8) { results.push({ status: 'error', message: 'The address is more than 8 lines' }); continue; }
    existing.add(nameKey(name));
    adds.push({
      name,
      contact_name: text(r.contact_name, 200) || null,
      email: email || null,
      phone: text(r.phone, 60) || null,
      address: address || null,
      country: text(r.country, 120) || null,
      notes: longText(r.notes, 4000) || null,
      stage: STAGES.includes(r.stage) ? r.stage : null,
      source: r.source == null || r.source === '' ? null : SOURCE_KEYS.includes(r.source) ? r.source : 'other',
      segment: text(r.segment, 120) || null,
      owner_id: people.has(r.owner_id) ? r.owner_id : null,
      ask: longText(r.ask, 2000) || null,
      website: text(r.website, 300) || null,
    });
    results.push({ status: 'added', message: null });
  }
  if (adds.length) {
    const json = JSON.stringify(adds);
    const file = text(body?.file, 120);
    try {
      await batch([
        { sql: CUSTOMERS_SQL, params: [json] },
        { sql: LEADS_SQL, params: [json, userId ?? null] },
        { sql: IMPORTED_SQL, params: [json, `Imported from ${file || 'a spreadsheet'}`, today(), userId ?? null] },
      ]);
    } catch (err) {
      if (/UNIQUE constraint failed: customers\.name/.test(String(err?.message))) {
        throw new ApiError(409, 'One of these companies was added by someone else just now. Nothing from this batch was saved: import the file again and it will be left as it is.');
      }
      throw err;
    }
  }
  return results;
}
