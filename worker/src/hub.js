// The team hub — the Worker port of server/src/hub.js: the people, @mentions,
// each person's inbox, where every kind of record lives, the morning digest.
// Same SQL; the D1 calls are async. Fan-out is one statement however many
// people it reaches (json_each), since D1 counts every statement against 50
// per request on the Free plan.
import { get, all, run, batch } from './db.js';
import * as notify from './notify.js';
import { today, addDays, businessDate } from './validate.js';

/* ------------------------------------------------------------- the people */

const PERSON_COLUMNS = `u.id, u.username, u.full_name, u.role, u.active, p.email, p.phone, p.title,
  COALESCE(p.email_mentions, 1) AS email_mentions, COALESCE(p.digest, 1) AS digest`;

export const people = () => all(`SELECT ${PERSON_COLUMNS} FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.active = 1 ORDER BY u.full_name`);
export const person = (id) => get(`SELECT ${PERSON_COLUMNS} FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.id = ?`, id);

const firstName = (p) => String(p.full_name || '').split(/\s+/)[0].toLowerCase();

/** Who a piece of text mentions: @username, or @Firstname where only one person has it. */
export function mentionedIn(text, list) {
  const byHandle = new Map(list.map((p) => [String(p.username).toLowerCase(), p]));
  const firsts = new Map();
  for (const p of list) firsts.set(firstName(p), (firsts.get(firstName(p)) || 0) + 1);
  for (const p of list) {
    const f = firstName(p);
    if (f && firsts.get(f) === 1 && !byHandle.has(f)) byHandle.set(f, p);
  }
  const ids = new Set();
  for (const m of String(text || '').matchAll(/(^|[^\w@.])@([A-Za-z][\w.-]{0,31})/g)) {
    const p = byHandle.get(m[2].replace(/[.-]+$/, '').toLowerCase());
    if (p) ids.add(p.id);
  }
  return [...ids];
}

export async function saveProfile(userId, f) {
  await run(
    `INSERT INTO user_profiles (user_id, email, phone, title, email_mentions, digest, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT (user_id) DO UPDATE SET email = excluded.email, phone = excluded.phone, title = excluded.title,
       email_mentions = excluded.email_mentions, digest = excluded.digest, updated_at = excluded.updated_at`,
    userId, f.email || null, f.phone || null, f.title || null, f.email_mentions === false ? 0 : 1, f.digest === false ? 0 : 1
  );
  return person(userId);
}

/* ------------------------------------------------------------ the records */

export const RECORDS = {
  customer: {
    sql: 'SELECT name AS label FROM customers WHERE id = ?', link: (id) => `/customers?open=${id}`,
    owners: 'SELECT owner_id AS id FROM lead_details WHERE customer_id = ?',
  },
  sample: {
    sql: 'SELECT sample_no AS label FROM samples WHERE id = ?', link: (id) => `/samples?open=${id}`,
    owners: `SELECT created_by AS id FROM samples WHERE id = ?1 UNION SELECT l.owner_id FROM samples s JOIN lead_details l ON l.customer_id = s.customer_id WHERE s.id = ?1`,
  },
  document: {
    sql: 'SELECT COALESCE(doc_number, title) AS label, doc_type FROM documents WHERE id = ?',
    link: (id, row) => (row && row.doc_type === 'quote' ? `/quotes?open=${id}` : `/documents?open=${id}`),
    owners: `SELECT created_by AS id FROM documents WHERE id = ?1 UNION SELECT l.owner_id FROM documents d JOIN lead_details l ON d.linked_type = 'customer' AND l.customer_id = d.linked_id WHERE d.id = ?1`,
  },
  invoice: {
    sql: 'SELECT invoice_number AS label FROM invoices WHERE id = ?', link: (id) => `/invoices?open=${id}`,
    owners: 'SELECT created_by AS id FROM invoices WHERE id = ?',
  },
  expense: {
    sql: `SELECT expense_number || COALESCE(' — ' || vendor, '') AS label FROM expenses WHERE id = ?`, link: (id) => `/expenses?open=${id}`,
    owners: 'SELECT submitted_by AS id FROM expenses WHERE id = ?',
  },
  campaign: { sql: 'SELECT name AS label FROM ad_campaigns WHERE id = ?', link: (id) => `/marketing/ads?campaign=${id}` },
  task: {
    sql: 'SELECT title AS label FROM tasks WHERE id = ?', link: (id) => `/tasks?open=${id}`,
    owners: 'SELECT assignee_id AS id FROM tasks WHERE id = ?1 UNION SELECT created_by FROM tasks WHERE id = ?1',
  },
  post: {
    sql: `SELECT 'a team post' AS label FROM comments WHERE id = ? AND entity_type = 'team'`, link: (id) => `/team?post=${id}`,
    owners: `SELECT author_id AS id FROM comments WHERE id = ? AND entity_type = 'team'`,
  },
  team: { link: () => '/team' },
};

/** { label, link } for a record, or null when there is no such record. */
export async function recordRef(type, id) {
  const r = RECORDS[type];
  if (!r) return null;
  if (type === 'team') return Number(id) === 0 ? { label: 'the team board', link: r.link() } : null;
  const row = await get(r.sql, id);
  return row ? { label: row.label, link: r.link(id, row) } : null;
}

export const ownersOf = async (type, id) => (RECORDS[type]?.owners ? (await all(RECORDS[type].owners, id)).map((r) => r.id).filter(Boolean) : []);

/* -------------------------------------------------------------- the inbox */

export const excerpt = (text, n = 280) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const DELIVER_SQL = `
  INSERT INTO inbox_items (user_id, kind, title, body, link, entity_type, entity_id, actor_id)
  SELECT value, ?, ?, ?, ?, ?, ?, ? FROM json_each(?)`;
const MAIL_TO_SQL = `
  SELECT p.email FROM user_profiles p JOIN users u ON u.id = p.user_id
   WHERE p.user_id IN (SELECT value FROM json_each(?)) AND u.active = 1 AND p.email IS NOT NULL AND p.email_mentions = 1`;

/** The same item in several inboxes; with `mail`, mailed to those who want it. Never throws. */
export async function deliver(userIds, item, { mail = false } = {}) {
  const ids = [...new Set([].concat(userIds).filter(Boolean))];
  if (!ids.length) return;
  try {
    await run(DELIVER_SQL, item.kind, item.title, item.body ?? null, item.link ?? null, item.entity_type ?? null, item.entity_id ?? null,
      item.actor_id ?? null, JSON.stringify(ids));
    if (!mail) return;
    const to = (await all(MAIL_TO_SQL, JSON.stringify(ids))).map((r) => r.email);
    if (!to.length) return;
    await notify.mailPeople(`hub.${item.kind}`, to, {
      subject: item.title,
      body: `${item.body ? `${item.body}\n\n` : ''}Open it: ${notify.link(item.link || '/inbox')}`,
      ref: item.entity_type ? { type: item.entity_type, id: item.entity_id } : null,
    });
  } catch (err) {
    console.error('inbox delivery failed:', err);
  }
}

/** A new line in a conversation: mentions hear (mailed); earlier voices and the record's people get it in their inbox. */
export async function conversationPosted({ entityType, entityId, text, author }) {
  const ref = (await recordRef(entityType, entityId)) || { label: 'a conversation', link: '/inbox' };
  const said = excerpt(text);
  const team = await people();
  const mentioned = mentionedIn(text, team).filter((id) => id !== author.id);
  await deliver(mentioned, {
    kind: 'mention', title: `${author.full_name} mentioned you on ${ref.label}`, body: said, link: ref.link,
    entity_type: entityType, entity_id: entityId, actor_id: author.id,
  }, { mail: true });
  const followers = entityType === 'team'
    ? team.map((p) => p.id)
    : [...(await all('SELECT DISTINCT author_id AS id FROM comments WHERE entity_type = ? AND entity_id = ?', entityType, entityId)).map((r) => r.id), ...(await ownersOf(entityType, entityId))];
  const skip = new Set([author.id, ...mentioned]);
  await deliver(followers.filter((id) => !skip.has(id)), {
    kind: entityType === 'team' ? 'post' : 'reply',
    title: entityType === 'team' ? `${author.full_name} posted on the team board` : `${author.full_name} wrote on ${ref.label}`,
    body: said, link: ref.link, entity_type: entityType, entity_id: entityId, actor_id: author.id,
  });
  if (entityType === 'team') {
    await notify.toChat('team.post', `${author.full_name} on the team board: ${said}\n${notify.link(ref.link)}`);
  }
  return { mentioned };
}

/** A line on a company's timeline: mentions are told; so is the lead's owner. */
export async function timelineNoted({ customerId, text, kind, author }) {
  const ref = await recordRef('customer', customerId);
  if (!ref) return;
  const said = excerpt(text);
  const mentioned = mentionedIn(text, await people()).filter((id) => id !== author.id);
  await deliver(mentioned, {
    kind: 'mention', title: `${author.full_name} mentioned you on ${ref.label}`, body: said, link: ref.link,
    entity_type: 'customer', entity_id: customerId, actor_id: author.id,
  }, { mail: true });
  await deliver((await ownersOf('customer', customerId)).filter((id) => id !== author.id && !mentioned.includes(id)), {
    kind: 'lead', title: `${author.full_name} logged a ${kind} on ${ref.label}`, body: said, link: ref.link,
    entity_type: 'customer', entity_id: customerId, actor_id: author.id,
  });
}

export async function taskAssigned(task, actor) {
  if (!task.assignee_id || task.assignee_id === actor.id) return;
  const ref = task.entity_type ? await recordRef(task.entity_type, task.entity_id) : null;
  await deliver(task.assignee_id, {
    kind: 'task', title: `${actor.full_name} gave you a task: ${task.title}`,
    body: [task.due_on && `Due ${task.due_on}`, ref && `About ${ref.label}`, task.notes].filter(Boolean).join('\n'),
    link: `/tasks?open=${task.id}`, entity_type: 'task', entity_id: task.id, actor_id: actor.id,
  }, { mail: true });
}

export async function taskDone(task, actor) {
  if (!task.created_by || task.created_by === actor.id) return;
  await deliver(task.created_by, {
    kind: 'task', title: `${actor.full_name} finished: ${task.title}`, link: `/tasks?open=${task.id}`,
    entity_type: 'task', entity_id: task.id, actor_id: actor.id,
  });
}

/* ------------------------------------------------------------ going cold */

// The Worker port of server/src/hub.js goingCold: same rule, same words.
const COLD_DAYS = 14;
const MAX_NUDGES = 15;
const COLD_SQL = `
  SELECT c.id, c.name, c.created_at, l.owner_id, l.next_step, l.next_step_at,
         (SELECT MAX(a.happened_at) FROM customer_activities a WHERE a.customer_id = c.id AND a.kind != 'system') AS last_activity,
         COALESCE((SELECT MAX(a.happened_at) FROM customer_activities a WHERE a.customer_id = c.id AND a.kind != 'system'),
                  substr(c.created_at, 1, 10)) AS last_touch
    FROM customers c JOIN lead_details l ON l.customer_id = c.id
   WHERE l.owner_id IS NOT NULL AND l.closed_reason IS NULL AND IFNULL(c.pipeline_stage, 'prospect') != 'customer'
     AND (l.next_step_at IS NULL OR l.next_step_at < ?)
     AND COALESCE((SELECT MAX(a.happened_at) FROM customer_activities a WHERE a.customer_id = c.id AND a.kind != 'system'),
                  substr(c.created_at, 1, 10)) <= ?`;
const NUDGE_SQL = `
  INSERT INTO inbox_items (user_id, kind, title, body, link, entity_type, entity_id)
  SELECT json_extract(value, '$.user_id'), 'lead', json_extract(value, '$.title'), json_extract(value, '$.body'),
         json_extract(value, '$.link'), 'customer', json_extract(value, '$.id')
    FROM json_each(?)`;
const NUDGED_SQL = `
  INSERT INTO lead_nudges (customer_id, nudged_at) SELECT value, datetime('now') FROM json_each(?) WHERE true
  ON CONFLICT (customer_id) DO UPDATE SET nudged_at = excluded.nudged_at`;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${String(from).slice(0, 10)}T00:00:00Z`)) / 864e5);

// Days quiet, counted on California's calendar: a timeline entry is a
// business date already; a company's creation is a UTC timestamp.
const quietDays = (c, day) => daysBetween(c.last_activity || businessDate(c.created_at), day);

const coldWords = (c, day) => `No call, email or note for ${quietDays(c, day)} days${
  c.next_step_at ? `, and “${c.next_step}” was due ${c.next_step_at}` : ', and no next step planned'}.`;

/** Leads going cold: three queries, however many (morning.js, 16:00 UTC). */
export async function goingCold(day = today()) {
  const cold = await all(
    `${COLD_SQL} AND NOT EXISTS (SELECT 1 FROM lead_nudges n WHERE n.customer_id = c.id AND n.nudged_at >= datetime('now', '-${COLD_DAYS} days'))
     ORDER BY last_touch, c.name LIMIT ${MAX_NUDGES}`,
    day, addDays(day, -COLD_DAYS)
  );
  if (!cold.length) return [];
  const items = cold.map((c) => ({
    user_id: c.owner_id, id: c.id, link: `/customers?open=${c.id}`, title: `Going cold: ${c.name}`,
    body: `${coldWords(c, day)} A quick call — or a dated next step — keeps it warm.`,
  }));
  await batch([
    { sql: NUDGE_SQL, params: [JSON.stringify(items)] },
    { sql: NUDGED_SQL, params: [JSON.stringify(items.map((i) => i.id))] },
  ]);
  return items;
}

/* ------------------------------------------------------- the morning digest */

export async function digestData(day) {
  const [tasks, followUps, cold, unread, counts, toApprove, toIssue] = await Promise.all([
    all(`SELECT id, title, due_on, assignee_id FROM tasks WHERE done_at IS NULL AND due_on IS NOT NULL AND due_on <= ? ORDER BY due_on, id`, addDays(day, 1)),
    all(
      `SELECT c.id, c.name, l.next_step, l.next_step_at, l.owner_id FROM lead_details l JOIN customers c ON c.id = l.customer_id
        WHERE l.owner_id IS NOT NULL AND l.closed_reason IS NULL AND l.next_step_at IS NOT NULL AND l.next_step_at <= ?
        ORDER BY l.next_step_at, c.name`,
      day
    ),
    // Quiet leads with no date at all — those with a date overdue are follow-ups above.
    all(`${COLD_SQL} AND l.next_step_at IS NULL ORDER BY last_touch, c.name`, day, addDays(day, -COLD_DAYS)),
    all(`SELECT user_id, title FROM (SELECT user_id, title, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY id DESC) AS n FROM inbox_items WHERE read_at IS NULL) WHERE n <= 5`),
    all(`SELECT user_id, COUNT(*) AS c FROM inbox_items WHERE read_at IS NULL GROUP BY user_id`),
    get(`SELECT COUNT(*) AS c FROM samples WHERE status = 'requested'`),
    get(`SELECT COUNT(*) AS c FROM documents WHERE doc_type = 'quote' AND status = 'draft'`),
  ]);
  return { tasks, followUps, cold, unread, unreadCounts: new Map(counts.map((r) => [r.user_id, r.c])), toApprove: toApprove.c, toIssue: toIssue.c };
}

export function composeDigest(p, day, data) {
  const tasks = data.tasks.filter((t) => t.assignee_id === p.id);
  const followUps = data.followUps.filter((f) => f.owner_id === p.id);
  const cold = data.cold.filter((c) => c.owner_id === p.id);
  const unread = data.unread.filter((u) => u.user_id === p.id);
  const unreadCount = data.unreadCounts.get(p.id) || 0;
  const manager = p.role === 'manager' || p.role === 'admin';
  const toApprove = manager ? data.toApprove : 0;
  const toIssue = manager ? data.toIssue : 0;
  if (!tasks.length && !followUps.length && !cold.length && !unreadCount && !toApprove && !toIssue) return null;

  const lines = [`Good morning ${String(p.full_name).split(/\s+/)[0]} — here is what is yours today.`, ''];
  if (tasks.length) {
    lines.push(`Tasks (${tasks.length}):`);
    for (const t of tasks) lines.push(`  • ${t.title} — ${t.due_on < day ? `late, was due ${t.due_on}` : t.due_on === day ? 'due today' : 'due tomorrow'}`);
    lines.push(`  ${notify.link('/tasks')}`, '');
  }
  if (followUps.length) {
    lines.push(`Follow-ups due (${followUps.length}):`);
    for (const f of followUps) lines.push(`  • ${f.name}: ${f.next_step}${f.next_step_at < day ? ` (was due ${f.next_step_at})` : ''} — ${notify.link(`/customers?open=${f.id}`)}`);
    lines.push('');
  }
  if (cold.length) {
    lines.push(`Going cold (${cold.length}) — no contact for two weeks and nothing planned:`);
    for (const c of cold.slice(0, 8)) lines.push(`  • ${c.name}: ${quietDays(c, day)} days quiet — ${notify.link(`/customers?open=${c.id}`)}`);
    if (cold.length > 8) lines.push(`  …and ${cold.length - 8} more — ${notify.link('/customers')}`);
    lines.push('');
  }
  if (toApprove) lines.push(`${toApprove} sample request${toApprove === 1 ? '' : 's'} waiting for a manager — ${notify.link('/samples?status=requested')}`);
  if (toIssue) lines.push(`${toIssue} quote${toIssue === 1 ? '' : 's'} drafted, waiting to be issued — ${notify.link('/quotes?state=draft')}`);
  if (toApprove || toIssue) lines.push('');
  if (unreadCount) {
    lines.push(`Unread in your inbox (${unreadCount}):`);
    for (const u of unread) lines.push(`  • ${u.title}`);
    lines.push(`  ${notify.link('/inbox')}`, '');
  }
  lines.push('Turn this email off on your profile (your name, bottom of the menu).');
  const counts = [
    tasks.length && `${tasks.length} task${tasks.length === 1 ? '' : 's'}`,
    followUps.length && `${followUps.length} follow-up${followUps.length === 1 ? '' : 's'}`,
    cold.length && `${cold.length} going cold`,
    unreadCount && `${unreadCount} unread`,
  ].filter(Boolean);
  return { subject: `Your AragoCor day${counts.length ? `: ${counts.join(', ')}` : ''}`, body: lines.join('\n') };
}

/** The morning digest: once a day, only when something is theirs. */
export async function digests() {
  const day = today();
  const recipients = (await people()).filter((p) => p.email && p.digest);
  if (!recipients.length) return [];
  const already = new Set((await all(`SELECT ref_id FROM notifications WHERE event = 'digest' AND ref_type = 'user' AND created_at >= datetime('now', '-20 hours')`)).map((r) => r.ref_id));
  const data = await digestData(day);
  const sent = [];
  for (const p of recipients) {
    if (already.has(p.id)) continue;
    const d = composeDigest(p, day, data);
    if (!d) continue;
    await notify.mailPeople('digest', [p.email], { subject: d.subject, body: d.body, ref: { type: 'user', id: p.id } });
    sent.push(p.id);
  }
  return sent;
}
