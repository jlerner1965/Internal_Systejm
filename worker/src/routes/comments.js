// Conversations on records, and the team board — the Worker port of
// server/src/routes/comments.js.
import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { badReq, isStr, readBody } from '../validate.js';
import * as hub from '../hub.js';

const router = new Hono();

const TYPES = ['sample', 'document', 'invoice', 'expense', 'campaign', 'task', 'team', 'post'];
const MAX = 5000;

const LIST_SQL = `SELECT c.*, u.full_name AS author_name, u.username AS author_username,
    (SELECT COUNT(*) FROM comments r WHERE c.entity_type = 'team' AND r.entity_type = 'post' AND r.entity_id = c.id) AS reply_count,
    (SELECT MAX(r.created_at) FROM comments r WHERE c.entity_type = 'team' AND r.entity_type = 'post' AND r.entity_id = c.id) AS last_reply_at
  FROM comments c JOIN users u ON u.id = c.author_id`;
const one = (id) => get(`${LIST_SQL} WHERE c.id = ?`, id);

router.get('/', async (c) => {
  const type = String(c.req.query('entity_type') || '');
  const id = Number(c.req.query('entity_id'));
  if (!TYPES.includes(type) || !Number.isInteger(id)) throw badReq('Which record? entity_type and entity_id');
  const order = type === 'team' ? 'DESC' : 'ASC';
  return c.json(await all(`${LIST_SQL} WHERE c.entity_type = ? AND c.entity_id = ? ORDER BY c.id ${order} LIMIT 300`, type, id));
});

router.post('/', async (c) => {
  const b = await readBody(c);
  const type = String(b.entity_type || '');
  const id = Number(b.entity_id);
  if (!TYPES.includes(type) || !Number.isInteger(id)) throw badReq('Which record? entity_type and entity_id');
  if (!isStr(b.body)) throw badReq('Write something first');
  if (b.body.length > MAX) throw badReq(`Keep it under ${MAX} characters`);
  if (!(await hub.recordRef(type, id))) return c.json({ error: 'That record no longer exists' }, 404);
  const user = c.get('user');
  const r = await run('INSERT INTO comments (entity_type, entity_id, body, author_id) VALUES (?, ?, ?, ?)', type, id, b.body.trim(), user.id);
  const made = await one(Number(r.lastInsertRowid));
  await hub.conversationPosted({ entityType: type, entityId: id, text: made.body, author: user });
  return c.json(made, 201);
});

router.put('/:id{[0-9]+}', async (c) => {
  const found = await one(Number(c.req.param('id')));
  if (!found) return c.json({ error: 'Not found' }, 404);
  if (found.author_id !== c.get('user').id) return c.json({ error: 'Only whoever wrote it can change it' }, 403);
  const body = (await readBody(c)).body;
  if (!isStr(body)) throw badReq('Write something first');
  if (body.length > MAX) throw badReq(`Keep it under ${MAX} characters`);
  await run(`UPDATE comments SET body = ?, edited_at = datetime('now') WHERE id = ?`, body.trim(), found.id);
  return c.json(await one(found.id));
});

router.delete('/:id{[0-9]+}', async (c) => {
  const found = await one(Number(c.req.param('id')));
  if (!found) return c.json({ error: 'Not found' }, 404);
  const user = c.get('user');
  if (found.author_id !== user.id && user.role === 'staff') return c.json({ error: 'Only whoever wrote it, or a manager, can remove it' }, 403);
  if (found.entity_type === 'team') await run(`DELETE FROM comments WHERE entity_type = 'post' AND entity_id = ?`, found.id);
  await run('DELETE FROM comments WHERE id = ?', found.id);
  return c.json({ ok: true });
});

export default router;
