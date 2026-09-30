// Leads — the Worker port of server/src/leads.js. Same lists and wording;
// D1 calls are async.
import { get, all, run, batch, N } from './db.js';
import { today, businessDate } from './validate.js';
import * as notify from './notify.js';
import { INVOICE_TOTAL } from './money.js';

export const LEAD_SOURCES = [
  { value: 'website', label: 'Website form' },
  { value: 'sample_request', label: 'Sample request' },
  { value: 'trade_show', label: 'Trade show' },
  { value: 'referral', label: 'Referral' },
  { value: 'outreach', label: 'Outreach' },
  { value: 'ads', label: 'Google Ads' },
  { value: 'other', label: 'Other' },
];
export const SOURCE_KEYS = LEAD_SOURCES.map((s) => s.value);
export const ACTIVITY_KINDS = ['call', 'email', 'meeting', 'note', 'form', 'system'];

export const LIST_SQL = `
  SELECT c.*,
         l.source, l.segment, l.owner_id, l.ask, l.website, l.next_step, l.next_step_at, l.closed_reason, l.closed_at,
         u.full_name AS owner_name,
         (SELECT COUNT(*) FROM samples s WHERE s.customer_id = c.id) AS sample_count,
         (SELECT COUNT(*) FROM documents d WHERE d.doc_type = 'quote' AND d.linked_type = 'customer' AND d.linked_id = c.id AND d.status != 'void') AS quote_count,
         (SELECT COUNT(*) FROM invoices i WHERE i.customer_id = c.id AND i.status != 'void') AS invoice_count,
         (SELECT MAX(a.happened_at) FROM customer_activities a WHERE a.customer_id = c.id) AS last_activity_at,
         (SELECT MAX(a.happened_at) FROM customer_activities a WHERE a.customer_id = c.id AND a.kind != 'system') AS last_touch_at,
         (SELECT COUNT(*) FROM customer_activities a WHERE a.customer_id = c.id AND a.kind != 'system' AND a.happened_at >= date('now', '-14 days')) AS touches_14d,
         (SELECT COUNT(*) FROM contacts ct WHERE ct.customer_id = c.id) AS contact_count,
         (SELECT COUNT(*) FROM samples s WHERE s.customer_id = c.id AND s.status IN ('shipped', 'closed')) AS samples_shipped,
         (SELECT COUNT(*) FROM samples s WHERE s.customer_id = c.id AND s.outcome IN ('spec_approved', 'trial_order')) AS samples_passed,
         (SELECT IFNULL(SUM(d.amount), 0) FROM documents d
           WHERE d.doc_type = 'quote' AND d.linked_type = 'customer' AND d.linked_id = c.id AND d.status = 'issued'
             AND NOT EXISTS (SELECT 1 FROM quote_outcomes qo WHERE qo.document_id = d.id)
             AND NOT EXISTS (SELECT 1 FROM documents cv WHERE cv.source_document_id = d.id AND cv.status != 'void')) AS open_quote_value,
         (SELECT COUNT(*) FROM quote_outcomes qo JOIN documents d ON d.id = qo.document_id
           WHERE qo.outcome = 'accepted' AND d.linked_type = 'customer' AND d.linked_id = c.id) AS quotes_won
    FROM customers c
    LEFT JOIN lead_details l ON l.customer_id = c.id
    LEFT JOIN users u ON u.id = l.owner_id`;

// ---- the lead score (server/src/leads.js has the reasoning) ---------------------
const SCORE_SOURCE = {
  referral: [15, 'Came by referral'], sample_request: [15, 'Came asking for a sample'],
  website: [10, 'Came through the website form'], ads: [10, 'Came from Google Ads'], trade_show: [10, 'Met at a trade show'],
};
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|proton|protonmail|gmx|mail|yandex|zoho|comcast|att|sbcglobal|verizon)\.[a-z.]+$/i;
const scoreBand = (score) => (score >= 60 ? 'hot' : score >= 35 ? 'warm' : 'cool');
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${String(from).slice(0, 10)}T00:00:00Z`)) / 864e5);

export function leadScore(c, todayISO = today()) {
  const reasons = [];
  const add = (points, text) => reasons.push({ points, text });
  if (SCORE_SOURCE[c.source]) add(...SCORE_SOURCE[c.source]);
  const domain = String(c.email || '').split('@')[1] || '';
  if (domain && !FREE_MAIL.test(domain)) add(10, 'A company email address');
  else if (domain) add(3, 'An email address');
  if (c.contact_count > 0 || c.contact_name) add(5, 'A named contact');
  if (c.ask) add(5, 'Said what they need');
  if (c.sample_count > 0) add(15, 'Asked for a sample');
  if (c.samples_shipped > 0) add(5, 'Has a sample in hand');
  if (c.samples_passed > 0) add(15, 'A sample passed their spec');
  if (c.open_quote_value > 0) add(10, 'A quote waiting on their answer');
  if (c.quotes_won > 0) add(20, 'Accepted a quote');
  if (c.touches_14d >= 2) add(10, 'Talking this fortnight');
  else if (c.touches_14d === 1) add(5, 'In touch this fortnight');
  const quiet = daysBetween(c.last_touch_at || businessDate(c.created_at), todayISO);
  if (quiet > 60) add(-20, `No contact for ${quiet} days`);
  else if (quiet > 30) add(-10, `No contact for ${quiet} days`);
  if (c.next_step_at && c.next_step_at < todayISO) add(-5, 'Its next step is overdue');
  else if (c.next_step && c.next_step_at) add(5, 'A dated next step');
  const score = Math.max(0, Math.min(100, reasons.reduce((s, r) => s + r.points, 0)));
  return { score, band: scoreBand(score), reasons };
}

/** A list row with its score. */
export const withScore = (row, todayISO = today()) => {
  const { score, band } = leadScore(row, todayISO);
  return { ...row, score, score_band: band };
};

export const listCompanies = async () => {
  const day = today();
  return (await all(`${LIST_SQL} ORDER BY c.name COLLATE NOCASE`)).map((r) => withScore(r, day));
};

// ---- what turns into business ------------------------------------------------------
// Win / loss over a period: the quotes answered and why they were declined,
// why companies were not a fit, what samples led to, which sources and
// segments become customers, and how long that takes — the numbers, then
// the few things they say in plain words. Loss reasons are free text; each is
// sorted into a kind by its words. The Worker port has the same kinds.
export const LOSS_KINDS = [
  { key: 'competitor', label: 'A competitor', re: /competitor|went with|another supplier|other supplier|incumbent|elsewhere|already (buy|use)/i, advice: 'Ask what won — price, grade or relationship — while it is fresh.' },
  { key: 'freight', label: 'Freight', re: /freight|shipping|delivery|transport|logistic|distance|too far/i, advice: 'Quote delivered prices from the nearest stock point, or offer pickup.' },
  { key: 'timing', label: 'Timing', re: /timing|later|next (year|quarter|season|month)|not now|delay|postpone|on hold/i, advice: 'Give these a dated next step — timing losses often come back.' },
  { key: 'spec', label: 'Spec or quality', re: /spec|quality|grade|purity|particle|mesh|chemistry|test|lab|coa/i, advice: 'Send the data sheet and a sample before the quote, not after.' },
  { key: 'price', label: 'Price', re: /price|expensive|cost|cheaper|budget|margin|\$/i, advice: 'Check the price against the market, or lead with what the grade does for them.' },
];
const lossKind = (text) => LOSS_KINDS.find((k) => k.re.test(String(text || ''))) || null;

function groupLosses(rows) {
  const out = new Map();
  for (const r of rows) {
    const kind = r.kind ? LOSS_KINDS.find((k) => k.key === r.kind) : lossKind(r.reason);
    const key = kind?.key || 'other';
    const g = out.get(key) || { key, label: kind?.label || 'Other', count: 0, examples: [] };
    g.count += 1;
    if (r.reason && g.examples.length < 3) g.examples.push(r.reason);
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const dollars = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (x) => `${Math.round(x * 100)}%`;

const SOURCE_ROWS_SQL = (column) => `
  SELECT l.${column} AS k, COUNT(*) AS leads,
         SUM(EXISTS (SELECT 1 FROM samples s WHERE s.customer_id = c.id)) AS sampled,
         SUM(c.pipeline_stage = 'customer') AS customers,
         SUM(l.closed_reason IS NOT NULL) AS lost
    FROM customers c LEFT JOIN lead_details l ON l.customer_id = c.id
   WHERE c.created_at >= datetime('now', ?)
   GROUP BY l.${column}`;

function salesSentences(r) {
  const out = [];
  const q = r.quotes;
  if (q.decided >= 3) {
    out.push({ kind: q.win_rate >= 0.4 ? 'ok' : 'info', text: `You win ${pct(q.win_rate)} of the quotes that get an answer — ${q.accepted} of ${q.decided}${q.won_value ? `, ${dollars(q.won_value)} in all` : ''}.` });
  }
  const top = r.decline_reasons[0];
  if (top && top.count >= 2 && top.key !== 'other') {
    out.push({ kind: 'warn', text: `${top.label} is the most common reason quotes are declined (${top.count} of ${q.declined}). ${LOSS_KINDS.find((k) => k.key === top.key).advice}` });
  }
  if (q.open_waiting_long) {
    out.push({ kind: 'warn', text: `${q.open_waiting_long === 1 ? 'A quote has' : `${q.open_waiting_long} quotes have`} waited over two weeks for an answer — a call decides more of them than another email.` });
  }
  // Sources with enough leads to say anything; "most often" only with two to compare.
  const sources = r.by_source.filter((s) => s.leads >= 3 && s.key);
  const converting = sources.filter((s) => s.customers > 0).sort((a, b) => b.conversion - a.conversion);
  if (converting.length >= 2) {
    out.push({ kind: 'ok', text: `${converting[0].label} leads become customers most often: ${pct(converting[0].conversion)} (${converting[0].customers} of ${converting[0].leads}).` });
  } else if (converting.length === 1) {
    out.push({ kind: 'info', text: `${converting[0].label}: ${pct(converting[0].conversion)} of its leads became customers (${converting[0].customers} of ${converting[0].leads}).` });
  }
  for (const s of sources.filter((x) => x.leads >= 5 && x.customers === 0)) {
    out.push({ kind: 'info', text: `${s.label} brought ${s.leads} leads and no customer yet — worth a look at who they are.` });
  }
  const smp = r.samples;
  if (smp.with_outcome >= 3) {
    out.push({ kind: smp.positive / smp.with_outcome >= 0.5 ? 'ok' : 'info', text: `${pct(smp.positive / smp.with_outcome)} of samples with an outcome led to a spec approval or an order (${smp.positive} of ${smp.with_outcome}).` });
  }
  if (r.median_days_to_first_invoice) {
    out.push({ kind: 'info', text: `A new customer takes a median of ${r.median_days_to_first_invoice} days from first contact to first invoice.` });
  }
  return out;
}

function shapeInsights(span, { quotes, closed, samples, sources, segments, speed }, day) {
  const decided = quotes.filter((q) => q.outcome);
  const won = decided.filter((q) => q.outcome === 'accepted');
  const declined = decided.filter((q) => q.outcome === 'declined');
  const lost = decided.filter((q) => q.outcome !== 'accepted');
  const open = quotes.filter((q) => !q.outcome);
  const sum = (list) => Math.round(list.reduce((t, q) => t + (Number(q.amount) || 0), 0) * 100) / 100;
  const answered = decided.map((q) => daysBetween(q.issued_at, q.decided_at)).filter((d) => d >= 0);
  const rows = (list, labelOf) => list.map((s) => ({
    key: s.k || null, label: labelOf(s.k), leads: s.leads, sampled: s.sampled || 0, customers: s.customers || 0, lost: s.lost || 0,
    conversion: s.leads ? (s.customers || 0) / s.leads : null,
  })).sort((a, b) => b.leads - a.leads);
  const r = {
    days: span,
    quotes: {
      issued: quotes.length, decided: decided.length, accepted: won.length, declined: declined.length,
      expired: decided.length - won.length - declined.length, open: open.length,
      win_rate: decided.length ? won.length / decided.length : null,
      won_value: sum(won), lost_value: sum(lost), open_value: sum(open),
      open_waiting_long: open.filter((q) => daysBetween(q.issued_at, day) > 14).length,
      median_days_to_answer: median(answered),
    },
    decline_reasons: groupLosses(declined.map((q) => ({ reason: q.reason }))),
    not_fit_reasons: groupLosses(closed),
    samples: {
      with_outcome: samples.length,
      positive: samples.filter((s) => s.outcome === 'spec_approved' || s.outcome === 'trial_order').length,
      rejected: samples.filter((s) => s.outcome === 'rejected').length,
      no_response: samples.filter((s) => s.outcome === 'no_response').length,
      reasons: groupLosses(samples.filter((s) => s.outcome === 'rejected').map((s) => ({ kind: s.rejection_reason }))),
    },
    by_source: rows(sources, (k) => LEAD_SOURCES.find((x) => x.value === k)?.label || 'Not recorded'),
    by_segment: rows(segments, (k) => k || 'Not recorded').slice(0, 8),
    median_days_to_first_invoice: median(speed.map((s) => daysBetween(s.created_at, s.first_invoice)).filter((d) => d >= 0)),
  };
  r.insights = salesSentences(r);
  return r;
}

/** What turns into business over the last `days` (a year unless asked). */
export async function salesInsights(days = 365) {
  const span = Math.max(30, Math.min(1095, Number(days) || 365));
  const since = `-${span} days`;
  const [quotes, closed, samples, sources, segments, speed] = await Promise.all([
    all(
      `SELECT d.id, d.amount, d.issued_at, qo.outcome, qo.reason, qo.decided_at
         FROM documents d LEFT JOIN quote_outcomes qo ON qo.document_id = d.id
        WHERE d.doc_type = 'quote' AND d.status = 'issued' AND d.issued_at >= datetime('now', ?)`,
      since
    ),
    all(`SELECT closed_reason AS reason FROM lead_details WHERE closed_reason IS NOT NULL AND closed_at >= date('now', ?)`, since),
    all(`SELECT outcome, rejection_reason FROM samples WHERE outcome IS NOT NULL AND closed_at >= date('now', ?)`, since),
    all(SOURCE_ROWS_SQL('source'), since),
    all(`${SOURCE_ROWS_SQL('segment')} HAVING l.segment IS NOT NULL ORDER BY leads DESC LIMIT 8`, since),
    all(
      `SELECT c.created_at, MIN(i.issue_date) AS first_invoice FROM customers c JOIN invoices i ON i.customer_id = c.id AND i.status != 'void'
        WHERE c.created_at >= datetime('now', ?) GROUP BY c.id`,
      since
    ),
  ]);
  return shapeInsights(span, { quotes, closed, samples, sources, segments, speed }, today());
}
export const company = (id) => get(`${LIST_SQL} WHERE c.id = ?`, id);

export async function companyView(id) {
  const row = await company(id);
  if (!row) return null;
  const [contacts, activities, samples, quotes, invoices, attribution, adsReported] = await Promise.all([
    all('SELECT * FROM contacts WHERE customer_id = ? ORDER BY name', id),
    all(
      `SELECT a.*, u.full_name AS created_by_name FROM customer_activities a LEFT JOIN users u ON u.id = a.created_by
        WHERE a.customer_id = ? ORDER BY a.happened_at DESC, a.id DESC LIMIT 200`,
      id
    ),
    all(
      `SELECT s.id, s.sample_no, s.status, s.quantity_lb, s.created_at, s.outcome, m.name AS mineral_name
         FROM samples s JOIN minerals m ON m.id = s.mineral_id WHERE s.customer_id = ? ORDER BY s.id DESC`,
      id
    ),
    all(
      `SELECT d.id, d.doc_number, d.title, d.amount, d.status, d.issued_at, d.created_at,
              (SELECT c2.doc_number FROM documents c2 WHERE c2.source_document_id = d.id AND c2.status != 'void' LIMIT 1) AS converted_to_number
         FROM documents d WHERE d.doc_type = 'quote' AND d.linked_type = 'customer' AND d.linked_id = ? ORDER BY d.id DESC`,
      id
    ),
    all(
      `SELECT i.id, i.invoice_number, i.status, i.issue_date, i.due_date,
              ${INVOICE_TOTAL('i.id')} AS total,
              (SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = i.id) AS paid
         FROM invoices i WHERE i.customer_id = ? ORDER BY i.id DESC`,
      id
    ),
    get('SELECT * FROM lead_attribution WHERE customer_id = ?', id),
    all('SELECT milestone, status, note, value, converted_at, sent_at FROM ads_conversions WHERE customer_id = ? ORDER BY id', id),
  ]);
  const { score, band, reasons } = leadScore(row);
  return {
    ...row, score, score_band: band, score_reasons: reasons,
    contacts, activities, samples, quotes, invoices, attribution: attribution || null, ads_reported: adsReported,
  };
}

export async function upsertLead(customerId, f, userId) {
  const source = f.source == null || f.source === '' ? null : SOURCE_KEYS.includes(f.source) ? f.source : 'other';
  await run(
    `INSERT INTO lead_details (customer_id, source, segment, owner_id, ask, website, next_step, next_step_at, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (customer_id) DO UPDATE SET
       source = excluded.source, segment = excluded.segment, owner_id = excluded.owner_id, ask = excluded.ask,
       website = excluded.website, next_step = excluded.next_step, next_step_at = excluded.next_step_at,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    customerId, source, N(f.segment), N(f.owner_id), N(f.ask), N(f.website), N(f.next_step), N(f.next_step ? f.next_step_at : null), userId ?? null
  );
}

export async function addActivity(customerId, { kind, summary, happened_at }, userId) {
  const r = await run(
    'INSERT INTO customer_activities (customer_id, kind, summary, happened_at, created_by) VALUES (?, ?, ?, ?, ?)',
    customerId, ACTIVITY_KINDS.includes(kind) ? kind : 'note', summary, happened_at || today(), userId ?? null
  );
  return get('SELECT * FROM customer_activities WHERE id = ?', Number(r.lastInsertRowid));
}

export async function closeCompany(customerId, reason, userId) {
  await run(
    `INSERT INTO lead_details (customer_id, closed_reason, closed_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (customer_id) DO UPDATE SET closed_reason = excluded.closed_reason, closed_at = excluded.closed_at,
       next_step = NULL, next_step_at = NULL, updated_by = excluded.updated_by, updated_at = datetime('now')`,
    customerId, reason, today(), userId ?? null
  );
  await addActivity(customerId, { kind: 'system', summary: `Marked not a fit: ${reason}` }, userId);
}

export async function reopenCompany(customerId, userId) {
  await run(`UPDATE lead_details SET closed_reason = NULL, closed_at = NULL, updated_by = ?, updated_at = datetime('now') WHERE customer_id = ?`, userId ?? null, customerId);
  await addActivity(customerId, { kind: 'system', summary: 'Reopened' }, userId);
}

export async function inboundKey() {
  const row = await get(`SELECT value FROM settings WHERE key = 'inbound_key'`);
  if (row) return row.value;
  return rotateInboundKey(null);
}

// When the website last got a lead through, and how it proved itself ('vercel',
// 'vercel+key' or 'key') — Setup checks the form still reaches here. One query
// for both.
const NOTE_INBOUND_SQL = `
  INSERT INTO settings (key, value, updated_at) VALUES (?, datetime('now'), datetime('now')), (?, ?, datetime('now'))
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;
// And the first time it came in signed by Vercel: a key made before then may
// still be on Vercel, where any preview deployment could read it (Setup).
const NOTE_SIGNED_SQL = `
  INSERT INTO settings (key, value, updated_at) VALUES ('inbound_signed_since', datetime('now'), datetime('now'))
  ON CONFLICT (key) DO NOTHING`;
const signedVia = (via) => via === 'vercel' || via === 'vercel+key';

export async function noteInboundArrival(via = 'key') {
  await run(NOTE_INBOUND_SQL, 'inbound_last_at', 'inbound_last_via', via);
  if (signedVia(via)) await run(NOTE_SIGNED_SQL);
}

/**
 * The website's daily check came in (POST /api/inbound/check): it reaches
 * here, and nothing is made. Noted only when signed: the key alone could be
 * anyone's who read it on Vercel, and must not say how the website comes in.
 */
export async function noteInboundCheck(via) {
  if (!signedVia(via)) return;
  await run(NOTE_INBOUND_SQL, 'inbound_checked_at', 'inbound_checked_via', via);
  await run(NOTE_SIGNED_SQL);
}

export async function rotateInboundKey(userId) {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await run(
    `INSERT INTO settings (key, value, updated_by, updated_at) VALUES ('inbound_key', ?, ?, datetime('now'))
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    key, userId ?? null
  );
  return key;
}

const clean = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);

// ---- where a lead came from --------------------------------------------------
// The website sends its first-touch campaign tags, landing page and referrer,
// and the Google Ads click id, beside the form (aragocor-site api/leads.js).
const CLICK_ID_RE = /^[A-Za-z0-9_-]{10,256}$/;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

export function attributionFrom(p) {
  const a = {};
  for (const k of UTM_KEYS) a[k] = clean(p[k], 200);
  for (const k of ['gclid', 'gbraid', 'wbraid']) a[k] = CLICK_ID_RE.test(String(p[k] || '')) ? String(p[k]) : null;
  const clicked = a.gclid || a.gbraid || a.wbraid;
  const at = Date.parse(String(p.click_at || ''));
  a.click_at = clicked ? new Date(Number.isFinite(at) && at <= Date.now() + 60000 ? at : Date.now()).toISOString().slice(0, 19).replace('T', ' ') : null;
  const landing = clean(p.landing_page, 400);
  a.landing_page = landing && landing.startsWith('/') ? landing : null;
  const referrer = clean(p.referrer, 600);
  a.referrer = referrer && /^https?:\/\//i.test(referrer) ? referrer : null;
  return a;
}

// First touch kept as one set: the campaign tags are written only while the
// row has none, so one visit's source never sits beside another visit's
// campaign (WP-5). A newer ad click replaces an older one only when the
// caller says the enquiry is the company's own (its email matched): a
// visitor typing an existing customer's name must not become that
// customer's click.
const NO_UTM_YET = `lead_attribution.utm_source IS NULL AND lead_attribution.utm_medium IS NULL AND lead_attribution.utm_campaign IS NULL
       AND lead_attribution.utm_term IS NULL AND lead_attribution.utm_content IS NULL`;
const SAVE_ATTRIBUTION_SQL = `
  INSERT INTO lead_attribution (customer_id, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
                                gclid, gbraid, wbraid, click_at, landing_page, referrer)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (customer_id) DO UPDATE SET
    utm_source = CASE WHEN ${NO_UTM_YET} THEN excluded.utm_source ELSE lead_attribution.utm_source END,
    utm_medium = CASE WHEN ${NO_UTM_YET} THEN excluded.utm_medium ELSE lead_attribution.utm_medium END,
    utm_campaign = CASE WHEN ${NO_UTM_YET} THEN excluded.utm_campaign ELSE lead_attribution.utm_campaign END,
    utm_term = CASE WHEN ${NO_UTM_YET} THEN excluded.utm_term ELSE lead_attribution.utm_term END,
    utm_content = CASE WHEN ${NO_UTM_YET} THEN excluded.utm_content ELSE lead_attribution.utm_content END,
    landing_page = COALESCE(lead_attribution.landing_page, excluded.landing_page),
    referrer = COALESCE(lead_attribution.referrer, excluded.referrer),
    gclid = CASE WHEN ? = 1 AND excluded.click_at IS NOT NULL THEN excluded.gclid ELSE lead_attribution.gclid END,
    gbraid = CASE WHEN ? = 1 AND excluded.click_at IS NOT NULL THEN excluded.gbraid ELSE lead_attribution.gbraid END,
    wbraid = CASE WHEN ? = 1 AND excluded.click_at IS NOT NULL THEN excluded.wbraid ELSE lead_attribution.wbraid END,
    click_at = CASE WHEN ? = 1 AND excluded.click_at IS NOT NULL THEN excluded.click_at ELSE lead_attribution.click_at END,
    last_seen_at = datetime('now')`;

const attributionParams = (customerId, a, replaceClick) => [customerId, a.utm_source, a.utm_medium, a.utm_campaign, a.utm_term, a.utm_content,
  a.gclid, a.gbraid, a.wbraid, a.click_at, a.landing_page, a.referrer,
  replaceClick ? 1 : 0, replaceClick ? 1 : 0, replaceClick ? 1 : 0, replaceClick ? 1 : 0];

/** One line for the timeline: "Came from Google Ads — campaign …, searched “…”, landed on /…". */
export function describeAttribution(a) {
  if (!a) return null;
  const from = a.gclid || a.gbraid || a.wbraid ? 'Google Ads'
    : a.utm_source ? `${a.utm_source}${a.utm_medium ? ` / ${a.utm_medium}` : ''}` : null;
  const bits = [
    a.utm_campaign && `campaign ${a.utm_campaign}`,
    a.utm_term && `searched “${a.utm_term}”`,
    a.landing_page && `landed on ${a.landing_page}`,
  ].filter(Boolean);
  if (!from && !bits.length) return null;
  return `Came from ${from || 'the website'}${bits.length ? ` — ${bits.join(', ')}` : ''}`;
}

// A "company name" that is not one (WP-5): the form's placeholder answers.
const PLACEHOLDER_NAMES = /^(n\/?a|none|-{1,2}|self|individual|personal|home|private|test)$/i;
// The team hears about each enquiry, up to this many an hour; past it, one
// note that the website is busy, and the rest wait on Leads & customers.
const NOTIFY_PER_HOUR = 20;

// The same address and message have come in for this company within a day:
// the earlier timeline line carries both, whichever form it took.
async function isRepeat(customerId, email, message) {
  if (!message) return false;
  return !!(await get(
    `SELECT id FROM customer_activities WHERE customer_id = ? AND kind = 'form' AND created_at >= datetime('now', '-1 day')
       AND instr(summary, ?) > 0 AND (? IS NULL OR instr(summary, ?) > 0) LIMIT 1`,
    customerId, message, email, email
  ));
}

/**
 * An enquiry from the website form. Two people from Gmail are two companies,
 * named after themselves; an existing customer is matched by email before
 * name and never changed by what a visitor typed; every enquiry lands on the
 * timeline and sets a next step; the same message twice in a day tells the
 * team once.
 */
export async function inboundLead(payload, { sourceLabel = 'website' } = {}) {
  const p = payload || {};
  const given = clean(p.company || p.company_name || p.organization, 160);
  const name = given && !PLACEHOLDER_NAMES.test(given) && !FREE_MAIL.test(given) ? given : null;
  const person = clean(p.name || p.contact_name || p.full_name, 120);
  const emailRaw = clean(p.email, 160);
  const email = emailRaw ? emailRaw.toLowerCase() : null;
  const phone = clean(p.phone, 60);
  const message = clean(p.message || p.enquiry || p.comments, 4000);
  const segment = clean(p.segment || p.market || p.industry, 80);
  const website = clean(p.website || p.url, 200);
  const domain = email ? email.split('@')[1] || '' : '';
  // The name given; else the email's domain unless it is free mail; else the
  // person; as a last resort the address itself.
  const companyName = name || (domain && !FREE_MAIL.test(domain) ? domain : null) || person || email;
  if (!companyName) throw Object.assign(new Error('The form needs a company name, an email address or a person’s name'), { status: 400 });
  const attribution = attributionFrom(p);
  const clicked = !!attribution.click_at;
  const hasAttribution = Object.values(attribution).some(Boolean);

  // Who this is: the company whose email it is; the company of a contact whose
  // email it is; the company with exactly that name, only when a real name
  // was given. Never a name made from a free-mail domain.
  let row = null;
  let matchedByEmail = false;
  if (email) {
    row = await get('SELECT * FROM customers WHERE lower(email) = ?', email);
    if (!row) {
      const c = await get('SELECT customer_id FROM contacts WHERE lower(email) = ? ORDER BY id LIMIT 1', email);
      if (c) row = await get('SELECT * FROM customers WHERE id = ?', c.customer_id);
    }
    matchedByEmail = !!row;
  }
  if (!row && name) row = await get('SELECT * FROM customers WHERE lower(name) = lower(?)', name);
  // A name made up here can already be taken. The same company domain is the
  // same company (filed as unverified, since no address of theirs matched);
  // a person's name, or an address, that collides gets a unique one.
  let newName = companyName;
  if (!row) {
    const taken = await get('SELECT * FROM customers WHERE lower(name) = lower(?)', companyName);
    if (taken && !name && companyName === domain) row = taken;
    else if (taken) {
      newName = email && !companyName.includes(email) ? `${companyName} (${email})` : null;
      for (let n = 2; !newName || await get('SELECT id FROM customers WHERE lower(name) = lower(?)', newName); n++) newName = `${companyName} (${n})`;
    }
  }
  const created = !row;
  const stamp = today();
  const askLine = message ? `${stamp}: ${message}` : null;
  const line = [person && `${person}${email ? ` <${email}>` : ''}${phone ? `, ${phone}` : ''}`, segment && `Segment: ${segment}`, message, describeAttribution(attribution)]
    .filter(Boolean).join('\n') || 'Website form, no message';
  const activity = (kind, summary) => ({
    sql: 'INSERT INTO customer_activities (customer_id, kind, summary, happened_at, created_by) VALUES (?, ?, ?, ?, NULL)',
    params: [null, kind, summary, stamp], // customer_id filled in below
  });
  let reopened = false;
  let repeat = false;
  let summary = line;

  if (created) {
    const r = await run(
      `INSERT INTO customers (name, contact_name, email, phone, notes, pipeline_stage) VALUES (?, ?, ?, ?, NULL, 'prospect')`,
      newName, person, email, phone
    );
    row = await get('SELECT * FROM customers WHERE id = ?', Number(r.lastInsertRowid));
    const source = clicked ? 'ads' : SOURCE_KEYS.includes(sourceLabel) ? sourceLabel : 'website';
    const stmts = [{
      sql: `INSERT INTO lead_details (customer_id, source, segment, ask, website, next_step, next_step_at, updated_by, updated_at)
            VALUES (?, ?, ?, ?, ?, 'Reply to their enquiry', ?, NULL, datetime('now'))`,
      params: [row.id, source, N(segment), askLine, N(website), stamp],
    }];
    if (person) stmts.push({ sql: 'INSERT INTO contacts (customer_id, name, email, phone) VALUES (?, ?, ?, ?)', params: [row.id, person, email, phone] });
    if (hasAttribution) stmts.push({ sql: SAVE_ATTRIBUTION_SQL, params: attributionParams(row.id, attribution, true) });
    const a = activity('form', summary); a.params[0] = row.id;
    stmts.push(a);
    await batch(stmts);
  } else {
    // An existing company: nothing on its record changes from a public form.
    // The enquiry goes on the timeline, marked unverified, the message joins
    // the ask, and a next step is set unless an earlier one is already due.
    const lead = await get('SELECT * FROM lead_details WHERE customer_id = ?', row.id);
    reopened = !!lead?.closed_reason;
    const earlierDue = !!(lead?.next_step && lead.next_step_at && lead.next_step_at <= stamp);
    const replaced = lead?.next_step && !earlierDue ? `Replaces the next step "${lead.next_step}"${lead.next_step_at ? ` (${lead.next_step_at})` : ''}.` : null;
    summary = ['From the website form, unverified:', given && given !== row.name && `Company given: ${given}`, website && `Website: ${website}`, line, replaced]
      .filter(Boolean).join('\n');
    // The same message from the same address within a day: on the timeline
    // again, but not in the ask twice.
    repeat = await isRepeat(row.id, email, message);
    const stmts = [];
    if (lead) {
      const add = repeat ? null : askLine;
      stmts.push({
        sql: `UPDATE lead_details SET
                ask = CASE WHEN ? IS NULL THEN ask WHEN ask IS NULL OR ask = '' THEN ? ELSE ask || char(10) || ? END,
                next_step = CASE WHEN ? = 1 THEN next_step ELSE 'Reply to their enquiry' END,
                next_step_at = CASE WHEN ? = 1 THEN next_step_at ELSE ? END,
                source = COALESCE(source, ?),
                closed_reason = NULL, closed_at = NULL, updated_at = datetime('now')
              WHERE customer_id = ?`,
        params: [add, add, add, earlierDue ? 1 : 0, earlierDue ? 1 : 0, stamp, clicked ? 'ads' : 'website', row.id],
      });
    } else {
      stmts.push({
        sql: `INSERT INTO lead_details (customer_id, source, segment, ask, website, next_step, next_step_at, updated_by, updated_at)
              VALUES (?, ?, ?, ?, ?, 'Reply to their enquiry', ?, NULL, datetime('now'))`,
        params: [row.id, clicked ? 'ads' : 'website', N(segment), askLine, N(website), stamp],
      });
    }
    // The click and the campaign tags are the company's only when the
    // enquiry came from one of its own addresses.
    if (matchedByEmail && hasAttribution) stmts.push({ sql: SAVE_ATTRIBUTION_SQL, params: attributionParams(row.id, attribution, true) });
    if (reopened) { const re = activity('system', 'Reopened: wrote in again'); re.params[0] = row.id; stmts.push(re); }
    const a = activity('form', summary); a.params[0] = row.id;
    stmts.push(a);
    await batch(stmts);
  }

  // The team: once per message a day, and up to NOTIFY_PER_HOUR an hour.
  if (!repeat) {
    const hour = await get(
      `SELECT SUM(ref_type = 'customer') AS leads, SUM(ref_type IS NULL) AS summaries FROM notifications WHERE event = 'lead.new' AND created_at >= datetime('now', '-1 hour')`
    );
    if ((hour?.leads || 0) < NOTIFY_PER_HOUR) {
      await notify.notify('lead.new', {
        ref: { type: 'customer', id: row.id },
        subject: created ? `New lead from the website: ${companyName}` : `${row.name} wrote in through the website form again`,
        body: `${person || 'Someone'}${email ? ` (${email})` : ''} at ${created ? companyName : row.name} sent the website form.${created ? '' : ' Not verified: the record was not changed.'}${segment ? `\nSegment: ${segment}` : ''}${message ? `\n\n"${message}"` : ''}\n\nOpen it: ${notify.link(`/customers?open=${row.id}`)}`,
      });
    } else if (!(hour?.summaries > 0)) {
      await notify.notify('lead.new', {
        subject: 'The website is busy: more enquiries than usual',
        body: `${NOTIFY_PER_HOUR} website enquiries in the last hour were sent one by one; the rest of this hour's are only on Leads & customers, each with a next step. The hourly job will say how many.\n\nOpen them: ${notify.link('/customers')}`,
      });
    }
  }
  return { customer: await company(row.id), created };
}

/**
 * Once an hour (morning.js): in a busy hour, how many enquiries came in past
 * the cap, so the note above gets its number ("N more website enquiries in
 * the last hour"). Two queries; nothing when the hour was quiet.
 */
export async function enquiriesPastCap() {
  const busy = await get(`SELECT id FROM notifications WHERE event = 'lead.new' AND ref_type IS NULL AND subject LIKE 'The website is busy%' AND created_at >= datetime('now', '-1 hour')`);
  if (!busy) return 0;
  // Only what has not been counted yet: from the last count this hour, else
  // from an hour ago.
  const last = await get(`SELECT MAX(created_at) AS at FROM notifications WHERE event = 'lead.new' AND ref_type IS NULL AND subject LIKE '% more website %' AND created_at >= datetime('now', '-1 hour')`);
  const n = (await get(
    `SELECT COUNT(*) AS c FROM customer_activities a
      WHERE a.kind = 'form' AND a.created_at >= COALESCE(?, datetime('now', '-1 hour')) AND a.created_at > COALESCE(?, '')
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.event = 'lead.new' AND n.ref_type = 'customer' AND n.ref_id = a.customer_id AND n.created_at >= a.created_at)`,
    last?.at ?? null, last?.at ?? null
  )).c;
  if (n > 0) {
    await notify.notify('lead.new', {
      subject: `${n} more website enquir${n === 1 ? 'y' : 'ies'} in the last hour`,
      body: `${n} more website enquir${n === 1 ? 'y' : 'ies'} in the last hour, past the ${NOTIFY_PER_HOUR} sent one by one. Each is on Leads & customers with a next step.\n\nOpen them: ${notify.link('/customers')}`,
    });
  }
  return n;
}
