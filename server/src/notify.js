// Notifications — the system's way of talking to the team.
//
// Nothing waits for an approval vote. When something happens that someone
// asked to hear about — a sample request, a quote sent or accepted, spend over
// the agreed figure, a domain about to lapse — the people who ticked that
// event on Settings → Notify get an email, and the dashboard's Needs you shows
// it too. Mail goes out through Resend (https://resend.com) once a key is set —
// pasted on Settings → Notify, or RESEND_API_KEY on the server (keys.js);
// without one, every notification is still written to the log with status
// 'logged', so the flow can be watched before a mail account exists.
//
// The same module exists for the Worker (worker/src/notify.js); keep the
// EVENTS list and the wording the same in both.
const { get, all, run } = require('./db');
const { today, addDays } = require('./validate');
const keys = require('./keys');

// Every event the system can raise, in the order Settings → Notify lists them.
// `default` is ticked for a new recipient.
const EVENTS = [
  { key: 'lead.new', group: 'Leads', label: 'A new lead arrives', hint: 'A website form, or someone adding a company after a call or a show', default: true },
  { key: 'sample.requested', group: 'Samples', label: 'A sample is requested', default: true },
  { key: 'sample.waiting', group: 'Samples', label: 'A sample request has waited over a day', default: true },
  { key: 'quote.sent', group: 'Quotes', label: 'A quote is sent', default: true },
  { key: 'quote.accepted', group: 'Quotes', label: 'A quote is accepted', default: true },
  { key: 'quote.declined', group: 'Quotes', label: 'A quote is declined', default: true },
  { key: 'quote.unanswered', group: 'Quotes', label: 'A quote has had no answer for a week', default: true },
  { key: 'spend.over', group: 'Spend', label: 'Spend is logged over the review figure', hint: 'The figure is set below', default: true },
  { key: 'ads.over_budget', group: 'Spend', label: 'Google Ads spend passes what was budgeted for the month', default: true },
  { key: 'invoice.overdue', group: 'Money in', label: 'An invoice goes past its due date', default: false },
  { key: 'domain.expiring', group: 'Website', label: 'A domain is about to lapse, or has', default: true },
];
const EVENT_KEYS = EVENTS.map((e) => e.key);

// ---- settings -----------------------------------------------------------------
// The sender has to be at a domain verified in Resend — the website sends from
// aragocorminerals.com through the same account.
const SETTING_DEFAULTS = { spend_review_amount: '2500', notify_from: 'AragoCor System <system@aragocorminerals.com>' };

function setting(key) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : SETTING_DEFAULTS[key];
}

function setSetting(key, value, userId) {
  run(
    `INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    key, String(value), userId ?? null
  );
}

const spendReviewAmount = () => Number(setting('spend_review_amount')) || 0;

// ---- recipients ---------------------------------------------------------------
const parseEvents = (text) => {
  try {
    const list = JSON.parse(text || '[]');
    return Array.isArray(list) ? list.filter((k) => EVENT_KEYS.includes(k)) : [];
  } catch {
    return [];
  }
};

const withEvents = (r) => (r ? { ...r, events: parseEvents(r.events) } : r);

function recipients() {
  return all('SELECT * FROM notify_recipients ORDER BY name').map(withEvents);
}

function recipientsFor(event) {
  return recipients().filter((r) => r.active && r.events.includes(event));
}

// ---- sending ------------------------------------------------------------------
const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
const link = (path) => (appUrl() ? `${appUrl()}${path}` : path);

// Resend's REST API: one POST per notification, every recipient on it.
async function sendMail({ to, subject, text }) {
  const key = keys.keyValue('resend_api_key');
  if (!key) return { status: 'logged' };
  const from = process.env.NOTIFY_FROM || setting('notify_from');
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, text }),
    });
    if (!res.ok) return { status: 'failed', error: `Mail service answered ${res.status}: ${(await res.text()).slice(0, 300)}` };
    return { status: 'sent' };
  } catch (err) {
    return { status: 'failed', error: err.message };
  }
}

/** What Settings → Notify shows about mail — never the key itself. */
function mailStatus() {
  return {
    mail_configured: !!keys.keyValue('resend_api_key'),
    mail_source: keys.keySource('resend_api_key'),
    notify_from: process.env.NOTIFY_FROM || setting('notify_from'),
    notify_from_fixed: !!process.env.NOTIFY_FROM,
  };
}

/**
 * Raise an event. Writes the log row and mails whoever ticked the event.
 * Never throws: a mail problem must not fail the request that raised it.
 * `ref` = { type, id } names the record; with `once: true` an event already
 * raised for that record is not raised again (the sweep relies on this).
 * `to` overrides the recipient list (the test send).
 */
async function notify(event, { subject, body, ref, once = false, to: toOverride } = {}) {
  if (!EVENT_KEYS.includes(event)) throw new Error(`Unknown notification event ${event}`);
  try {
    if (once && ref && get('SELECT id FROM notifications WHERE event = ? AND ref_type = ? AND ref_id = ?', event, ref.type, ref.id)) {
      return null;
    }
    const to = toOverride || recipientsFor(event).map((r) => r.email);
    const fullBody = `${body}\n\n— AragoCor internal system${appUrl() ? ` · ${appUrl()}` : ''}`;
    const result = to.length ? await sendMail({ to, subject, text: fullBody }) : { status: 'nobody' };
    const r = run(
      `INSERT INTO notifications (event, subject, body, to_emails, status, error, ref_type, ref_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      event, subject, body, JSON.stringify(to), result.status, result.error ?? null, ref?.type ?? null, ref?.id ?? null
    );
    return get('SELECT * FROM notifications WHERE id = ?', Number(r.lastInsertRowid));
  } catch (err) {
    console.error(`notify(${event}) failed:`, err);
    return null;
  }
}

// Fire-and-forget from a request handler: the response does not wait for mail.
const raise = (event, opts) => { notify(event, opts); };

// ---- the sweep ----------------------------------------------------------------
// Things that become true with time rather than with a click: a request left
// waiting, a quote with no answer, a domain running out. Runs on boot and every
// few hours (index.js), and on demand from Settings → Notify. Each thing is
// raised once, by its record.
async function sweep(nowMs = Date.now()) {
  const raised = [];
  const todayISO = today();

  // Sample requests waiting over a day.
  const waiting = all(
    `SELECT s.id, s.sample_no, s.quantity_lb, s.created_at, c.name AS customer, m.name AS mineral
       FROM samples s JOIN customers c ON c.id = s.customer_id JOIN minerals m ON m.id = s.mineral_id
      WHERE s.status = 'requested'`
  ).filter((s) => nowMs - Date.parse(String(s.created_at).replace(' ', 'T') + 'Z') >= 24 * 3600000);
  for (const s of waiting) {
    const n = await notify('sample.waiting', {
      once: true, ref: { type: 'sample', id: s.id },
      subject: `Sample request waiting: ${s.customer}, ${s.quantity_lb} lb ${s.mineral}`,
      body: `${s.sample_no} for ${s.customer} was requested ${s.created_at.slice(0, 10)} and nobody has approved or declined it.\n\nOpen it: ${link('/samples?status=requested')}`,
    });
    if (n) raised.push(n);
  }

  // Quotes sent a week ago with no answer recorded.
  const quotes = all(
    `SELECT d.id, d.doc_number, d.title, d.amount, d.issued_at
       FROM documents d
      WHERE d.doc_type = 'quote' AND d.status = 'issued'
        AND NOT EXISTS (SELECT 1 FROM documents c WHERE c.source_document_id = d.id AND c.status != 'void')
        AND NOT EXISTS (SELECT 1 FROM quote_outcomes qo WHERE qo.document_id = d.id)
        AND d.issued_at <= datetime('now', '-7 days')`
  );
  for (const q of quotes) {
    const n = await notify('quote.unanswered', {
      once: true, ref: { type: 'document', id: q.id },
      subject: `No answer yet on quote ${q.doc_number}`,
      body: `${q.title} (${q.doc_number}) went out ${String(q.issued_at).slice(0, 10)} and has had no answer for a week. Worth a call.\n\nOpen it: ${link('/documents?type=quote')}`,
    });
    if (n) raised.push(n);
  }

  // Invoices past due.
  const overdue = all(
    `SELECT i.id, i.invoice_number, i.due_date, c.name AS customer,
            (SELECT IFNULL(SUM(quantity * unit_price), 0) FROM invoice_items WHERE invoice_id = i.id)
              - (SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = i.id) AS owed
       FROM invoices i JOIN customers c ON c.id = i.customer_id
      WHERE i.status IN ('unpaid', 'partial') AND i.due_date IS NOT NULL AND i.due_date < ?`,
    todayISO
  );
  for (const i of overdue) {
    const n = await notify('invoice.overdue', {
      once: true, ref: { type: 'invoice', id: i.id },
      subject: `Invoice ${i.invoice_number} is past due — ${i.customer}`,
      body: `${i.customer} owes $${Number(i.owed).toFixed(2)} on ${i.invoice_number}, which was due ${i.due_date}.\n\nOpen it: ${link('/invoices')}`,
    });
    if (n) raised.push(n);
  }

  // Domains: expired, past an auto-renew date, or due inside 30 days without
  // auto-renew — the same rule the Domains & links page shows.
  const domains = all('SELECT id, domain, expires_on, auto_renew, registrar FROM domains WHERE expires_on IS NOT NULL');
  for (const d of domains) {
    let why = null;
    if (d.expires_on < todayISO) why = d.auto_renew ? `passed its auto-renew date (${d.expires_on}) — confirm it renewed at ${d.registrar || 'the registrar'} and record the new date` : `expired on ${d.expires_on}`;
    else if (!d.auto_renew && d.expires_on <= addDays(todayISO, 30)) why = `expires ${d.expires_on} and will not renew by itself`;
    if (!why) continue;
    const n = await notify('domain.expiring', {
      once: true, ref: { type: 'domain', id: d.id },
      subject: `Domain ${d.domain} needs attention`,
      body: `${d.domain} ${why}. A lapsed domain takes the website and its mail down with it.\n\nOpen it: ${link('/locker')}`,
    });
    if (n) raised.push(n);
  }

  return raised;
}

module.exports = {
  EVENTS, EVENT_KEYS, SETTING_DEFAULTS,
  setting, setSetting, spendReviewAmount, mailStatus,
  recipients, recipientsFor, parseEvents,
  notify, raise, sweep, link,
};
