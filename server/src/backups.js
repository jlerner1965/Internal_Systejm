// Nightly backups for this server: a clean copy of the database file into
// DATA_DIR/backups every night — the six-hourly job in app.js makes today's
// when it is missing — kept KEEP_DAYS, and each month's first for
// KEEP_MONTHS. The same rule as the Worker's copies in R2
// (worker/src/backups.js); Users & Access lists them for download.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { db, DATA_DIR } = require('./db');
const { today, addDays } = require('./validate');

const KEEP_DAYS = 30;
const KEEP_MONTHS = 12;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const FILE_RE = /^aragocor-(\d{4}-\d{2}-\d{2})\.db$/;
const dir = () => path.join(DATA_DIR, 'backups');

/**
 * A clean copy of the live database at `to` — safe while the app runs
 * (VACUUM INTO gives a consistent copy even in WAL mode) — without the keys
 * for outside services, which never leave in a backup (keys.js).
 */
function snapshot(to) {
  db.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`);
  const copy = new DatabaseSync(to);
  copy.exec('DELETE FROM connection_keys; VACUUM');
  copy.close();
}

/** Which days to keep: the last KEEP_DAYS, and each month's first for KEEP_MONTHS. */
function keepDays(days, day) {
  const keep = new Set(days.filter((d) => d > addDays(day, -KEEP_DAYS)));
  const firstOfMonth = new Map();
  for (const d of [...days].sort()) if (!firstOfMonth.has(d.slice(0, 7))) firstOfMonth.set(d.slice(0, 7), d);
  const yearAgo = addDays(day, -365 * KEEP_MONTHS / 12);
  for (const d of firstOfMonth.values()) if (d > yearAgo) keep.add(d);
  return keep;
}

function prune(day = today()) {
  if (!fs.existsSync(dir())) return [];
  const files = fs.readdirSync(dir()).filter((f) => FILE_RE.test(f));
  const keep = keepDays(files.map((f) => f.match(FILE_RE)[1]), day);
  const gone = files.filter((f) => !keep.has(f.match(FILE_RE)[1]));
  for (const f of gone) fs.rmSync(path.join(dir(), f), { force: true });
  return gone;
}

/** Tonight's copy, unless it is already made. The file path, or null. */
function nightly(day = today()) {
  fs.mkdirSync(dir(), { recursive: true });
  const file = path.join(dir(), `aragocor-${day}.db`);
  if (fs.existsSync(file)) return null;
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    snapshot(tmp);
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  prune(day);
  return file;
}

/** The copies held, newest first — the shape the Worker's list has. */
function listStored() {
  if (!fs.existsSync(dir())) return [];
  return fs.readdirSync(dir()).filter((f) => FILE_RE.test(f))
    .map((f) => {
      const { size } = fs.statSync(path.join(dir(), f));
      return { day: f.match(FILE_RE)[1], files: [{ name: f, size }], size, complete: true };
    })
    .sort((a, b) => b.day.localeCompare(a.day));
}

/** The path of a stored copy, for download — or null. */
function storedPath(day, name) {
  if (!DAY_RE.test(day) || name !== `aragocor-${day}.db`) return null;
  const file = path.join(dir(), name);
  return fs.existsSync(file) ? file : null;
}

module.exports = { KEEP_DAYS, KEEP_MONTHS, snapshot, keepDays, prune, nightly, listStored, storedPath };
