import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { requireRole, hashPassword, passwordProblem } from '../auth.js';
import { badReq, isStr, readBody } from '../validate.js';
import { clearAttempts } from '../login-attempts.js';

const router = new Hono();
router.use('*', requireRole('admin'));

const ROLES = ['admin', 'manager', 'staff'];

router.get('/', async (c) =>
  c.json(await all('SELECT id, username, full_name, role, active, created_at FROM users ORDER BY username'))
);

router.post('/', async (c) => {
  const { username, full_name, role, password } = await readBody(c);
  if (!isStr(username) || !/^[a-zA-Z0-9._-]{3,32}$/.test(username.trim())) {
    throw badReq('Username must be 3-32 characters (letters, numbers, . _ -)');
  }
  if (!isStr(full_name)) throw badReq('Full name is required');
  if (!ROLES.includes(role)) throw badReq('Role must be admin, manager or staff');
  const problem = passwordProblem(password, username.trim());
  if (problem) throw badReq(problem);
  if (await get('SELECT id FROM users WHERE username = ?', username.trim())) {
    return c.json({ error: 'Username already exists' }, 409);
  }
  const r = await run(
    'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
    username.trim(), await hashPassword(password), full_name.trim(), role
  );
  return c.json(
    await get('SELECT id, username, full_name, role, active, created_at FROM users WHERE id = ?', Number(r.lastInsertRowid)),
    201
  );
});

async function otherActiveAdmins(excludeId) {
  return (await get(`SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id != ?`, excludeId)).c;
}

router.put('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const user = await get('SELECT * FROM users WHERE id = ?', id);
  if (!user) return c.json({ error: 'User not found' }, 404);
  const { full_name, role, active } = await readBody(c);
  if (!isStr(full_name)) throw badReq('Full name is required');
  if (!ROLES.includes(role)) throw badReq('Role must be admin, manager or staff');
  const newActive = active ? 1 : 0;
  if (id === c.get('user').id && (role !== 'admin' || !newActive)) {
    return c.json({ error: 'You cannot demote or deactivate your own account' }, 409);
  }
  if (user.role === 'admin' && (role !== 'admin' || !newActive) && (await otherActiveAdmins(id)) === 0) {
    return c.json({ error: 'At least one active admin account is required' }, 409);
  }
  await run('UPDATE users SET full_name = ?, role = ?, active = ? WHERE id = ?', full_name.trim(), role, newActive, id);
  return c.json(await get('SELECT id, username, full_name, role, active, created_at FROM users WHERE id = ?', id));
});

router.put('/:id/password', async (c) => {
  const id = Number(c.req.param('id'));
  // Your own goes through Change password, which asks for the current one:
  // else an admin's borrowed session could take the admin account for good.
  if (id === c.get('user').id) return c.json({ error: 'Change your own password with Change password at the foot of the menu: it asks for your current one.' }, 409);
  const user = await get('SELECT * FROM users WHERE id = ?', id);
  if (!user) return c.json({ error: 'User not found' }, 404);
  const { password } = await readBody(c);
  const problem = passwordProblem(password, user.username);
  if (problem) throw badReq(problem);
  await run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(password), id);
  // "Ask an admin", the lockout says: a reset lets the account in again at
  // once, whatever its failed attempts (the per-address counts stay).
  await clearAttempts([`user|${String(user.username).trim().toLowerCase()}`, `pwcheck|${user.id}`]);
  return c.json({ ok: true });
});

export default router;
