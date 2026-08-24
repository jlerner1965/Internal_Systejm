const express = require('express');
const { get, all, run } = require('../db');
const { requireRole, hashPassword } = require('../auth');
const { bad, isStr } = require('../validate');

const router = express.Router();
router.use(requireRole('admin'));

const ROLES = ['admin', 'manager', 'staff'];

router.get('/', (req, res) => {
  res.json(all('SELECT id, username, full_name, role, active, created_at FROM users ORDER BY username'));
});

router.post('/', (req, res) => {
  const { username, full_name, role, password } = req.body || {};
  if (!isStr(username) || !/^[a-zA-Z0-9._-]{3,32}$/.test(username.trim())) {
    return bad(res, 'Username must be 3-32 characters (letters, numbers, . _ -)');
  }
  if (!isStr(full_name)) return bad(res, 'Full name is required');
  if (!ROLES.includes(role)) return bad(res, 'Role must be admin, manager or staff');
  if (!isStr(password) || password.length < 8) return bad(res, 'Password must be at least 8 characters');
  if (get('SELECT id FROM users WHERE username = ?', username.trim())) {
    return res.status(409).json({ error: 'Username already exists' });
  }
  const r = run(
    'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
    username.trim(), hashPassword(password), full_name.trim(), role
  );
  res.status(201).json(get('SELECT id, username, full_name, role, active, created_at FROM users WHERE id = ?', Number(r.lastInsertRowid)));
});

function otherActiveAdmins(excludeId) {
  return get(`SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id != ?`, excludeId).c;
}

router.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  const user = get('SELECT * FROM users WHERE id = ?', id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const { full_name, role, active } = req.body || {};
  if (!isStr(full_name)) return bad(res, 'Full name is required');
  if (!ROLES.includes(role)) return bad(res, 'Role must be admin, manager or staff');
  const newActive = active ? 1 : 0;
  if (id === req.user.id && (role !== 'admin' || !newActive)) {
    return res.status(409).json({ error: 'You cannot demote or deactivate your own account' });
  }
  if (user.role === 'admin' && (role !== 'admin' || !newActive) && otherActiveAdmins(id) === 0) {
    return res.status(409).json({ error: 'At least one active admin account is required' });
  }
  run('UPDATE users SET full_name = ?, role = ?, active = ? WHERE id = ?', full_name.trim(), role, newActive, id);
  res.json(get('SELECT id, username, full_name, role, active, created_at FROM users WHERE id = ?', id));
});

router.put('/:id/password', (req, res) => {
  const id = Number(req.params.id);
  const user = get('SELECT * FROM users WHERE id = ?', id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const { password } = req.body || {};
  if (!isStr(password) || password.length < 8) return bad(res, 'Password must be at least 8 characters');
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), id);
  res.json({ ok: true });
});

module.exports = router;
