// Auth for the Workers runtime: PBKDF2-SHA256 password hashes and HS256
// session tokens via WebCrypto. Hash format: pbkdf2:<iterations>:<salt>:<hash>.
// Iterations are capped well below OWASP's server guidance because Workers
// free-plan CPU budget is ~10 ms/request; the login rate-limiter, per-account
// lockout behavior, and 6-known-users threat model carry the difference.
import { get, currentEnv } from './db.js';
import { ApiError } from './services.js';

const ITERATIONS = 40000;
const enc = new TextEncoder();

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array((hex.match(/.{2}/g) || []).map((h) => parseInt(h, 16)));

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlDecode = (str) => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const b64urlJson = (obj) => b64url(enc.encode(JSON.stringify(obj)));

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, ITERATIONS);
  return `pbkdf2:${ITERATIONS}:${toHex(salt)}:${toHex(bits)}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split(':');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 1e6) return false;
  const bits = await pbkdf2(password, fromHex(parts[2]), iterations);
  return timingSafeEqual(new Uint8Array(bits), fromHex(parts[3]));
}

// ---- HS256 session tokens ---------------------------------------------------
async function hmacKey() {
  const secret = currentEnv().JWT_SECRET;
  if (!secret) throw new ApiError(500, 'Server is missing JWT_SECRET');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signToken(payload, ttlSeconds = 12 * 3600) {
  const header = b64urlJson({ alg: 'HS256', typ: 'JWT' });
  const body = b64urlJson({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds });
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(`${header}.${body}`));
  return `${header}.${body}.${b64url(sig)}`;
}

export async function verifyToken(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await hmacKey(), b64urlDecode(sig), enc.encode(`${header}.${body}`));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---- Hono middleware --------------------------------------------------------
function tokenFromRequest(c) {
  const match = /(?:^|;\s*)token=([^;]+)/.exec(c.req.header('cookie') || '');
  return match ? match[1] : null;
}

export async function authRequired(c, next) {
  const token = tokenFromRequest(c);
  const payload = token && (await verifyToken(token));
  if (!payload) return c.json({ error: 'Not authenticated' }, 401);
  const user = await get('SELECT id, username, full_name, role, active FROM users WHERE id = ?', payload.uid);
  if (!user || !user.active) return c.json({ error: 'Not authenticated' }, 401);
  c.set('user', user);
  await next();
}

export const ROLE_RANK = { staff: 1, manager: 2, admin: 3 };

export function requireRole(minRole) {
  return async (c, next) => {
    const user = c.get('user');
    if (!user || ROLE_RANK[user.role] < ROLE_RANK[minRole]) {
      return c.json({ error: `Requires ${minRole} role` }, 403);
    }
    await next();
  };
}

// Workers always serve over HTTPS — the Secure flag is unconditional.
export function setAuthCookie(c, token) {
  c.header('Set-Cookie', `token=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${12 * 3600}; Secure`);
}

export function clearAuthCookie(c) {
  c.header('Set-Cookie', 'token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0; Secure');
}
