// Tasks — the Worker port of server/src/routes/tasks.js.
import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { badReq, isStr, isDate, readBody } from '../validate.js';
import * as hub from '../hub.js';

const router = new Hono();

const ENTITY_TYPES = ['customer', 'sample', 'document', 'invoice', 'expense', 'campaign'];

const LIST_SQL = `
  SELECT t.*, a.full_name AS assignee_name, c.full_name AS created_by_name, d.full_name AS done_by_name,
    CASE t.entity_type
      WHEN 'customer' THEN (SELECT name FROM customers WHERE id = t.entity_id)
      WHEN 'sample' THEN (SELECT sample_no FROM samples WHERE id = t.entity_id)
      WHEN 'document' THEN (SELECT COALESCE(doc_number, title) FROM documents WHERE id = t.entity_id)
      WHEN 'invoice' THEN (SELECT invoice_number FROM invoices WHERE id = t.entity_id)
      WHEN 'expense' THEN (SELECT expense_number FROM expenses WHERE id = t.entity_id)
      WHEN 'campaign' THEN (SELECT name FROM ad_campaigns WHERE id = t.entity_id)
    END AS entity_label,
    CASE WHEN t.entity_type = 'document' THEN (SELECT doc_type FROM documents WHERE id = t.entity_id) END AS entity_doc_type,
    (SELECT COUNT(*) FROM comments m WHERE m.entity_type = 'task' AND m.entity_id = t.id) AS comment_count
  FROM tasks t
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN users c ON c.id = t.created_by
  LEFT JOIN users d ON d.id = t.done_by`;
const one = (id) => get(`${LIST_SQL} WHERE t.id = ?`, id);
const ORDER = `ORDER BY (t.done_at IS NOT NULL), CASE WHEN t.done_at IS NULL THEN COALESCE(t.due_on, '9999-12-31') END, t.done_at DESC, t.id DESC`;

router.get('/', async (c) => {
  const q = (k) => c.req.query(k);
  const user = c.get('user');
  const where = [];
  const params = [];
  const scope = String(q('scope') || (q('entity_type') ? 'record' : 'mine'));
  if (scope === 'mine') { where.push('t.assignee_id = ? AND t.done_at IS NULL'); params.push(user.id); }
  else if (scope === 'asked') { where.push('t.created_by = ? AND (t.assignee_id IS NULL OR t.assignee_id != ?) AND t.done_at IS NULL'); params.push(user.id, user.id); }
  else if (scope === 'open') where.push('t.done_at IS NULL');
  else if (scope === 'done') where.push(`t.done_at IS NOT NULL AND t.done_at >= datetime('now', '-60 days')`);
  if (q('entity_type')) {
    if (!ENTITY_TYPES.includes(q('entity_type'))) throw badReq('Unknown record type');
    where.push('t.entity_type = ? AND t.entity_id = ?');
    params.push(q('entity_type'), Number(q('entity_id')));
  }
  return c.json(await all(`${LIST_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ${ORDER} LIMIT 500`, ...params));
});

router.get('/:id{[0-9]+}', async (c) => {
  const t = await one(Number(c.req.param('id')));
  if (!t) return c.json({ error: 'Task not found' }, 404);
  return c.json(t);
});

async function parse(b) {
  if (!isStr(b.title)) throw badReq('Say what needs doing');
  if (b.title.length > 200) throw badReq('Keep the task under 200 characters — put detail in the notes');
  let assignee = null;
  if (b.assignee_id != null && b.assignee_id !== '') {
    assignee = Number(b.assignee_id);
    if (!(await get('SELECT id FROM users WHERE id = ? AND active = 1', assignee))) throw badReq('Give it to someone on the team');
  }
  if (b.due_on != null && b.due_on !== '' && !isDate(b.due_on)) throw badReq('Due date must be YYYY-MM-DD');
  let entityType = null;
  let entityId = null;
  if (b.entity_type) {
    if (!ENTITY_TYPES.includes(b.entity_type)) throw badReq('Unknown record type');
    entityType = b.entity_type;
    entityId = Number(b.entity_id);
    if (!(await hub.recordRef(entityType, entityId))) throw badReq('That record no longer exists');
  }
  return {
    title: b.title.trim(), notes: isStr(b.notes) ? b.notes.trim() : null, assignee_id: assignee,
    due_on: isDate(b.due_on) ? b.due_on : null, entity_type: entityType, entity_id: entityId,
  };
}

router.post('/', async (c) => {
  const user = c.get('user');
  const f = await parse(await readBody(c));
  if (f.assignee_id == null) f.assignee_id = user.id;
  const r = await run(
    `INSERT INTO tasks (title, notes, assignee_id, due_on, entity_type, entity_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    f.title, f.notes, f.assignee_id, f.due_on, f.entity_type, f.entity_id, user.id
  );
  const made = await one(Number(r.lastInsertRowid));
  await hub.taskAssigned(made, user);
  return c.json(made, 201);
});

const mayChange = (t, user) => t.created_by === user.id || t.assignee_id === user.id || user.role !== 'staff';

router.put('/:id{[0-9]+}', async (c) => {
  const user = c.get('user');
  const t = await one(Number(c.req.param('id')));
  if (!t) return c.json({ error: 'Task not found' }, 404);
  if (!mayChange(t, user)) return c.json({ error: 'Only whoever asked, whoever it is for, or a manager can change it' }, 403);
  const f = await parse(await readBody(c));
  if (f.assignee_id == null) f.assignee_id = t.assignee_id;
  await run(
    'UPDATE tasks SET title = ?, notes = ?, assignee_id = ?, due_on = ?, entity_type = ?, entity_id = ? WHERE id = ?',
    f.title, f.notes, f.assignee_id, f.due_on, f.entity_type, f.entity_id, t.id
  );
  const saved = await one(t.id);
  if (saved.assignee_id !== t.assignee_id) await hub.taskAssigned(saved, user);
  return c.json(saved);
});

router.post('/:id{[0-9]+}/done', async (c) => {
  const user = c.get('user');
  const t = await one(Number(c.req.param('id')));
  if (!t) return c.json({ error: 'Task not found' }, 404);
  if (!mayChange(t, user)) return c.json({ error: 'Only whoever asked, whoever it is for, or a manager can finish it' }, 403);
  if (t.done_at) return c.json(t);
  await run(`UPDATE tasks SET done_at = datetime('now'), done_by = ? WHERE id = ?`, user.id, t.id);
  const saved = await one(t.id);
  await hub.taskDone(saved, user);
  return c.json(saved);
});

router.post('/:id{[0-9]+}/reopen', async (c) => {
  const user = c.get('user');
  const t = await one(Number(c.req.param('id')));
  if (!t) return c.json({ error: 'Task not found' }, 404);
  if (!mayChange(t, user)) return c.json({ error: 'Only whoever asked, whoever it is for, or a manager can reopen it' }, 403);
  await run('UPDATE tasks SET done_at = NULL, done_by = NULL WHERE id = ?', t.id);
  return c.json(await one(t.id));
});

router.delete('/:id{[0-9]+}', async (c) => {
  const user = c.get('user');
  const t = await one(Number(c.req.param('id')));
  if (!t) return c.json({ error: 'Task not found' }, 404);
  if (t.created_by !== user.id && user.role === 'staff') return c.json({ error: 'Only whoever asked for it, or a manager, can delete it' }, 403);
  await run(`DELETE FROM comments WHERE entity_type = 'task' AND entity_id = ?`, t.id);
  await run('DELETE FROM tasks WHERE id = ?', t.id);
  return c.json({ ok: true });
});

export default router;
