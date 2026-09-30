// What each import takes, and how a spreadsheet's cells become the values the
// one-at-a-time forms send (worker/src/imports.js checks them again).
//
// Nothing is guessed out of sight. Columns are matched by name, and each can
// be changed on the import screen. A field with set choices (a category, a
// site, a lead source, a stage, an owner) lists every different value in the
// file with what it will become: a value that is exactly a choice's name (or a
// plain word for it: "shipping" is FOB & Freight) is filled in, and the rest
// are chosen by hand, so "Office Supplies" never lands in Processing Supplies
// by accident. Dates like 03/04/2026 are read one way for the whole column,
// shown on the screen, and switchable.

export const EXPENSE_CATEGORIES = ['Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating'];
export const LEAD_SOURCES = [
  { value: 'website', label: 'Website form' },
  { value: 'sample_request', label: 'Sample request' },
  { value: 'trade_show', label: 'Trade show' },
  { value: 'referral', label: 'Referral' },
  { value: 'outreach', label: 'Outreach' },
  { value: 'ads', label: 'Google Ads' },
  { value: 'other', label: 'Other' },
];
const STAGES = [
  { value: 'prospect', label: 'Lead' },
  { value: 'sampling', label: 'Sampling' },
  { value: 'spec_approved', label: 'Spec approved' },
  { value: 'customer', label: 'Customer' },
];
/** The choice that keeps a row out of the import. */
export const LEAVE_OUT = '__leave_out';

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
// Two-digit years as Excel reads them: 00–29 are 2000s, 30–99 are 1900s. A
// date outside 1990–2100 is taken as a mistake (a time with no date reads as
// 31 Dec 1899).
const ymd = (y, m, d) => {
  const year = y < 100 ? (y < 30 ? 2000 + y : 1900 + y) : y;
  if (year < 1990 || year > 2100) return null;
  const date = new Date(Date.UTC(year, m - 1, d));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
};
const NUMERIC_DATE = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{2}|\d{4})(?:\s.*)?$/;

/**
 * Which way a column's dates like 03/04/2026 go: 'mdy' (the US way) or 'dmy'.
 * A first number over 12 settles it as day first, a second over 12 as month
 * first, and dots mean day first; otherwise it is month first, and
 * `ambiguous` says the file did not settle it. `conflict`: both ways appear.
 */
export function dateOrderOf(values) {
  let dmy = 0;
  let mdy = 0;
  let dots = 0;
  let numeric = 0;
  for (const v of values) {
    const m = NUMERIC_DATE.exec(String(v ?? '').trim());
    if (!m) continue;
    numeric += 1;
    if (+m[1] > 12) dmy += 1;
    if (+m[3] > 12) mdy += 1;
    if (m[2] === '.') dots += 1;
  }
  if (dmy && mdy) return { order: dmy >= mdy ? 'dmy' : 'mdy', ambiguous: false, conflict: true, numeric };
  if (dmy || mdy) return { order: dmy ? 'dmy' : 'mdy', ambiguous: false, conflict: false, numeric };
  return { order: dots ? 'dmy' : 'mdy', ambiguous: numeric > 0, conflict: false, numeric };
}

/**
 * A date cell, as YYYY-MM-DD, or null. Reads 2026-09-30, 9/30/2026 or
 * 30/9/2026 (the column's order), 30-Sep-2026, Sep 30, 2026, September 30
 * 2026, and a bare Excel day number.
 */
export function parseDate(v, order = 'mdy') {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = NUMERIC_DATE.exec(s);
  if (m) return order === 'dmy' ? ymd(+m[4], +m[3], +m[1]) : ymd(+m[4], +m[1], +m[3]);
  m = /^(\d{1,2})[-\s]([a-z]{3,9})\.?[-\s,]+(\d{2}|\d{4})$/i.exec(s);
  if (m && MONTHS.includes(m[2].slice(0, 3).toLowerCase())) return ymd(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
  m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(s);
  if (m && MONTHS.includes(m[1].slice(0, 3).toLowerCase())) return ymd(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
  // An Excel day number: 32874 is 1 Jan 1990, 73415 is 31 Dec 2100.
  if (/^\d{5}(\.\d+)?$/.test(s) && +s >= 32874 && +s <= 73415) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000).toISOString().slice(0, 10);
  }
  return null;
}

// Whole values only: a cell that says exactly one of these words. Anything
// else ("Office Supplies", "Car rental") is chosen by hand on the screen.
const CATEGORY_WORDS = {
  Equipment: ['equipment', 'equip', 'machinery', 'machines', 'tools', 'capex'],
  'FOB & Freight': ['fob and freight', 'fob freight', 'fob', 'freight', 'shipping', 'logistics', 'trucking'],
  'Processing Supplies': ['processing supplies', 'processing', 'consumables'],
  Marketing: ['marketing', 'advertising', 'ads', 'promotion'],
  'Travel & Entertainment': ['travel and entertainment', 'travel entertainment', 'travel', 't and e', 'te', 'entertainment', 'meals'],
  'Other Operating': ['other operating', 'other', 'operating', 'opex', 'misc', 'miscellaneous', 'general'],
};
/** One of the six categories, when the cell is its name or a plain word for it; else null. */
export function matchCategory(v) {
  const k = squash(v);
  if (!k) return null;
  for (const [category, words] of Object.entries(CATEGORY_WORDS)) if (squash(category) === k || words.map(squash).includes(k)) return category;
  return null;
}

const SOURCE_WORDS = {
  website: ['website', 'web', 'website form', 'web form', 'contact form', 'online form'],
  sample_request: ['sample request', 'sample', 'samples'],
  trade_show: ['trade show', 'tradeshow', 'expo', 'trade fair'],
  referral: ['referral', 'referred', 'word of mouth'],
  outreach: ['outreach', 'cold call', 'cold email', 'prospecting'],
  ads: ['google ads', 'adwords', 'ppc', 'paid search'],
  other: ['other'],
};
/** A lead source, when the cell is its name or a plain word for it; else null. */
export function matchSource(v) {
  const k = squash(v);
  if (!k) return null;
  for (const s of LEAD_SOURCES) if (squash(s.label) === k || squash(s.value) === k || SOURCE_WORDS[s.value].map(squash).includes(k)) return s.value;
  return null;
}

const STAGE_WORDS = {
  prospect: ['lead', 'prospect', 'new lead'],
  sampling: ['sampling'],
  spec_approved: ['spec approved', 'specification approved'],
  customer: ['customer', 'client'],
};
export function matchStage(v) {
  const k = squash(v);
  if (!k) return null;
  for (const [key, words] of Object.entries(STAGE_WORDS)) if (words.map(squash).includes(k)) return key;
  return null;
}

/** A site, by its code, its name or part of its name (if only one site has it); else null. */
export function matchSite(v, sites) {
  const k = squash(v);
  if (!k) return null;
  const hit = sites.find((x) => squash(x.code) === k) || sites.find((x) => squash(x.name) === k);
  if (hit) return hit.code;
  const part = k.length >= 4 ? sites.filter((x) => squash(x.name).includes(k)) : [];
  return part.length === 1 ? part[0].code : null;
}

/** A person, by full name, username or first name (if only one has it); else null. */
export function matchPerson(v, people) {
  const k = squash(v);
  if (!k) return null;
  const full = people.filter((p) => squash(p.full_name) === k || (p.username && squash(p.username) === k));
  if (full.length === 1) return full[0].id;
  const first = people.filter((p) => squash(String(p.full_name).split(/\s+/)[0]) === k);
  return first.length === 1 ? first[0].id : null;
}

const yes = (v) => ['yes', 'y', 'true', '1', 'x', 'capital', 'bought', 'boughtoutright', 'purchase', 'purchased', 'owned'].includes(squash(v));
const plain = (max) => (v) => ({ value: String(v ?? '').trim().slice(0, max) });
const said = (v) => String(v ?? '').trim();
const words = (v) => said(v).replace(/\s+/g, ' ').toLowerCase();

// ---- the three imports ----------------------------------------------------------
// Each field: the key the server takes, its label on screen, whether a row
// needs it, the column names it matches, and either read(cell, ctx) →
// { value } or { error } (the row is not imported) or { value, note } (it is,
// with a word); or `choice`, a field whose values are matched on the screen:
//   options(ctx)  the choices, [{ value, label }]
//   guess(cell, ctx)  the choice a value is exactly, or null
//   unknown  what a value with no guess starts as (undefined: chosen by hand)
//   blank(ctx)  what an empty cell is
const categoryField = (names) => ({
  key: 'category', label: 'Category', required: true, names,
  choice: {
    options: () => EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c })),
    guess: matchCategory,
    unknown: undefined,
    blank: () => undefined,
  },
});
const siteField = {
  key: 'site_code', label: 'Site', names: ['site', 'site code', 'facility'], always: true,
  choice: {
    options: (ctx) => ctx.sites.map((s) => ({ value: s.code, label: `${s.code}${s.name ? ` · ${s.name}` : ''}` })),
    guess: (v, ctx) => matchSite(v, ctx.sites),
    unknown: undefined,
    blank: (ctx) => ctx.site || 'CA-STK-01',
  },
};

export const IMPORT_KINDS = {
  budgets: {
    title: 'Import budgets',
    noun: 'budget',
    nouns: 'budgets',
    endpoint: '/import/budgets',
    batch: 50,
    intro: 'One row per category: its name and the amount a month. A category the file leaves out keeps what it has; one in the file takes the new amount, and the change is kept under Changes.',
    fields: [
      categoryField(['category', 'budget category', 'expense category', 'type', 'line', 'item', 'account']),
      { key: 'amount', label: 'Amount a month', short: 'A month', required: true, names: ['amount a month', 'monthly budget', 'monthly amount', 'per month', 'monthly', 'budget', 'amount'],
        // An annual figure, a total or one year's column is never taken as the monthly amount by itself.
        avoid: /annual|year|ytd|total|20\d\d/i,
        read: (v) => {
          const n = parseMoney(v);
          return Number.isFinite(n) && n >= 0 ? { value: Math.round(n * 100) / 100 } : { error: said(v) ? `“${said(v)}” is not an amount` : 'No amount' };
        } },
      siteField,
    ],
    // One row per category and site: a second is not taken.
    key: (r) => `${r.site_code}|${r.category}`,
    twice: (r) => `${r.category} is in the file more than once; the first row is used`,
    template: () => EXPENSE_CATEGORIES.map((c) => [c, '', '']),
  },
  expenses: {
    title: 'Import spend',
    noun: 'spend line',
    nouns: 'spend lines',
    endpoint: '/import/expenses',
    batch: 50,
    intro: 'One row per purchase. Each is logged as Log spend would log it, with its own EXP number, and marked “logged late” by the same rule when it is dated more than 10 business days ago. Spend already logged (same date, vendor, category, amount, site and what it was for) is skipped.',
    fields: [
      { key: 'date', label: 'Date', required: true, date: true, names: ['date', 'transaction date', 'purchase date', 'invoice date', 'paid on', 'day'],
        read: (v, ctx) => (parseDate(v, ctx.dateOrder) ? { value: parseDate(v, ctx.dateOrder) } : { error: said(v) ? `“${said(v)}” is not a date` : 'No date' }) },
      { key: 'vendor', label: 'Vendor', required: true, names: ['vendor', 'supplier', 'payee', 'merchant', 'paid to', 'company', 'vendor name', 'name'],
        read: (v) => (said(v) ? plain(200)(v) : { error: 'No vendor' }) },
      categoryField(['category', 'expense category', 'type', 'account', 'class']),
      { key: 'amount', label: 'Amount', required: true, names: ['amount', 'amount usd', 'total', 'cost', 'price', 'debit', 'value', 'usd'],
        read: (v) => {
          const n = parseMoney(v);
          return Number.isFinite(n) && n > 0 ? { value: Math.round(n * 100) / 100 } : { error: said(v) ? `“${said(v)}” is not an amount over 0` : 'No amount' };
        } },
      { key: 'purpose', label: 'What it was for', short: 'For', wrap: true, required: true, names: ['what it was for', 'purpose', 'description', 'memo', 'details', 'notes', 'note', 'for', 'reason', 'item'],
        read: (v) => (said(v) ? (said(v).length > 1000 ? { error: 'What it was for is over 1,000 characters' } : { value: said(v) }) : { error: 'Nothing under “what it was for”' }) },
      siteField,
      { key: 'receipt_ref', label: 'Receipt / reference', short: 'Receipt', names: ['receipt', 'receipt ref', 'reference', 'ref', 'invoice', 'invoice number', 'invoice no', 'po', 'check number'],
        read: plain(200) },
      { key: 'is_capital', label: 'Bought outright (equipment)', short: 'Bought', names: ['bought outright', 'capital', 'is capital', 'purchase or rental', 'owned'],
        read: (v) => ({ value: yes(v) }) },
    ],
    // The same purchase twice in the file: the second is shown, and not taken.
    // Compared as the server compares them: case and runs of spaces do not count.
    key: (r) => [r.date, words(r.vendor), r.category, Math.round(r.amount * 100), r.site_code, words(r.purpose)].join('|'),
    twice: () => 'The same as an earlier row (date, vendor, category, amount, site and what it was for)',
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
        read: (v) => (said(v) ? { value: said(v).replace(/\s+/g, ' ').slice(0, 200) } : { error: 'No company name' }) },
      { key: 'contact_name', label: 'Contact person', short: 'Contact', names: ['contact', 'contact name', 'contact person', 'person', 'full name'], read: plain(200) },
      { key: 'email', label: 'Email', names: ['email', 'e mail', 'email address', 'contact email'], avoid: /opt|unsub|bounce/i,
        read: (v) => (!said(v) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(said(v)) ? { value: said(v) } : { error: `“${said(v)}” is not an email address` }) },
      { key: 'phone', label: 'Phone', names: ['phone', 'telephone', 'tel', 'phone number', 'mobile', 'cell'], read: plain(60) },
      { key: 'website', label: 'Website', names: ['website', 'web', 'url', 'domain', 'web site'], read: plain(300) },
      { key: 'country', label: 'Location', names: ['location', 'country', 'city', 'state', 'region', 'city state'], read: plain(120) },
      { key: 'address', label: 'Billing address', short: 'Address', wrap: true, names: ['address', 'billing address', 'street', 'mailing address'],
        read: (v) => (said(v).length > 400 ? { error: 'The address is over 400 characters' } : { value: said(v) }) },
      { key: 'segment', label: 'Segment', names: ['segment', 'industry', 'market', 'sector', 'vertical'], read: plain(120) },
      { key: 'source', label: 'Where they came from', short: 'Source', names: ['source', 'lead source', 'where they came from', 'origin', 'channel', 'how found'],
        choice: { options: () => LEAD_SOURCES, guess: matchSource, unknown: 'other', blank: () => '' } },
      { key: 'owner_id', label: 'Owner', names: ['owner', 'lead owner', 'account owner', 'sales rep', 'rep', 'assigned to', 'salesperson'],
        choice: {
          options: (ctx) => [{ value: '', label: 'Nobody yet' }, ...ctx.people.map((p) => ({ value: p.id, label: p.full_name }))],
          guess: (v, ctx) => matchPerson(v, ctx.people), unknown: '', blank: () => '',
        } },
      { key: 'stage', label: 'Stage', names: ['stage', 'pipeline stage', 'lead status', 'status'],
        choice: { options: () => STAGES, guess: matchStage, unknown: 'prospect', blank: () => '' } },
      { key: 'ask', label: 'What they asked for', short: 'Asked for', wrap: true, names: ['what they asked for', 'ask', 'interest', 'interested in', 'request', 'product', 'products'],
        read: (v) => (said(v).length > 2000 ? { error: 'What they asked for is over 2,000 characters' } : { value: said(v) }) },
      { key: 'notes', label: 'Notes', wrap: true, names: ['notes', 'note', 'comments', 'comment', 'description', 'remarks'],
        read: (v) => (said(v).length > 4000 ? { error: 'The notes are over 4,000 characters' } : { value: said(v) }) },
    ],
    key: (r) => r.name.toLowerCase(),
    twice: () => 'The same company is in the file more than once; the first row is used',
  },
};

/**
 * Which column of the file each field reads: an exact name first, then a
 * column whose name starts or ends with one of the field's names. A column
 * is used once, and never one the field avoids (an annual budget column for
 * the monthly amount, "Email opt out" for the email).
 */
export function guessColumns(kind, header) {
  const fields = IMPORT_KINDS[kind].fields;
  const cols = header.map(squash);
  const taken = new Set();
  const map = {};
  const pick = (field, test) => {
    if (map[field.key] != null) return;
    for (const name of field.names.map(squash)) {
      const i = cols.findIndex((c, n) => !taken.has(n) && c && !(field.avoid && field.avoid.test(header[n])) && test(c, name));
      if (i >= 0) { map[field.key] = i; taken.add(i); return; }
    }
  };
  for (const f of fields) pick(f, (c, name) => c === name);
  for (const f of fields) pick(f, (c, name) => name.length > 2 && (c.startsWith(name) || c.endsWith(name)));
  return map;
}

/** A header with a column for each month (Jan, February, Mar 2026…): the monthly amount is one of them, to be chosen. */
const MONTH_HEADER = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)(\d{2}|\d{4})?$/;
export const monthColumns = (header) => header.filter((h) => MONTH_HEADER.test(squash(h)));

/**
 * The different values in each mapped choice column, with what each starts
 * as: its exact match, or the field's default for anything else (undefined:
 * to be chosen). `choices[field][squash(value)]` is what the screen shows.
 */
export function valuesToMatch(kind, rows, map, ctx) {
  const out = [];
  for (const f of IMPORT_KINDS[kind].fields) {
    if (!f.choice || map[f.key] == null) continue;
    const seen = new Map();
    for (const cells of rows) {
      const v = said(cells[map[f.key]]);
      if (!v) continue;
      const k = squash(v) || v;
      if (!seen.has(k)) {
        const guess = f.choice.guess(v, ctx);
        seen.set(k, { key: k, value: v, count: 0, guess: guess ?? f.choice.unknown, exact: guess != null });
      }
      seen.get(k).count += 1;
    }
    out.push({ field: f, values: [...seen.values()].sort((a, b) => Number(a.exact) - Number(b.exact) || b.count - a.count) });
  }
  return out;
}

/** The starting choices for the values valuesToMatch found. */
export const startingChoices = (lists) => Object.fromEntries(lists.map(({ field, values }) => [field.key, Object.fromEntries(values.map((v) => [v.key, v.guess]))]));

/**
 * Every row of the file read through the chosen columns and the chosen
 * values: its values, and why it will not be imported (error) or a word
 * about it (notes). ctx: sites, people, site (for rows with none),
 * dateOrder, choices, rowNumber(i).
 */
export function readRows(kind, rows, map, ctx) {
  const def = IMPORT_KINDS[kind];
  const firstOf = new Map();
  const unmapped = def.fields.find((f) => f.required && map[f.key] == null);
  return rows.map((cells, i) => {
    const values = {};
    const raw = {};
    const notes = [];
    let error = unmapped ? `No column for ${unmapped.label}` : null;
    for (const f of def.fields) {
      const cell = map[f.key] != null ? cells[map[f.key]] ?? '' : '';
      let got;
      if (f.choice) {
        const v = said(cell);
        const picked = ctx.choices?.[f.key];
        const k = squash(v) || v;
        const chosen = v ? (picked && Object.hasOwn(picked, k) ? picked[k] : undefined) : f.choice.blank(ctx);
        if (v && chosen === LEAVE_OUT) got = { error: `Left out: “${v}” under ${f.label}` };
        else if (chosen === undefined) got = { error: v ? `Choose what “${v}” is, under ${f.label} in Match the values` : `No ${f.label.toLowerCase()}` };
        else got = { value: chosen };
      } else got = f.read(cell, ctx);
      if (got.error) { if (!error && (f.required || said(cell))) error = got.error; raw[f.key] = said(cell); continue; }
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

/** A CSV with the columns an import reads, to fill in (budgets come with the six categories). */
export function templateCsv(kind) {
  const def = IMPORT_KINDS[kind];
  const cell = (s) => (/[",]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : s);
  const lines = [def.fields.map((f) => cell(f.label)), ...(def.template ? def.template() : [])];
  return lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}
