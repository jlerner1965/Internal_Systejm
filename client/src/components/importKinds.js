// What each import takes, and how a spreadsheet's cells become the values the
// one-at-a-time forms send (worker/src/imports.js checks them again). Column
// names are matched loosely ("Amount", "Amount ($)", "Total" all find the
// amount); anything the matching gets wrong can be changed on the import
// screen before a row is saved.

export const EXPENSE_CATEGORIES = ['Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating'];

// Lowercase letters and digits only: "Amount ($)" and "amount" read the same.
export const squash = (s) => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');

// ---- values -------------------------------------------------------------------
/** A money cell: "$1,234.50", "1234.5", "(250.00)", "USD 90", "1.234,50". NaN when it is not one. */
export function parseMoney(v) {
  let s = String(v ?? '').trim();
  if (!s) return NaN;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/^(usd|us\$|cad|eur|gbp)\s*/i, '').replace(/\s*(usd|cad|eur|gbp)$/i, '').replace(/[$€£\s]/g, '');
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s) || /^\d+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(s)) s = String(Number(s));
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.$/.test(s)) return NaN;
  const n = Number(s);
  return negative ? -n : n;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ymd = (y, m, d) => {
  const year = y < 100 ? 2000 + y : y;
  const date = new Date(Date.UTC(year, m - 1, d));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
};

/**
 * A date cell, as YYYY-MM-DD, or null. Reads 2026-09-30, 9/30/2026 and 9/30/26
 * (month first, as in the US), 30-Sep-2026, Sep 30, 2026, September 30 2026,
 * and a bare Excel day number. 30/9/2026 reads right too, since no month is 30.
 */
export function parseDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m) return +m[1] > 12 ? ymd(+m[3], +m[2], +m[1]) : ymd(+m[3], +m[1], +m[2]);
  m = /^(\d{1,2})[-\s]([a-z]{3,9})\.?[-\s,]+(\d{2}|\d{4})$/i.exec(s);
  if (m && MONTHS.includes(m[2].slice(0, 3).toLowerCase())) return ymd(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
  m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(s);
  if (m && MONTHS.includes(m[1].slice(0, 3).toLowerCase())) return ymd(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
  if (/^\d{5}(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000).toISOString().slice(0, 10);
  }
  return null;
}

const CATEGORY_WORDS = [
  ['Equipment', ['equipment', 'equip', 'machinery', 'machine', 'machines', 'tools', 'capital', 'capex', 'rental', 'rentals']],
  ['FOB & Freight', ['fobandfreight', 'fobfreight', 'fob', 'freight', 'shipping', 'logistics', 'trucking', 'ocean freight']],
  ['Processing Supplies', ['processingsupplies', 'processing', 'supplies', 'consumables', 'materials']],
  ['Marketing', ['marketing', 'advertising', 'ads', 'ad', 'promotion', 'website', 'tradeshows']],
  ['Travel & Entertainment', ['travelandentertainment', 'travelentertainment', 'travel', 'tande', 'te', 'entertainment', 'meals', 'hotel', 'hotels', 'flights', 'airfare', 'mileage']],
  ['Other Operating', ['otheroperating', 'other', 'operating', 'opex', 'misc', 'miscellaneous', 'general', 'office', 'admin', 'utilities', 'software', 'insurance', 'fees']],
];
/** One of the six categories, from its name or a common word for it; null if none fits. */
export function matchCategory(v) {
  const k = squash(v);
  if (!k) return null;
  for (const [category, words] of CATEGORY_WORDS) if (words.map(squash).includes(k)) return category;
  for (const [category, words] of CATEGORY_WORDS) if (words.some((w) => squash(w).length > 3 && k.includes(squash(w)))) return category;
  return null;
}

const SOURCE_WORDS = [
  ['website', ['website', 'web', 'websiteform', 'webform', 'form', 'online', 'inbound', 'contactform']],
  ['sample_request', ['samplerequest', 'sample', 'samples']],
  ['trade_show', ['tradeshow', 'show', 'expo', 'conference', 'event', 'booth', 'fair']],
  ['referral', ['referral', 'referred', 'reference', 'wordofmouth']],
  ['outreach', ['outreach', 'cold', 'coldcall', 'coldemail', 'prospecting', 'linkedin', 'email', 'call']],
  ['ads', ['ads', 'googleads', 'google', 'adwords', 'ppc', 'paidsearch', 'ad']],
  ['other', ['other']],
];
/** A lead source key; "" for a blank cell; "other" for anything else. */
export function matchSource(v) {
  const k = squash(v);
  if (!k) return '';
  for (const [key, words] of SOURCE_WORDS) if (words.includes(k)) return key;
  for (const [key, words] of SOURCE_WORDS) if (words.some((w) => w.length > 3 && k.includes(w))) return key;
  return 'other';
}

const STAGE_WORDS = [
  ['prospect', ['prospect', 'lead', 'new', 'open', 'contacted', 'qualified']],
  ['sampling', ['sampling', 'sample', 'samples', 'trial', 'testing']],
  ['spec_approved', ['specapproved', 'spec', 'approved', 'qualifiedspec']],
  ['customer', ['customer', 'client', 'won', 'active', 'buying', 'account']],
];
export function matchStage(v) {
  const k = squash(v);
  if (!k) return '';
  for (const [key, words] of STAGE_WORDS) if (words.includes(k)) return key;
  return null;
}

/** A site, by its code, its name or part of its name; the default for a blank cell. */
export function matchSite(v, sites, fallback) {
  const s = String(v ?? '').trim();
  if (!s) return fallback || 'CA-STK-01';
  const k = squash(s);
  const hit = sites.find((x) => squash(x.code) === k) || sites.find((x) => squash(x.name) === k);
  if (hit) return hit.code;
  // "Stockton" for "Stockton Processing Facility", if only one site fits.
  const part = k.length >= 4 ? sites.filter((x) => squash(x.name).includes(k)) : [];
  return part.length === 1 ? part[0].code : null;
}

/** A person, by full name, first name (if only one has it) or username. */
export function matchPerson(v, people) {
  const k = squash(v);
  if (!k) return { id: null };
  const full = people.filter((p) => squash(p.full_name) === k || squash(p.username) === k);
  if (full.length === 1) return { id: full[0].id };
  const first = people.filter((p) => squash(String(p.full_name).split(/\s+/)[0]) === k);
  if (first.length === 1) return { id: first[0].id };
  return { id: null, note: `No one here called “${String(v).trim()}”: no owner set` };
}

const yes = (v) => ['yes', 'y', 'true', '1', 'x', 'capital', 'bought', 'boughtoutright', 'purchase', 'purchased'].includes(squash(v));
const plain = (max) => (v) => ({ value: String(v ?? '').trim().slice(0, max) });

// ---- the three imports ----------------------------------------------------------
// Each field: the key the server takes, its label on screen, whether a row
// needs it, the column names it matches, and read(cell, ctx) → { value } or
// { error } (the row is not imported) or { value, note } (it is, with a word).
export const IMPORT_KINDS = {
  budgets: {
    title: 'Import budgets',
    noun: 'budget',
    nouns: 'budgets',
    endpoint: '/import/budgets',
    batch: 50,
    intro: 'One row per category: its name and the amount a month. A category the file leaves out keeps what it has.',
    fields: [
      { key: 'category', label: 'Category', required: true, names: ['category', 'budget category', 'expense category', 'type', 'line', 'item', 'account'],
        read: (v) => (matchCategory(v) ? { value: matchCategory(v) } : { error: String(v ?? '').trim() ? `“${String(v).trim()}” is not one of the six categories` : 'No category' }) },
      { key: 'amount', label: 'Amount a month', short: 'A month', required: true, names: ['amount', 'budget', 'monthly budget', 'monthly', 'per month', 'amount a month', 'value', 'total', 'usd'],
        read: (v) => {
          const n = parseMoney(v);
          return Number.isFinite(n) && n >= 0 ? { value: Math.round(n * 100) / 100 } : { error: String(v).trim() ? `“${String(v).trim()}” is not an amount` : 'No amount' };
        } },
      { key: 'site_code', label: 'Site', names: ['site', 'site code', 'location', 'facility'],
        read: (v, ctx) => { const code = matchSite(v, ctx.sites, ctx.site); return code ? { value: code } : { error: `No site called “${String(v).trim()}”` }; } },
    ],
    // One row per category and site: a second is not taken.
    key: (r) => `${r.site_code}|${r.category}`,
    twice: (r) => `${r.category} is in the file more than once; the first row is used`,
  },
  expenses: {
    title: 'Import spend',
    noun: 'spend line',
    nouns: 'spend lines',
    endpoint: '/import/expenses',
    batch: 50,
    intro: 'One row per purchase. Each is logged as Log spend would log it, with its own EXP number. Spend already logged (same date, vendor, category, amount and site) is skipped.',
    fields: [
      { key: 'date', label: 'Date', required: true, names: ['date', 'transaction date', 'purchase date', 'invoice date', 'paid on', 'day'],
        read: (v) => (parseDate(v) ? { value: parseDate(v) } : { error: String(v).trim() ? `“${String(v).trim()}” is not a date` : 'No date' }) },
      { key: 'vendor', label: 'Vendor', required: true, names: ['vendor', 'supplier', 'payee', 'merchant', 'paid to', 'company', 'vendor name', 'name'],
        read: (v) => (String(v ?? '').trim() ? plain(200)(v) : { error: 'No vendor' }) },
      { key: 'category', label: 'Category', required: true, names: ['category', 'expense category', 'type', 'account', 'class'],
        read: (v) => (matchCategory(v) ? { value: matchCategory(v) } : { error: String(v ?? '').trim() ? `“${String(v).trim()}” is not one of the six categories` : 'No category' }) },
      { key: 'amount', label: 'Amount', required: true, names: ['amount', 'total', 'cost', 'price', 'debit', 'value', 'usd', 'amount usd'],
        read: (v) => {
          const n = parseMoney(v);
          return Number.isFinite(n) && n > 0 ? { value: Math.round(n * 100) / 100 } : { error: String(v).trim() ? `“${String(v).trim()}” is not an amount over 0` : 'No amount' };
        } },
      { key: 'purpose', label: 'What it was for', short: 'For', wrap: true, required: true, names: ['what it was for', 'purpose', 'description', 'memo', 'details', 'notes', 'note', 'for', 'reason', 'item'],
        read: (v) => (String(v ?? '').trim() ? { value: String(v).trim().slice(0, 1000) } : { error: 'Nothing under “what it was for”' }) },
      { key: 'site_code', label: 'Site', names: ['site', 'site code', 'location', 'facility'],
        read: (v, ctx) => { const code = matchSite(v, ctx.sites, ctx.site); return code ? { value: code } : { error: `No site called “${String(v).trim()}”` }; } },
      { key: 'receipt_ref', label: 'Receipt / reference', short: 'Receipt', names: ['receipt', 'receipt ref', 'reference', 'ref', 'invoice', 'invoice number', 'invoice no', 'po', 'check number'],
        read: plain(200) },
      { key: 'is_capital', label: 'Bought outright (equipment)', short: 'Bought', names: ['bought outright', 'capital', 'is capital', 'purchase or rental', 'owned'],
        read: (v) => ({ value: yes(v) }) },
    ],
  },
  customers: {
    title: 'Import companies',
    noun: 'company',
    nouns: 'companies',
    endpoint: '/import/customers',
    batch: 50,
    intro: 'One row per company. Each is added as Add a company would add it. A company already on the list (the same name) is left as it is.',
    fields: [
      { key: 'name', label: 'Company', required: true, names: ['company', 'company name', 'organization', 'organisation', 'business', 'account name', 'customer', 'account', 'name'],
        read: (v) => (String(v ?? '').trim() ? { value: String(v).trim().replace(/\s+/g, ' ').slice(0, 200) } : { error: 'No company name' }) },
      { key: 'contact_name', label: 'Contact person', short: 'Contact', names: ['contact', 'contact name', 'contact person', 'person', 'full name', 'first name'], read: plain(200) },
      { key: 'email', label: 'Email', names: ['email', 'e mail', 'email address', 'contact email'],
        read: (v) => {
          const s = String(v ?? '').trim();
          return !s || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? { value: s } : { error: `“${s}” is not an email address` };
        } },
      { key: 'phone', label: 'Phone', names: ['phone', 'telephone', 'tel', 'phone number', 'mobile', 'cell'], read: plain(60) },
      { key: 'website', label: 'Website', names: ['website', 'web', 'url', 'site', 'domain', 'web site'], read: plain(300) },
      { key: 'country', label: 'Location', names: ['location', 'country', 'city', 'state', 'region', 'city state'], read: plain(120) },
      { key: 'address', label: 'Billing address', short: 'Address', wrap: true, names: ['address', 'billing address', 'street', 'mailing address'],
        read: (v) => ({ value: String(v ?? '').trim().slice(0, 400) }) },
      { key: 'segment', label: 'Segment', names: ['segment', 'industry', 'market', 'sector', 'vertical'], read: plain(120) },
      { key: 'source', label: 'Where they came from', short: 'Source', names: ['source', 'lead source', 'where they came from', 'origin', 'channel', 'how found'],
        read: (v) => ({ value: matchSource(v) }) },
      { key: 'owner_id', label: 'Owner', names: ['owner', 'lead owner', 'account owner', 'sales rep', 'rep', 'assigned to', 'salesperson'],
        read: (v, ctx) => { const p = matchPerson(v, ctx.people); return p.note ? { value: null, note: p.note } : { value: p.id }; } },
      { key: 'stage', label: 'Stage', names: ['stage', 'status', 'pipeline stage', 'lead status'],
        read: (v) => {
          const s = matchStage(v);
          return s === null ? { value: '', note: `Stage “${String(v).trim()}” not known: left as a lead` } : { value: s };
        } },
      { key: 'ask', label: 'What they asked for', short: 'Asked for', wrap: true, names: ['what they asked for', 'ask', 'interest', 'interested in', 'request', 'product', 'products'], read: (v) => ({ value: String(v ?? '').trim().slice(0, 2000) }) },
      { key: 'notes', label: 'Notes', wrap: true, names: ['notes', 'note', 'comments', 'comment', 'description', 'remarks'], read: (v) => ({ value: String(v ?? '').trim().slice(0, 4000) }) },
    ],
    key: (r) => r.name.toLowerCase(),
    twice: () => 'The same company is in the file more than once; the first row is used',
  },
};

/**
 * Which column of the file each field reads: an exact name first, then a
 * column whose name holds one of the field's names. A column is used once.
 */
export function guessColumns(kind, header) {
  const fields = IMPORT_KINDS[kind].fields;
  const cols = header.map(squash);
  const taken = new Set();
  const map = {};
  const pick = (field, test) => {
    if (map[field.key] != null) return;
    for (const name of field.names.map(squash)) {
      const i = cols.findIndex((c, n) => !taken.has(n) && c && test(c, name));
      if (i >= 0) { map[field.key] = i; taken.add(i); return; }
    }
  };
  for (const f of fields) pick(f, (c, name) => c === name);
  for (const f of fields) pick(f, (c, name) => name.length > 2 && (c.startsWith(name) || c.endsWith(name)));
  return map;
}

/**
 * Every row of the file read through the chosen columns: its values, and why
 * it will not be imported (error) or a word about it (notes).
 */
export function readRows(kind, rows, map, ctx) {
  const def = IMPORT_KINDS[kind];
  const firstOf = new Map();
  return rows.map((cells, i) => {
    const values = {};
    const raw = {};
    const notes = [];
    const unmapped = def.fields.find((f) => f.required && map[f.key] == null);
    let error = unmapped ? `No column for ${unmapped.label}` : null;
    for (const f of def.fields) {
      const cell = map[f.key] != null ? cells[map[f.key]] ?? '' : '';
      const got = f.read(cell, ctx);
      if (got.error) { if (!error && (f.required || String(cell).trim())) error = got.error; raw[f.key] = String(cell).trim(); continue; }
      values[f.key] = got.value;
      if (got.note) notes.push(got.note);
    }
    if (!error && def.key) {
      const k = def.key(values);
      if (firstOf.has(k)) error = `${def.twice(values)} (row ${firstOf.get(k)})`;
      else firstOf.set(k, ctx.rowNumber(i));
    }
    return { index: i, line: ctx.rowNumber(i), values, raw, error, notes };
  });
}

/** A blank CSV with the columns an import reads, to fill in. */
export function templateCsv(kind) {
  return `${IMPORT_KINDS[kind].fields.map((f) => (/[",]/.test(f.label) ? `"${f.label.replace(/"/g, '""')}"` : f.label)).join(',')}\r\n`;
}
