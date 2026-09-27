const express = require('express');
const { get, run } = require('../db');
const {
  verifyPassword, hashPassword, signToken, authRequired, setAuthCookie, clearAuthCookie,
} = require('../auth');
const { bad, isStr } = require('../validate');

const router = express.Router();

// Basic brute-force backoff: max 8 failed attempts per ip+username per 15 minutes.
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;

function tooManyAttempts(key) {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) {
    attempts.set(key, { count: 1, first: Date.now() });
  } else {
    entry.count += 1;
  }
}

const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role });

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!isStr(username) || !isStr(password)) return bad(res, 'Username and password are required');
  // The name as the account lookup reads it, so " andrew" or "ANDREW\t" count
  // against the same account instead of each starting afresh.
  const key = `${req.ip}|${username.trim().toLowerCase()}`;
  if (tooManyAttempts(key)) {
    return res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
  }
  const user = get('SELECT * FROM users WHERE username = ?', username.trim());
  if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
    recordFailure(key);
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  attempts.delete(key);
  setAuthCookie(res, signToken({ uid: user.id }));
  res.json(publicUser(user));
});

router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/me', authRequired, (req, res) => {
  res.json(publicUser(req.user));
});

router.post('/change-password', authRequired, (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (!isStr(current_password) || !isStr(new_password)) return bad(res, 'Current and new password are required');
  if (new_password.length < 8) return bad(res, 'New password must be at least 8 characters');
  const user = get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!verifyPassword(current_password, user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(new_password), req.user.id);
  res.json({ ok: true });
});

module.exports = router;
