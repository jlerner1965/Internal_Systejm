#!/usr/bin/env node
// The off-site copy's database, back into D1 (WP-8, docs/OPERATIONS.md).
//
// The off-site copy is `wrangler d1 export`: the whole database as SQL, one
// INSERT per row. D1 refuses any statement over 100 KB, and a row holding a
// receipt photo or a sample COA is one INSERT of up to about 1.6 MB, so that
// file cannot be run against D1 as it is. This rewrites it into statements
// that each fit: a value too long for one goes in empty, then is appended to,
// a piece per statement. Everything else comes out as it went in: every table
// and row, the indexes, and AUTOINCREMENT's counters (so no id is handed out
// twice: the document files in R2 are keyed by document id).
//
//   cd worker && npm run offsite-to-d1 -- aragocor-2026-09-28.sql.gz restore.sql
//
// The dump streams, a statement at a time, into a scratch SQLite database in
// the system's temporary folder (so its size is bounded by the disk, not by
// memory), and the second file is written from that; nothing is sent
// anywhere. Node 22.13 or later (node:sqlite).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export const D1_MAX_STATEMENT = 100000; // bytes: D1's limit
const ROOM = 90000; // what every statement here is kept under
const BLOB_PIECE = 40000; // bytes of a blob per statement: 80,000 hex digits
const TEXT_PIECE = 10000; // characters of text per statement: at most 40,000 bytes

const size = (s) => Buffer.byteLength(s, 'utf8');
const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;
// SQLite's own tables, and D1's (_cf_…), which a new database makes itself.
const internal = (name) => /^(sqlite_|_cf_)/i.test(String(name));

/**
 * Splits SQL text into statements as it streams in. A `;` ends a statement
 * unless it is inside a quoted string or name, a comment, or a trigger's
 * BEGIN … END. Text can arrive in pieces of any size.
 */
export class StatementSplitter {
  constructor() {
    this.buf = '';
    this.at = 0; // how far into buf has been read
    this.inside = null; // null, or the character that closes the quote or comment: ' " ` ] \n (for --) or * (for /* */)
  }

  push(text) {
    this.buf += text;
    const out = [];
    const special = /['"`[;\-/]/g;
    while (this.at < this.buf.length) {
      if (this.inside === '\n' || this.inside === "'" || this.inside === '"' || this.inside === '`' || this.inside === ']') {
        const close = this.buf.indexOf(this.inside, this.at);
        if (close < 0) { this.at = this.buf.length; break; }
        this.at = close + 1;
        this.inside = null;
        continue;
      }
      if (this.inside === '*') {
        const close = this.buf.indexOf('*/', this.at);
        if (close < 0) { this.at = Math.max(this.at, this.buf.length - 1); break; }
        this.at = close + 2;
        this.inside = null;
        continue;
      }
      special.lastIndex = this.at;
      const m = special.exec(this.buf);
      if (!m) { this.at = this.buf.length; break; }
      const i = m.index;
      const c = m[0];
      if (c === '-' || c === '/') {
        if (i + 1 >= this.buf.length) { this.at = i; break; } // decide once the next character is here
        const next = this.buf[i + 1];
        if (c === '-' && next === '-') { this.inside = '\n'; this.at = i + 2; continue; }
        if (c === '/' && next === '*') { this.inside = '*'; this.at = i + 2; continue; }
        this.at = i + 1;
        continue;
      }
      if (c === ';') {
        const statement = this.buf.slice(0, i + 1);
        this.at = i + 1;
        // A trigger's body holds statements of its own; it ends at END;.
        if (/^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i.test(statement) && !/\bEND\s*;$/i.test(statement)) continue;
        if (statement.trim() !== ';') out.push(statement.trim());
        this.buf = this.buf.slice(i + 1);
        this.at = 0;
        continue;
      }
      this.inside = c === '[' ? ']' : c;
      this.at = i + 1;
    }
    return out;
  }

  /** What is left once the text has all arrived: the last statement, if it had no `;`. */
  end() {
    const rest = this.buf.trim();
    this.buf = '';
    this.at = 0;
    this.inside = null;
    return rest ? [rest] : [];
  }
}

// Planner statistics are left out: a new D1 database builds its own.
const SKIP = /^(ANALYZE\b|INSERT\s+INTO\s+["'`[]?sqlite_stat)/i;

function scratchDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offsite-to-d1-'));
  const db = new DatabaseSync(path.join(dir, 'restore.db'), { enableForeignKeyConstraints: false });
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF');
  return { db, close: () => { try { db.close(); } finally { fs.rmSync(dir, { recursive: true, force: true }); } } };
}

function load(db, statement) {
  if (SKIP.test(statement)) return;
  try {
    db.exec(statement);
  } catch (err) {
    throw new Error(`The dump did not load at: ${statement.slice(0, 160)}${statement.length > 160 ? '…' : ''} (${err.message})`);
  }
}

/** The statements that rebuild a loaded database on D1, in order. */
export function* d1Statements(db) {
  const schema = db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid').all();
  const tables = schema.filter((o) => o.type === 'table' && !internal(o.name));
  const end = (s) => `${s.trim().replace(/;+\s*$/, '')};`;
  yield 'PRAGMA defer_foreign_keys = TRUE;';
  for (const t of tables) yield end(t.sql);
  for (const t of tables) for (const s of rowStatements(db, t)) yield end(s);
  // After the rows, as sqlite3's own .dump does: an index is built once, and
  // a trigger does not fire on the restore's own inserts.
  for (const o of schema) if (o.type !== 'table' && !internal(o.name) && !internal(o.tbl_name)) yield end(o.sql);
  if (schema.some((o) => o.name === 'sqlite_sequence')) {
    for (const { name, seq } of db.prepare('SELECT name, quote(seq) AS seq FROM sqlite_sequence').all()) {
      if (internal(name)) continue;
      yield `UPDATE sqlite_sequence SET seq = MAX(seq, ${seq}) WHERE name = ${literal(name)};`;
      yield `INSERT INTO sqlite_sequence (name, seq) SELECT ${literal(name)}, ${seq} WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = ${literal(name)});`;
    }
  }
}

/** The same, from the dump's text (small dumps; the command streams its file). */
export function* toD1Statements(dumpSql) {
  const scratch = scratchDatabase();
  try {
    const splitter = new StatementSplitter();
    for (const s of [...splitter.push(dumpSql), ...splitter.end()]) load(scratch.db, s);
    yield* d1Statements(scratch.db);
  } finally {
    scratch.close();
  }
}

// One table's rows: an INSERT each, and for a value too long to fit, the
// pieces that append it. The values are SQLite's own literals (quote()), so
// numbers, text and bytes come out exactly as they are stored.
function* rowStatements(db, table) {
  const cols = db.prepare('SELECT name, type, pk FROM pragma_table_xinfo(?) WHERE hidden = 0 ORDER BY cid').all(table.name);
  const withoutRowid = /WITHOUT\s+ROWID/i.test(table.sql.slice(table.sql.lastIndexOf(')')));
  const keys = cols.filter((c) => c.pk > 0);
  // A table whose key is not its rowid gets the rowid written too, so each
  // piece finds its row.
  const rowidAlias = keys.length === 1 && /^integer$/i.test(keys[0].type);
  const withRowid = !withoutRowid && !rowidAlias;
  const insert = `INSERT INTO ${ident(table.name)} (${[...(withRowid ? ['rowid'] : []), ...cols.map((c) => ident(c.name))].join(', ')}) VALUES `;
  const select = [withoutRowid ? 'NULL AS r' : 'rowid AS r', ...cols.map((c, i) => `quote(${ident(c.name)}) AS q${i}, typeof(${ident(c.name)}) AS t${i}`)].join(', ');
  for (const row of db.prepare(`SELECT ${select} FROM ${ident(table.name)}`).iterate()) {
    const values = cols.map((c, i) => row[`q${i}`]);
    const kinds = cols.map((c, i) => row[`t${i}`]);
    const later = [];
    const statement = () => `${insert}(${[...(withRowid ? [String(row.r)] : []), ...values].join(', ')})`;
    while (size(statement()) > ROOM) {
      let longest = -1;
      values.forEach((v, i) => {
        if ((kinds[i] === 'blob' || kinds[i] === 'text') && !later.includes(i) && (longest < 0 || v.length > values[longest].length)) longest = i;
      });
      if (longest < 0 || withoutRowid) throw new Error(`A row of ${table.name} is too long for one D1 statement and cannot be split`);
      later.push(longest);
      values[longest] = kinds[longest] === 'blob' ? "X''" : "''";
    }
    yield statement();
    for (const i of later) yield* pieces(db, table.name, cols[i].name, kinds[i], row.r);
  }
}

function* pieces(db, table, column, kind, rowid) {
  const t = ident(table);
  const c = ident(column);
  const { n } = db.prepare(`SELECT length(${c}) AS n FROM ${t} WHERE rowid = ?`).get(rowid);
  const step = kind === 'blob' ? BLOB_PIECE : TEXT_PIECE;
  const read = db.prepare(`SELECT quote(substr(${c}, ?, ?)) AS q FROM ${t} WHERE rowid = ?`);
  for (let at = 1; at <= n; at += step) {
    const piece = read.get(at, step, rowid).q;
    // || joins bytes as text; the CAST keeps the value a BLOB at every step.
    yield `UPDATE ${t} SET ${c} = ${kind === 'blob' ? `CAST(${c} || ${piece} AS BLOB)` : `${c} || ${piece}`} WHERE rowid = ${rowid}`;
  }
}

/**
 * Converts the dump file (`.sql`, or `.sql.gz`) into `to`. The output goes to
 * `to.part` first and takes its name only once it is whole, so a failure
 * leaves no half-written file behind.
 */
export async function convert(from, to) {
  const scratch = scratchDatabase();
  const part = `${to}.part`;
  let out = null;
  try {
    const splitter = new StatementSplitter();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let input = fs.createReadStream(from);
    if (from.endsWith('.gz')) input = input.pipe(zlib.createGunzip());
    for await (const chunk of input) for (const s of splitter.push(decoder.decode(chunk, { stream: true }))) load(scratch.db, s);
    for (const s of [...splitter.push(decoder.decode()), ...splitter.end()]) load(scratch.db, s);
    out = fs.openSync(part, 'w');
    let count = 0;
    let longest = 0;
    for (const s of d1Statements(scratch.db)) {
      fs.writeSync(out, `${s}\n`);
      count += 1;
      longest = Math.max(longest, size(s));
    }
    fs.closeSync(out);
    out = null;
    fs.renameSync(part, to);
    return { count, longest };
  } catch (err) {
    if (out !== null) fs.closeSync(out);
    fs.rmSync(part, { force: true });
    throw err;
  } finally {
    scratch.close();
  }
}

async function main() {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) {
    process.stderr.write('Usage: npm run offsite-to-d1 -- <aragocor-YYYY-MM-DD.sql.gz or .sql> <restore.sql>\n');
    process.exit(2);
  }
  try {
    const { count, longest } = await convert(from, to);
    process.stderr.write(`Wrote ${to}: ${count} statements, the longest ${longest} bytes (D1 takes up to ${D1_MAX_STATEMENT}).\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\nNothing was written to ${to}.\n`);
    process.exit(1);
  }
}

// Run as a command (also through a symlinked path), not when imported.
const isMain = () => { try { return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1] || '')).href; } catch { return false; } };
if (isMain()) main();
