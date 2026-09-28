// Conversations on records, and the team board. GET the thread of a record;
// POST a line (mentions and followers hear — hub.js); edit your own; remove
// your own, or anyone's as a manager. The team board is entity 'team', id 0:
// its lines are posts, and each post's replies are entity 'post'.
// Mirrored for the Worker in worker/src/routes/comments.js.
const express = require('express');
const { get, all, run } = require('../db');
const { bad, isStr } = require('../validate');
const hub = require('../hub');

const router = express.Router();

const TYPES = ['sample', 'document', 'invoice', 'expense', 'campaign', 'task', 'team', 'post'];
const MAX = 5000;

const LIST_SQL = `SELECT c.*, u.full_name AS author_name, u.username AS author_username,
    (SELECT COUNT(*) FROM comments r WHERE c.entity_type = 'team' AND r.entity_type = 'post' AND r.entity_id = c.id) AS reply_count,
    (SELECT MAX(r.created_at) FROM comments r WHERE c.entity_type = 'team' AND r.entity_type = 'post' AND r.entity_id = c.id) AS last_reply_at
  FROM comments c JOIN users u ON u.id = c.author_id`;
const one = (id) => get(`${LIST_SQL} WHERE c.id = ?`, id);

router.get('/', (req, res) => {
  const type = String(req.query.entity_type || '');
  const id = Number(req.query.entity_id);
  if (!TYPES.includes(type) || !Number.isInteger(id)) return bad(res, 'Which record? entity_type and entity_id');
  // The board lists newest first; a conversation reads top to bottom.
  const order = type === 'team' ? 'DESC' : 'ASC';
  res.json(all(`${LIST_SQL} WHERE c.entity_type = ? AND c.entity_id = ? ORDER BY c.id ${order} LIMIT 300`, type, id));
});

router.post('/', async (req, res) => {
  const b = req.body || {};
  const type = String(b.entity_type || '');
  const id = Number(b.entity_id);
  if (!TYPES.includes(type) || !Number.isInteger(id)) return bad(res, 'Which record? entity_type and entity_id');
  if (!isStr(b.body)) return bad(res, 'Write something first');
  if (b.body.length > MAX) return bad(res, `Keep it under ${MAX} characters`);
  if (!hub.recordRef(type, id)) return res.status(404).json({ error: 'That record no longer exists' });
  const r = run('INSERT INTO comments (entity_type, entity_id, body, author_id) VALUES (?, ?, ?, ?)', type, id, b.body.trim(), req.user.id);
  const made = one(Number(r.lastInsertRowid));
  // A new post is its own thread; everything else joins the record's.
  await hub.conversationPosted({ entityType: type, entityId: id, text: made.body, author: req.user });
  res.status(201).json(made);
});

router.put('/:id(\\d+)', (req, res) => {
  const c = one(Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'Not found' });
  if (c.author_id !== req.user.id) return res.status(403).json({ error: 'Only whoever wrote it can change it' });
  const body = req.body?.body;
  if (!isStr(body)) return bad(res, 'Write something first');
  if (body.length > MAX) return bad(res, `Keep it under ${MAX} characters`);
  run(`UPDATE comments SET body = ?, edited_at = datetime('now') WHERE id = ?`, body.trim(), c.id);
  res.json(one(c.id));
});

router.delete('/:id(\\d+)', (req, res) => {
  const c = one(Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'Not found' });
  if (c.author_id !== req.user.id && req.user.role === 'staff') return res.status(403).json({ error: 'Only whoever wrote it, or a manager, can remove it' });
  if (c.entity_type === 'team') run(`DELETE FROM comments WHERE entity_type = 'post' AND entity_id = ?`, c.id);
  run('DELETE FROM comments WHERE id = ?', c.id);
  res.json({ ok: true });
});

module.exports = router;
module.exports.TYPES = TYPES;
