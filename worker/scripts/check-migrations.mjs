// Rehearses the next deploy's database changes before it happens, with no
// Cloudflare account involved. The deploy applies the new migration files,
// then schema.sql; a fresh install builds from schema.sql alone. Both must
// end up as the same database. When they differ, a column or index was added
// to SCHEMA without a migration (a fresh database would have it, the live one
// would not), or a migration changes something schema.sql does not know about;
// either way the deploy would leave the live database and the code disagreeing.
//
//   npm run check:migrations        (from worker/; CI runs it on every pull request)
//
// The base is the commit the change is measured against: the merge commit's
// first parent on a pull request, `before` on a push, HEAD^1 on a manual run,
// and origin/main when run locally. No base, no check: it fails rather than
// skips. It also refuses a change to a migration file the base already has,
// because wrangler tracks migrations by file name and never runs one twice.
//
// Until A5 adds a baseline, the live database may differ from the base schema
// in ways this cannot see: it rehearses the change, not the whole history.
// Built on node:sqlite alone, so it needs no npm package.
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workerDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = path.join(workerDir, '..');
const MIGRATIONS_DIR = 'worker/migrations';
const SCHEMA_FILE = 'server/src/schema.js';
const require = createRequire(import.meta.url);

const git = (...args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let tmp = null;
const cleanup = () => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); };
// One annotation per problem, the way GitHub reads it (::error file=…::…),
// plus a plain line for a person reading the log.
const annotate = (message, file) => console.log(`::error ${file ? `file=${file},` : ''}title=Migration rehearsal::${message}`);
function fail(message, file) {
  annotate(message, file);
  console.error(`\nMigration rehearsal FAILED: ${message}`);
  cleanup();
  process.exit(1);
}
// Whatever goes wrong outside the checks below (a tool missing, say) is
// still reported the same way, never as a bare stack trace.
process.on('uncaughtException', (err) => fail(`unexpected error: ${err.message}`));

// ---- 1. the base commit -----------------------------------------------------
function baseRef() {
  const event = process.env.GITHUB_EVENT_NAME;
  if (!event) return ['origin/main', 'origin/main (run locally)'];
  if (event === 'pull_request' || event === 'pull_request_target') return ['HEAD^1', "HEAD^1 (the merge commit's first parent)"];
  if (event === 'push') {
    let before = '';
    try { before = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).before || ''; } catch { /* no payload */ }
    if (!before || /^0+$/.test(before)) fail('the push event carries no usable `before` commit, so there is no base to rehearse from');
    return [before, 'github.event.before'];
  }
  return ['HEAD^1', `HEAD^1 (a ${event} run)`];
}
const [ref, why] = baseRef();
let base;
try {
  base = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
} catch {
  fail(`cannot resolve the base commit ${why}. In CI check out with fetch-depth: 0; locally, fetch origin first`);
}
const short = base.slice(0, 7);

// ---- 2. the base's schema.sql, into a temporary directory ----------------------
tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-migrations-'));
const baseTree = path.join(tmp, 'base');
fs.mkdirSync(baseTree);
try {
  const tar = execFileSync('git', ['archive', base, 'server/src'], { cwd: repoDir, maxBuffer: 64 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', baseTree], { input: tar });
} catch (err) {
  fail(`cannot read server/src at the base commit ${short}: ${err.message}`);
}
function schemaOf(root, label) {
  const file = path.join(root, SCHEMA_FILE);
  if (!fs.existsSync(file)) fail(`${label} has no ${SCHEMA_FILE}`);
  const { SCHEMA } = require(file);
  if (typeof SCHEMA !== 'string' || !SCHEMA.trim()) fail(`${label}: ${SCHEMA_FILE} exports no SCHEMA text`);
  return SCHEMA;
}
const baseSchema = schemaOf(baseTree, `the base commit ${short}`);
const headSchema = schemaOf(repoDir, 'this commit');
fs.writeFileSync(path.join(tmp, 'schema-base.sql'), baseSchema);
fs.writeFileSync(path.join(tmp, 'schema-head.sql'), headSchema);

// ---- 3. the migration files, and which ones are new ------------------------------
const byNumber = (a, b) => (parseInt(a, 10) - parseInt(b, 10)) || a.localeCompare(b);
const baseFiles = new Set(git('ls-tree', '-r', '--name-only', base, '--', MIGRATIONS_DIR).split('\n').filter(Boolean).map((p) => path.basename(p)));
const dir = path.join(workerDir, 'migrations');
const headFiles = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(byNumber) : [];

// 6. (checked early, before anything runs) a migration the base has must be
// exactly as merged: wrangler would never run the edited version, and the
// rehearsal would prove nothing.
for (const line of git('diff', '--name-status', '-M', base, '--', MIGRATIONS_DIR).split('\n').filter(Boolean)) {
  const [code, ...files] = line.split('\t');
  if (code.startsWith('A')) continue;
  const what = code.startsWith('M') ? 'changes' : code.startsWith('D') ? 'deletes' : code.startsWith('R') ? 'renames' : `${code}s`;
  fail(`${files[0]} is a migration the base commit already has, and this change ${what} it. wrangler tracks migrations by file name and never runs one twice, so add a new file instead`, files[0]);
}

// ---- 4. rehearse: base schema → new migrations → this commit's schema ---------------
function splitStatements(sql) {
  // Statement by statement, so an error can name the one that failed. Quotes
  // and comments are respected; the schema has no triggers, so a `;` outside
  // them always ends a statement.
  const out = [];
  let cur = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') { const end = sql.indexOf('\n', i); i = end === -1 ? sql.length : end + 1; cur += '\n'; continue; }
    if (ch === '/' && next === '*') { const end = sql.indexOf('*/', i + 2); i = end === -1 ? sql.length : end + 2; continue; }
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === ch) { if (sql[j + 1] === ch) { j += 2; continue; } break; }
        j += 1;
      }
      cur += sql.slice(i, j + 1); i = j + 1; continue;
    }
    if (ch === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; i += 1; continue; }
    cur += ch; i += 1;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const rehearsed = new DatabaseSync(path.join(tmp, 'rehearsed.db'));
try { rehearsed.exec(baseSchema); } catch (err) { fail(`the base commit's schema.sql does not load: ${err.message}`, SCHEMA_FILE); }
const applied = headFiles.filter((f) => !baseFiles.has(f));
for (const file of applied) {
  const sql = fs.readFileSync(path.join(dir, file), 'utf8');
  for (const statement of splitStatements(sql)) {
    try {
      rehearsed.exec(statement);
    } catch (err) {
      fail(`${file}: ${err.message} — in: ${statement.replace(/\s+/g, ' ').slice(0, 300)}`, `${MIGRATIONS_DIR}/${file}`);
    }
  }
}
try { rehearsed.exec(headSchema); } catch (err) { fail(`this commit's schema.sql does not load on top of the base and the migrations: ${err.message}`, SCHEMA_FILE); }

// ---- 5. a fresh database from this commit's schema alone, and the comparison ------
const fresh = new DatabaseSync(path.join(tmp, 'fresh.db'));
try { fresh.exec(headSchema); } catch (err) { fail(`this commit's schema.sql does not load on an empty database: ${err.message}`, SCHEMA_FILE); }

const norm = (s) => (s == null ? null : String(s).replace(/\s+/g, ' ').trim());
function checksOf(sql) {
  // Every CHECK (…) in the table's stored definition, column-level and
  // table-level alike, as a sorted list: column order does not matter.
  const out = [];
  const re = /\bCHECK\s*\(/gi;
  let m;
  while ((m = re.exec(sql || ''))) {
    const start = m.index + m[0].length;
    let depth = 1;
    let i = start;
    for (; i < sql.length && depth > 0; i++) {
      if (sql[i] === '(') depth += 1;
      else if (sql[i] === ')') depth -= 1;
    }
    out.push(norm(sql.slice(start, i - 1)));
  }
  return out.sort();
}
function describe(db) {
  const tables = {};
  for (const { name, sql } of db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all()) {
    const columns = {};
    for (const c of db.prepare(`PRAGMA table_info("${name}")`).all()) {
      columns[c.name] = { type: String(c.type || '').toUpperCase(), 'not null': c.notnull ? 1 : 0, default: norm(c.dflt_value), 'primary key': c.pk ? 1 : 0 };
    }
    const indexes = {}; // CREATE INDEX, by name
    const constraints = []; // UNIQUE and PRIMARY KEY constraints, by their columns (their auto-index names depend on order)
    for (const ix of db.prepare(`PRAGMA index_list("${name}")`).all()) {
      const cols = db.prepare(`PRAGMA index_info("${ix.name}")`).all().sort((a, b) => a.seqno - b.seqno).map((r) => r.name);
      if (ix.origin === 'c') {
        const ixSql = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?`).get(ix.name)?.sql || '';
        const where = ixSql.match(/\bWHERE\b([\s\S]*)$/i);
        indexes[ix.name] = { columns: cols.join(', '), unique: ix.unique ? 1 : 0, where: where ? norm(where[1]) : null };
      } else {
        constraints.push(`${ix.origin === 'pk' ? 'PRIMARY KEY' : 'UNIQUE'} (${cols.join(', ')})`);
      }
    }
    tables[name] = { columns, indexes, constraints: constraints.sort(), checks: checksOf(sql) };
  }
  return tables;
}

const A = `the base (${short}) plus the migrations`;
const B = "this commit's schema.sql";
const a = describe(rehearsed);
const b = describe(fresh);
const problems = [];
for (const t of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
  if (!a[t]) { problems.push(`table ${t} is in ${B} but not in ${A}: how did that happen? schema.sql is applied on top`); continue; }
  if (!b[t]) { problems.push(`table ${t} is in ${A} but not in ${B}. Tables are never dropped; put it back in SCHEMA`); continue; }
  for (const col of [...new Set([...Object.keys(a[t].columns), ...Object.keys(b[t].columns)])].sort()) {
    const ca = a[t].columns[col];
    const cb = b[t].columns[col];
    if (!ca) problems.push(`column ${t}.${col} is in ${B} but not in ${A}. Add a file to ${MIGRATIONS_DIR}/ with ALTER TABLE ${t} ADD COLUMN ${col} …`);
    else if (!cb) problems.push(`column ${t}.${col} is added by a migration but missing from SCHEMA in ${SCHEMA_FILE}. Add it to the table's CREATE TABLE too, with the same type and default`);
    else for (const k of Object.keys(cb)) if (ca[k] !== cb[k]) problems.push(`column ${t}.${col}: ${k} is ${JSON.stringify(ca[k])} in ${A} but ${JSON.stringify(cb[k])} in ${B}`);
  }
  for (const ix of [...new Set([...Object.keys(a[t].indexes), ...Object.keys(b[t].indexes)])].sort()) {
    const ia = a[t].indexes[ix];
    const ib = b[t].indexes[ix];
    if (!ia) problems.push(`index ${ix} on ${t} is in ${B} but not in ${A}: an index in a migration? It belongs in SCHEMA only, where schema.sql creates it`);
    else if (!ib) problems.push(`index ${ix} on ${t} is created by a migration but missing from SCHEMA in ${SCHEMA_FILE}`);
    else for (const k of Object.keys(ib)) if (ia[k] !== ib[k]) problems.push(`index ${ix} on ${t}: ${k} is ${JSON.stringify(ia[k])} in ${A} but ${JSON.stringify(ib[k])} in ${B}`);
  }
  if (a[t].constraints.join(' | ') !== b[t].constraints.join(' | ')) {
    problems.push(`table ${t}: UNIQUE / PRIMARY KEY constraints differ: [${a[t].constraints.join('; ')}] in ${A} but [${b[t].constraints.join('; ')}] in ${B}. A constraint cannot be added to a live table; skip that item and put it under "Needs James"`);
  }
  if (a[t].checks.join(' | ') !== b[t].checks.join(' | ')) {
    problems.push(`table ${t}: CHECK clauses differ: [${a[t].checks.join('; ')}] in ${A} but [${b[t].checks.join('; ')}] in ${B}. A CHECK cannot change additively (SQLite would rebuild the table); skip that item and put it under "Needs James"`);
  }
}
rehearsed.close();
fresh.close();

if (problems.length) {
  for (const p of problems) annotate(p, SCHEMA_FILE);
  console.error(`\nMigration rehearsal FAILED: ${problems.length} difference${problems.length === 1 ? '' : 's'} between ${A} and ${B}:`);
  for (const p of problems) console.error(`- ${p}`);
  cleanup();
  process.exit(1);
}
cleanup();
console.log(`Migration rehearsal passed: base ${short}, ${applied.length} new migration${applied.length === 1 ? '' : 's'}${applied.length ? ` (${applied.join(', ')})` : ''}, ${Object.keys(b).length} tables match.`);
