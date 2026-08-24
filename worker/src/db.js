// D1 data access with the same call shapes as the Express server's db.js,
// made async. AsyncLocalStorage carries the per-request env so services and
// routes don't have to thread it through every call.
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();

export function runWithEnv(env, fn) {
  return als.run({ env }, fn);
}

export function currentEnv() {
  const store = als.getStore();
  if (!store) throw new Error('No request context');
  return store.env;
}

const d1 = () => currentEnv().DB;

// D1 rejects `undefined` bindings — normalize optional values.
export const N = (v) => (v === undefined || v === '' ? null : v);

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
