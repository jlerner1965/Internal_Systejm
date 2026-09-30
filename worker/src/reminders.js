// Reminders that something expected has not happened (James approved these on
// 30 Sep 2026, from the outside review):
//
// - A website enquiry nobody has answered. One business day after it came in
//   with no call, email, meeting or note logged on the company since (and
//   nothing else done on it by a person), its owner is reminded; after two,
//   the managers are too. A lead nobody owns goes to the managers at the
//   first step.
// - A shipped sample whose feedback is past the date it was expected: the
//   person who asked for the sample is reminded, once for each date set.
//
// Each reminder goes out once (reminders_sent), to the inbox and by email, and
// only in California's working hours (8am to 6pm, Monday to Friday), so none
// lands at 2am; one due overnight goes at 8am. Hourly, with the other jobs
// (morning.js), in a handful of queries.
import { all, run } from './db.js';
import { deliver } from './hub.js';
import { businessClock, businessDaysAfter, businessDate, today } from './validate.js';

const MAX_PER_RUN = 4;
const WINDOW_DAYS = 14;

const ENQUIRIES_SQL = `
  SELECT a.id, a.customer_id, a.created_at, c.name, o.id AS owner_id, o.full_name AS owner_name,
         (SELECT group_concat(r.stage) FROM reminders_sent r WHERE r.kind = 'enquiry' AND r.ref_id = a.id) AS sent
    FROM customer_activities a
    JOIN customers c ON c.id = a.customer_id
    LEFT JOIN lead_details l ON l.customer_id = a.customer_id
    LEFT JOIN users o ON o.id = l.owner_id AND o.active = 1
   WHERE a.kind = 'form' AND a.created_at >= datetime('now', '-${WINDOW_DAYS} days')
     AND l.closed_reason IS NULL
     AND a.id = (SELECT MAX(f.id) FROM customer_activities f WHERE f.customer_id = a.customer_id AND f.kind = 'form')
     AND NOT EXISTS (SELECT 1 FROM customer_activities b WHERE b.customer_id = a.customer_id AND b.id > a.id
                      AND (b.kind IN ('call','email','meeting','note') OR (b.kind = 'system' AND b.created_by IS NOT NULL)))
     AND (SELECT COUNT(*) FROM reminders_sent r WHERE r.kind = 'enquiry' AND r.ref_id = a.id AND r.stage = 'managers') = 0
   ORDER BY a.id LIMIT 40`;

const FEEDBACK_SQL = `
  SELECT s.id, s.sample_no, s.feedback_due_at, s.delivered_at, s.created_by, c.name AS customer
    FROM samples s JOIN customers c ON c.id = s.customer_id
   WHERE s.status = 'shipped' AND s.feedback_due_at IS NOT NULL AND s.feedback_due_at < ?
     AND NOT EXISTS (SELECT 1 FROM reminders_sent r WHERE r.kind = 'sample_feedback' AND r.ref_id = s.id AND r.stage = s.feedback_due_at)
   ORDER BY s.feedback_due_at, s.id LIMIT ${MAX_PER_RUN}`;

const MANAGERS_SQL = `SELECT id FROM users WHERE active = 1 AND role IN ('manager', 'admin')`;
const SENT_SQL = `
  INSERT INTO reminders_sent (kind, ref_id, stage)
  SELECT json_extract(value, '$.kind'), json_extract(value, '$.ref_id'), json_extract(value, '$.stage') FROM json_each(?)
   WHERE true ON CONFLICT (kind, ref_id, stage) DO NOTHING`;

const stamp = (ts) => Date.parse(`${String(ts).replace(' ', 'T')}Z`);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "2026-09-30" → "30 Sep", as the app writes dates.
const fmtDay = (ymd) => {
  const [, m, d] = String(ymd).slice(0, 10).split('-').map(Number);
  return m && d ? `${d} ${MONTHS[m - 1]}` : String(ymd);
};
const firstName = (name) => String(name || '').split(/\s+/)[0];

/** Whether it is California's working day and hours: reminders wait for them. */
export function workingHours(ms = Date.now()) {
  const { weekday, hour } = businessClock(ms);
  return weekday >= 1 && weekday <= 5 && hour >= 8 && hour < 18;
}

/** Which step an unanswered enquiry is due, now: 'owner', 'managers' or null. */
export function enquiryStage(e, nowMs = Date.now()) {
  const sent = String(e.sent || '').split(',');
  const at = stamp(e.created_at);
  if (!Number.isFinite(at)) return null;
  if (nowMs >= businessDaysAfter(at, 2) && !sent.includes('managers')) return 'managers';
  if (nowMs >= businessDaysAfter(at, 1) && !sent.includes('owner') && !sent.includes('managers')) return e.owner_id ? 'owner' : 'managers';
  return null;
}

export async function reminders(nowMs = Date.now()) {
  if (!workingHours(nowMs)) return 'outside working hours';
  const [enquiries, late] = await Promise.all([all(ENQUIRIES_SQL), all(FEEDBACK_SQL, today())]);
  const due = enquiries.map((e) => ({ e, stage: enquiryStage(e, nowMs) })).filter((d) => d.stage).slice(0, MAX_PER_RUN);
  const lateOnes = late.slice(0, Math.max(0, MAX_PER_RUN - due.length));
  if (!due.length && !lateOnes.length) return 'nothing due';
  const managers = due.some((d) => d.stage === 'managers') || lateOnes.some((s) => !s.created_by)
    ? (await all(MANAGERS_SQL)).map((u) => u.id) : [];
  const sent = [];
  for (const { e, stage } of due) {
    const came = fmtDay(businessDate(e.created_at));
    const link = `/customers?open=${e.customer_id}`;
    if (stage === 'owner') {
      await deliver(e.owner_id, {
        kind: 'lead', title: `Enquiry not answered: ${e.name}`, link, entity_type: 'customer', entity_id: e.customer_id,
        body: `${e.name} sent an enquiry from the website on ${came}, and no call, email or note has been logged since. A reply today keeps it warm; after two business days the managers are told.`,
      }, { mail: true });
    } else {
      await deliver([...managers, e.owner_id], {
        kind: 'lead', title: `Enquiry waiting two business days: ${e.name}`, link, entity_type: 'customer', entity_id: e.customer_id,
        body: `${e.name} sent an enquiry from the website on ${came}, and nobody has logged a call, email or note since. ${e.owner_id ? `${firstName(e.owner_name) || 'Its owner'} owns it.` : 'Nobody owns it yet: give it an owner.'}`,
      }, { mail: true });
    }
    sent.push({ kind: 'enquiry', ref_id: e.id, stage });
  }
  for (const s of lateOnes) {
    await deliver(s.created_by || managers, {
      kind: 'event', title: `Sample feedback late: ${s.customer} (${s.sample_no})`, link: `/samples?open=${s.id}`, entity_type: 'sample', entity_id: s.id,
      body: `Feedback on ${s.sample_no} was expected by ${fmtDay(s.feedback_due_at)}${s.delivered_at ? ` (delivered ${fmtDay(s.delivered_at)})` : ''}. Ask ${s.customer} how the sample did, log it as a follow-up, and close the sample with its outcome when you have it; or set a new date.`,
    }, { mail: true });
    sent.push({ kind: 'sample_feedback', ref_id: s.id, stage: s.feedback_due_at });
  }
  await run(SENT_SQL, JSON.stringify(sent));
  return `${sent.length} reminder${sent.length === 1 ? '' : 's'} sent`;
}
