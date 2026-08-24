const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { get, DATA_DIR } = require('./db');

// ---- secret management ------------------------------------------------------
// The signing secret persists in server/data/ so logins survive restarts.
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, '.jwt-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
const SECRET = loadSecret();

// ---- password hashing (scrypt, no native deps) ------------------------------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

// ---- minimal JWT (HS256) ----------------------------------------------------
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function signToken(payload, ttlSeconds = 12 * 3600) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
  const sig = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---- middleware -------------------------------------------------------------
function tokenFromRequest(req) {
  const match = /(?:^|;\s*)token=([^;]+)/.exec(req.headers.cookie || '');
  return match ? match[1] : null;
}

function authRequired(req, res, next) {
  const token = tokenFromRequest(req);
  const payload = token && verifyToken(token);
  if (!payload) return res.status(401).json({ error: 'Not authenticated' });
  const user = get('SELECT id, username, full_name, role, active FROM users WHERE id = ?', payload.uid);
  if (!user || !user.active) return res.status(401).json({ error: 'Not authenticated' });
  req.user = user;
  next();
}

const ROLE_RANK = { staff: 1, manager: 2, admin: 3 };

function requireRole(minRole) {
  return (req, res, next) => {
    if (!req.user || ROLE_RANK[req.user.role] < ROLE_RANK[minRole]) {
      return res.status(403).json({ error: `Requires ${minRole} role` });
    }
    next();
  };
}

// Set COOKIE_SECURE=1 when serving over HTTPS (any hosted deployment).
const SECURE_FLAG = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';

function setAuthCookie(res, token) {
  res.setHeader('Set-Cookie', `token=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${12 * 3600}${SECURE_FLAG}`);
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', `token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${SECURE_FLAG}`);
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  authRequired,
  requireRole,
  setAuthCookie,
  clearAuthCookie,
  ROLE_RANK,
};
