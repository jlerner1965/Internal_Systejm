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
// The dump is read into an in-memory SQLite database (which has no such limit)
// and written back out to the second file; nothing is sent anywhere.
import fs from 'node:fs';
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

/** The statements that rebuild the dumped database on D1, in order. */
export function* toD1Statements(dumpSql) {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
  try {
    db.exec(dumpSql);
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
  } finally {
    db.close();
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

function main() {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) {
    process.stderr.write('Usage: npm run offsite-to-d1 -- <aragocor-YYYY-MM-DD.sql.gz or .sql> <restore.sql>\n');
    process.exit(2);
  }
  let dump = fs.readFileSync(from);
  if (from.endsWith('.gz')) dump = zlib.gunzipSync(dump);
  const out = fs.openSync(to, 'w');
  let count = 0;
  let longest = 0;
  try {
    for (const s of toD1Statements(dump.toString('utf8'))) {
      fs.writeSync(out, `${s}\n`);
      count += 1;
      longest = Math.max(longest, size(s));
    }
  } finally {
    fs.closeSync(out);
  }
  process.stderr.write(`Wrote ${to}: ${count} statements, the longest ${longest} bytes (D1 takes up to ${D1_MAX_STATEMENT}).\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
