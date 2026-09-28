// Tasks: something to do, by a date, about something — given to a teammate or
// kept for yourself. Anyone creates one; whoever asked, whoever does it, or a
// manager changes it; the person given it hears (and is mailed), and whoever
// asked hears when it is done. Mirrored for the Worker in worker/src/routes/tasks.js.
const express = require('express');
const { get, all, run } = require('../db');
const { bad, isStr, isDate, today } = require('../validate');
const hub = require('../hub');

const router = express.Router();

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

// Open first, by due date (undated last); done ones newest first.
const ORDER = `ORDER BY (t.done_at IS NOT NULL), CASE WHEN t.done_at IS NULL THEN COALESCE(t.due_on, '9999-12-31') END, t.done_at DESC, t.id DESC`;

router.get('/', (req, res) => {
  const where = [];
  const params = [];
  // A record's list is everyone's tasks on it; otherwise, yours by default.
  const scope = String(req.query.scope || (req.query.entity_type ? 'record' : 'mine'));
  if (scope === 'mine') { where.push('t.assignee_id = ? AND t.done_at IS NULL'); params.push(req.user.id); }
  else if (scope === 'asked') { where.push('t.created_by = ? AND (t.assignee_id IS NULL OR t.assignee_id != ?) AND t.done_at IS NULL'); params.push(req.user.id, req.user.id); }
  else if (scope === 'open') where.push('t.done_at IS NULL');
  else if (scope === 'done') where.push(`t.done_at IS NOT NULL AND t.done_at >= datetime('now', '-60 days')`);
  // 'record' lists everything on one record, open and done.
  if (req.query.entity_type) {
    if (!ENTITY_TYPES.includes(req.query.entity_type)) return bad(res, 'Unknown record type');
    where.push('t.entity_type = ? AND t.entity_id = ?');
    params.push(req.query.entity_type, Number(req.query.entity_id));
  }
  res.json(all(`${LIST_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ${ORDER} LIMIT 500`, ...params));
});

router.get('/:id(\\d+)', (req, res) => {
  const t = one(Number(req.params.id));
  if (!t) return res.status(404).json({ error: 'Task not found' });
  res.json(t);
});

function parse(b, res) {
  if (!isStr(b.title)) return bad(res, 'Say what needs doing');
  if (b.title.length > 200) return bad(res, 'Keep the task under 200 characters — put detail in the notes');
  let assignee = null;
  if (b.assignee_id != null && b.assignee_id !== '') {
    assignee = Number(b.assignee_id);
    if (!get('SELECT id FROM users WHERE id = ? AND active = 1', assignee)) return bad(res, 'Give it to someone on the team');
  }
  if (b.due_on != null && b.due_on !== '' && !isDate(b.due_on)) return bad(res, 'Due date must be YYYY-MM-DD');
  let entityType = null;
  let entityId = null;
  if (b.entity_type) {
    if (!ENTITY_TYPES.includes(b.entity_type)) return bad(res, 'Unknown record type');
    entityType = b.entity_type;
    entityId = Number(b.entity_id);
    if (!hub.recordRef(entityType, entityId)) return bad(res, 'That record no longer exists');
  }
  return {
    title: b.title.trim(), notes: isStr(b.notes) ? b.notes.trim() : null, assignee_id: assignee,
    due_on: isDate(b.due_on) ? b.due_on : null, entity_type: entityType, entity_id: entityId,
  };
}

router.post('/', async (req, res) => {
  const f = parse(req.body || {}, res);
  if (!f) return;
  if (f.assignee_id == null) f.assignee_id = req.user.id;
  const r = run(
    `INSERT INTO tasks (title, notes, assignee_id, due_on, entity_type, entity_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    f.title, f.notes, f.assignee_id, f.due_on, f.entity_type, f.entity_id, req.user.id
  );
  const made = one(Number(r.lastInsertRowid));
  await hub.taskAssigned(made, req.user);
  res.status(201).json(made);
});

const mayChange = (t, user) => t.created_by === user.id || t.assignee_id === user.id || user.role !== 'staff';

router.put('/:id(\\d+)', async (req, res) => {
  const t = one(Number(req.params.id));
  if (!t) return res.status(404).json({ error: 'Task not found' });
  if (!mayChange(t, req.user)) return res.status(403).json({ error: 'Only whoever asked, whoever it is for, or a manager can change it' });
  const f = parse(req.body || {}, res);
  if (!f) return;
  if (f.assignee_id == null) f.assignee_id = t.assignee_id;
  run(
    'UPDATE tasks SET title = ?, notes = ?, assignee_id = ?, due_on = ?, entity_type = ?, entity_id = ? WHERE id = ?',
    f.title, f.notes, f.assignee_id, f.due_on, f.entity_type, f.entity_id, t.id
  );
  const saved = one(t.id);
  if (saved.assignee_id !== t.assignee_id) await hub.taskAssigned(saved, req.user);
  res.json(saved);
});

router.post('/:id(\\d+)/done', async (req, res) => {
  const t = one(Number(req.params.id));
  if (!t) return res.status(404).json({ error: 'Task not found' });
  if (!mayChange(t, req.user)) return res.status(403).json({ error: 'Only whoever asked, whoever it is for, or a manager can finish it' });
  if (t.done_at) return res.json(t);
  run(`UPDATE tasks SET done_at = datetime('now'), done_by = ? WHERE id = ?`, req.user.id, t.id);
  const saved = one(t.id);
  await hub.taskDone(saved, req.user);
  res.json(saved);
});

router.post('/:id(\\d+)/reopen', (req, res) => {
  const t = one(Number(req.params.id));
  if (!t) return res.status(404).json({ error: 'Task not found' });
  if (!mayChange(t, req.user)) return res.status(403).json({ error: 'Only whoever asked, whoever it is for, or a manager can reopen it' });
  run('UPDATE tasks SET done_at = NULL, done_by = NULL WHERE id = ?', t.id);
  res.json(one(t.id));
});

router.delete('/:id(\\d+)', (req, res) => {
  const t = one(Number(req.params.id));
  if (!t) return res.status(404).json({ error: 'Task not found' });
  if (t.created_by !== req.user.id && req.user.role === 'staff') return res.status(403).json({ error: 'Only whoever asked for it, or a manager, can delete it' });
  run(`DELETE FROM comments WHERE entity_type = 'task' AND entity_id = ?`, t.id);
  run('DELETE FROM tasks WHERE id = ?', t.id);
  res.json({ ok: true });
});

module.exports = router;
module.exports.ENTITY_TYPES = ENTITY_TYPES;
module.exports.today = today;
