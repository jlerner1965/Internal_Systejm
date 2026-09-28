// Each person's inbox — the Worker port of server/src/routes/inbox.js.
import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { today } from '../validate.js';

const router = new Hono();
const unread = async (userId) => (await get('SELECT COUNT(*) AS c FROM inbox_items WHERE user_id = ? AND read_at IS NULL', userId)).c;

router.get('/', async (c) => {
  const unreadOnly = c.req.query('filter') === 'unread';
  return c.json(await all(
    `SELECT i.*, u.full_name AS actor_name FROM inbox_items i LEFT JOIN users u ON u.id = i.actor_id
      WHERE i.user_id = ? ${unreadOnly ? 'AND i.read_at IS NULL' : ''} ORDER BY i.id DESC LIMIT 200`,
    c.get('user').id
  ));
});

// The menu's badges: unread items, and your open tasks due today or late.
router.get('/count', async (c) => {
  const userId = c.get('user').id;
  const due = await get('SELECT COUNT(*) AS c FROM tasks WHERE assignee_id = ? AND done_at IS NULL AND due_on IS NOT NULL AND due_on <= ?', userId, today());
  return c.json({ unread: await unread(userId), tasks_due: due.c });
});

router.post('/read-all', async (c) => {
  await run(`UPDATE inbox_items SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`, c.get('user').id);
  return c.json({ unread: 0 });
});

router.post('/:id{[0-9]+}/read', async (c) => {
  const userId = c.get('user').id;
  await run(`UPDATE inbox_items SET read_at = COALESCE(read_at, datetime('now')) WHERE id = ? AND user_id = ?`, Number(c.req.param('id')), userId);
  return c.json({ unread: await unread(userId) });
});

router.post('/:id{[0-9]+}/unread', async (c) => {
  const userId = c.get('user').id;
  await run('UPDATE inbox_items SET read_at = NULL WHERE id = ? AND user_id = ?', Number(c.req.param('id')), userId);
  return c.json({ unread: await unread(userId) });
});

export default router;
