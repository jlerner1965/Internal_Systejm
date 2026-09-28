// The team: who is here (for @mentions, giving tasks, and the directory),
// your own profile — the email your mentions, tasks and digest go to — and,
// for an admin, anyone's. Mirrored for the Worker.
const express = require('express');
const { requireRole } = require('../auth');
const { bad } = require('../validate');
const hub = require('../hub');

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const view = (p) => p && {
  id: p.id, username: p.username, full_name: p.full_name, role: p.role, email: p.email, phone: p.phone, title: p.title,
  email_mentions: !!p.email_mentions, digest: !!p.digest,
};

router.get('/', (req, res) => res.json(hub.people().map(view)));

router.get('/me', (req, res) => res.json(view(hub.person(req.user.id))));

function parse(b, res) {
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  if (email && !EMAIL_RE.test(email)) return bad(res, 'That is not an email address');
  const text = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  return { email: email || null, phone: text(b.phone, 60), title: text(b.title, 80), email_mentions: b.email_mentions !== false, digest: b.digest !== false };
}

router.put('/me', (req, res) => {
  const f = parse(req.body || {}, res);
  if (!f) return;
  res.json(view(hub.saveProfile(req.user.id, f)));
});

router.put('/:id(\\d+)', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  if (!hub.person(id)) return res.status(404).json({ error: 'User not found' });
  const f = parse(req.body || {}, res);
  if (!f) return;
  res.json(view(hub.saveProfile(id, f)));
});

module.exports = router;
