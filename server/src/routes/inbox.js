// Each person's inbox (hub.js fills it): read it, count what is unread, mark
// things read. Only ever your own. Mirrored for the Worker.
const express = require('express');
const { get, all, run } = require('../db');
const { today } = require('../validate');

const router = express.Router();

router.get('/', (req, res) => {
  const unreadOnly = req.query.filter === 'unread';
  res.json(all(
    `SELECT i.*, u.full_name AS actor_name FROM inbox_items i LEFT JOIN users u ON u.id = i.actor_id
      WHERE i.user_id = ? ${unreadOnly ? 'AND i.read_at IS NULL' : ''} ORDER BY i.id DESC LIMIT 200`,
    req.user.id
  ));
});

// The menu's badges: unread items, and your open tasks due today or late.
router.get('/count', (req, res) => {
  res.json({
    unread: get('SELECT COUNT(*) AS c FROM inbox_items WHERE user_id = ? AND read_at IS NULL', req.user.id).c,
    tasks_due: get('SELECT COUNT(*) AS c FROM tasks WHERE assignee_id = ? AND done_at IS NULL AND due_on IS NOT NULL AND due_on <= ?', req.user.id, today()).c,
  });
});

router.post('/read-all', (req, res) => {
  run(`UPDATE inbox_items SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`, req.user.id);
  res.json({ unread: 0 });
});

router.post('/:id(\\d+)/read', (req, res) => {
  run(`UPDATE inbox_items SET read_at = COALESCE(read_at, datetime('now')) WHERE id = ? AND user_id = ?`, Number(req.params.id), req.user.id);
  res.json({ unread: get('SELECT COUNT(*) AS c FROM inbox_items WHERE user_id = ? AND read_at IS NULL', req.user.id).c });
});

router.post('/:id(\\d+)/unread', (req, res) => {
  run('UPDATE inbox_items SET read_at = NULL WHERE id = ? AND user_id = ?', Number(req.params.id), req.user.id);
  res.json({ unread: get('SELECT COUNT(*) AS c FROM inbox_items WHERE user_id = ? AND read_at IS NULL', req.user.id).c });
});

module.exports = router;
