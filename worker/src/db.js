// D1 data access with the same call shapes as the Express server's db.js,
// made async. AsyncLocalStorage carries the per-request env so services and
// routes don't have to thread it through every call.
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();

export function runWithEnv(env, fn) {
  return als.run({ env, memo: new Map() }, fn);
}

/**
 * Remember a lookup — a setting, a key — for the rest of this request. D1
 * counts every query against 50 per request on the Free plan, and a single
 * notification reads the same few settings each time it is raised. Writes
 * call forget() so a request that changes one reads it back fresh.
 */
export function memo(key, fn) {
  const store = als.getStore();
  if (!store) return fn();
  if (!store.memo.has(key)) {
    const p = Promise.resolve().then(fn);
    p.catch(() => store.memo.delete(key));
    store.memo.set(key, p);
  }
  return store.memo.get(key);
}

export function forget(key) {
  als.getStore()?.memo.delete(key);
}

export function currentEnv() {
  const store = als.getStore();
  if (!store) throw new Error('No request context');
  return store.env;
}

const d1 = () => currentEnv().DB;

// D1 rejects `undefined` bindings — normalize optional values.
export const N = (v) => (v === undefined || v === '' ? null : v);

/**
 * D1 hands BLOB columns back as a plain array of byte values — not an
 * ArrayBuffer and not a typed array, which is what node:sqlite returns on the
 * Express side. Passing that array straight to `new Response()` stringifies it,
 * so the file downloads as the ASCII text "37,80,68,..." instead of its bytes:
 * a 51-byte PNG arrives as 131 bytes of digits and commas.
 *
 * Every read of a stored file goes through here. It accepts whatever D1 hands
 * over — array, ArrayBuffer or view — so it keeps working if that changes.
 */
export function blobBytes(value) {
  if (value == null) return new Uint8Array(0);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  return new Uint8Array(value);
}

const bindAll = (stmt, params) => stmt.bind(...params.map(N));

export async function get(sql, ...params) {
  return bindAll(d1().prepare(sql), params).first();
}

export async function all(sql, ...params) {
  const { results } = await bindAll(d1().prepare(sql), params).all();
  return results;
}

export async function run(sql, ...params) {
  const r = await bindAll(d1().prepare(sql), params).run();
  return { changes: r.meta.changes, lastInsertRowid: r.meta.last_row_id };
}

// Atomic multi-statement write: [{ sql, params }, ...] executed as one batch.
export async function batch(statements) {
  return d1().batch(statements.map(({ sql, params = [] }) => bindAll(d1().prepare(sql), params)));
}

// D1 has no interactive transactions. Multi-step flows here run their reads
// first and group their writes into batch() where atomicity matters; tx() is
// kept as a naming shim so ported service code reads like the Express version.
export async function tx(fn) {
  return fn();
}
