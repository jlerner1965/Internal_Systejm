// Leads — the Worker port of server/src/leads.js. Same lists and wording;
// D1 calls are async.
import { get, all, run, N } from './db.js';
import { today } from './validate.js';
import * as notify from './notify.js';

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
         (SELECT MAX(a.happened_at) FROM customer_activities a WHERE a.customer_id = c.id) AS last_activity_at
    FROM customers c
    LEFT JOIN lead_details l ON l.customer_id = c.id
    LEFT JOIN users u ON u.id = l.owner_id`;

export const listCompanies = () => all(`${LIST_SQL} ORDER BY c.name COLLATE NOCASE`);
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
              (SELECT IFNULL(SUM(quantity * unit_price), 0) FROM invoice_items WHERE invoice_id = i.id) AS total,
              (SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = i.id) AS paid
         FROM invoices i WHERE i.customer_id = ? ORDER BY i.id DESC`,
      id
    ),
    get('SELECT * FROM lead_attribution WHERE customer_id = ?', id),
    all('SELECT milestone, status, note, value, converted_at, sent_at FROM ads_conversions WHERE customer_id = ? ORDER BY id', id),
  ]);
  return { ...row, contacts, activities, samples, quotes, invoices, attribution: attribution || null, ads_reported: adsReported };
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

// First touch kept; the newest ad click replaces an older one.
const SAVE_ATTRIBUTION_SQL = `
  INSERT INTO lead_attribution (customer_id, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
                                gclid, gbraid, wbraid, click_at, landing_page, referrer)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (customer_id) DO UPDATE SET
    utm_source = COALESCE(lead_attribution.utm_source, excluded.utm_source),
    utm_medium = COALESCE(lead_attribution.utm_medium, excluded.utm_medium),
    utm_campaign = COALESCE(lead_attribution.utm_campaign, excluded.utm_campaign),
    utm_term = COALESCE(lead_attribution.utm_term, excluded.utm_term),
    utm_content = COALESCE(lead_attribution.utm_content, excluded.utm_content),
    landing_page = COALESCE(lead_attribution.landing_page, excluded.landing_page),
    referrer = COALESCE(lead_attribution.referrer, excluded.referrer),
    gclid = CASE WHEN excluded.click_at IS NOT NULL THEN excluded.gclid ELSE lead_attribution.gclid END,
    gbraid = CASE WHEN excluded.click_at IS NOT NULL THEN excluded.gbraid ELSE lead_attribution.gbraid END,
    wbraid = CASE WHEN excluded.click_at IS NOT NULL THEN excluded.wbraid ELSE lead_attribution.wbraid END,
    click_at = COALESCE(excluded.click_at, lead_attribution.click_at),
    last_seen_at = datetime('now')`;

const attributionParams = (customerId, a) => [customerId, a.utm_source, a.utm_medium, a.utm_campaign, a.utm_term, a.utm_content,
  a.gclid, a.gbraid, a.wbraid, a.click_at, a.landing_page, a.referrer];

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

export async function inboundLead(payload, { sourceLabel = 'website' } = {}) {
  const p = payload || {};
  const name = clean(p.company || p.company_name || p.organization, 160);
  const person = clean(p.name || p.contact_name || p.full_name, 120);
  const email = clean(p.email, 160);
  const phone = clean(p.phone, 60);
  const message = clean(p.message || p.enquiry || p.comments, 4000);
  const segment = clean(p.segment || p.market || p.industry, 80);
  const website = clean(p.website || p.url, 200);
  const companyName = name || (email ? email.split('@')[1] : null) || person;
  if (!companyName) throw Object.assign(new Error('The form needs a company name, an email address or a person’s name'), { status: 400 });
  const attribution = attributionFrom(p);

  let row = await get('SELECT * FROM customers WHERE lower(name) = lower(?)', companyName);
  if (!row && email) row = await get('SELECT * FROM customers WHERE lower(email) = lower(?)', email);
  const created = !row;
  if (created) {
    const r = await run(
      `INSERT INTO customers (name, contact_name, email, phone, notes, pipeline_stage) VALUES (?, ?, ?, ?, NULL, 'prospect')`,
      companyName, person, email, phone
    );
    row = await get('SELECT * FROM customers WHERE id = ?', Number(r.lastInsertRowid));
    const source = attribution.click_at ? 'ads' : SOURCE_KEYS.includes(sourceLabel) ? sourceLabel : 'website';
    await upsertLead(row.id, { source, segment, ask: message, website, next_step: 'Reply to their enquiry', next_step_at: today() }, null);
  } else {
    await run(
      'UPDATE customers SET contact_name = IFNULL(contact_name, ?), email = IFNULL(email, ?), phone = IFNULL(phone, ?) WHERE id = ?',
      person, email, phone, row.id
    );
    if (!(await get('SELECT customer_id FROM lead_details WHERE customer_id = ?', row.id))) {
      await upsertLead(row.id, { source: 'website', segment, ask: message, website }, null);
    }
  }
  if (Object.values(attribution).some(Boolean)) await run(SAVE_ATTRIBUTION_SQL, ...attributionParams(row.id, attribution));
  if (person && !(await get('SELECT id FROM contacts WHERE customer_id = ? AND lower(name) = lower(?)', row.id, person))) {
    await run('INSERT INTO contacts (customer_id, name, email, phone) VALUES (?, ?, ?, ?)', row.id, person, email, phone);
  }
  await addActivity(row.id, {
    kind: 'form',
    summary: [person && `${person}${email ? ` <${email}>` : ''}${phone ? `, ${phone}` : ''}`, segment && `Segment: ${segment}`, message, describeAttribution(attribution)]
      .filter(Boolean).join('\n') || 'Website form, no message',
  }, null);

  await notify.notify('lead.new', {
    ref: { type: 'customer', id: row.id },
    subject: created ? `New lead from the website: ${companyName}` : `${companyName} filled in the website form again`,
    body: `${person || 'Someone'}${email ? ` (${email})` : ''} at ${companyName} sent the website form.${segment ? `\nSegment: ${segment}` : ''}${message ? `\n\n"${message}"` : ''}\n\nOpen it: ${notify.link(`/customers?open=${row.id}`)}`,
  });
  return { customer: await company(row.id), created };
}
