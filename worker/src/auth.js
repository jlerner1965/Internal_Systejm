// Auth for the Workers runtime: PBKDF2-SHA256 password hashes and HS256
// session tokens via WebCrypto. Hash format: pbkdf2:<iterations>:<salt>:<hash>.
// The iteration count comes from PBKDF2_ITERATIONS (wrangler.toml [vars]),
// 100,000 by default, the most Workers allows (WP-6; the Workers Paid plan's
// CPU allowance covers it). A hash made with fewer is verified as it is and
// replaced on the next successful sign-in.
import { get, currentEnv } from './db.js';
import { ApiError } from './services.js';
import { COMMON_PASSWORDS } from './common-passwords.js';

const DEFAULT_ITERATIONS = 100000;
const MAX_ITERATIONS = 100000; // Workers refuses more
export function configuredIterations() {
  let env = null;
  try { env = currentEnv(); } catch { env = null; }
  const n = Number(env?.PBKDF2_ITERATIONS);
  return Number.isInteger(n) && n >= 10000 && n <= MAX_ITERATIONS ? n : DEFAULT_ITERATIONS;
}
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
  const iterations = configuredIterations();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, iterations);
  return `pbkdf2:${iterations}:${toHex(salt)}:${toHex(bits)}`;
}

/** The iteration count a stored hash was made with (0 if unreadable). */
export const hashIterations = (stored) => {
  const n = Number(String(stored).split(':')[1]);
  return Number.isInteger(n) ? n : 0;
};

// A password check that goes nowhere, costing what a real one costs: run for
// an unknown or inactive username, so how long a sign-in takes says nothing
// about which usernames exist.
const DUMMY_SALT = fromHex('a11ce0f0dd0c0ffeeba5eba11deadbee');
export async function burnPasswordCheck(password, iterations = configuredIterations()) {
  if (iterations > 0) await pbkdf2(String(password), DUMMY_SALT, iterations);
}

/**
 * Why a password may not be chosen, or null: at least 12 characters, not on
 * the common list, not containing the username (WP-6). Passwords already set
 * keep working until changed.
 */
export const MIN_PASSWORD_LENGTH = 12;
// A listed password dressed up the usual ways ("Password2026!", "Welcome12345",
// "p@ssw0rd!!") is still that password: digits and symbols trimmed from both
// ends, and @ 0 3 $ read as a o e s.
const undress = (lower) => lower.replace(/^[\d\W_]+|[\d\W_]+$/g, '');
const unleet = (s) => s.replace(/@/g, 'a').replace(/0/g, 'o').replace(/3/g, 'e').replace(/\$/g, 's');
function isCommon(password) {
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(unleet(lower))) return true;
  const core = undress(lower);
  const coreLeet = undress(unleet(lower));
  return (core.length >= 4 && COMMON_PASSWORDS.has(core)) || (coreLeet.length >= 4 && COMMON_PASSWORDS.has(coreLeet));
}
export function passwordProblem(password, username) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (isCommon(password)) return 'That password is on every list of common passwords — choose another';
  const name = String(username || '').trim().toLowerCase();
  if (name.length >= 3 && password.toLowerCase().includes(name)) return 'Password must not contain your username';
  return null;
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
  c.set('session', payload);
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
