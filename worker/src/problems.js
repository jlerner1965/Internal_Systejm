// Knowing when something breaks (WP-7). Unexpected server errors and the
// hourly jobs' runs are written down; whoever ticked "Something failed" on
// Settings → Notifications hears about them at most once an hour; Setup reads
// both. Errors only reached console.error before, and the nightly jobs left no
// trace: leads could stop arriving for two days with nobody told.
import { get, run } from './db.js';
import * as notify from './notify.js';

export const sqlNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
export const ERROR_LOG_KEEP = 1000;

// The hourly jobs by the names their runs are recorded under, and what they
// are called on the page. The daily ones are those Setup expects every day.
export const JOBS = {
  login_attempts: 'Sign-in counters',
  enquiries: 'Website enquiry count',
  sweep: 'Notifications sweep',
  ga4: 'Google Analytics pull',
  digests: 'Morning digest',
  going_cold: 'Going-cold nudges',
  backup: 'Nightly backup',
  housekeeping: 'Housekeeping',
  heartbeat: 'Heartbeat',
  problems: 'Problems check',
};
export const DAILY_JOBS = ['sweep', 'ga4', 'digests', 'going_cold', 'backup', 'housekeeping'];
export const jobLabel = (job) => JOBS[job] || job;
const clip = (text, n) => String(text ?? '').slice(0, n);

/**
 * One unexpected error, as the error handler saw it: the method, the path
 * without its query string, the status and the error's message. Never the
 * request's body. Best effort: a database that cannot take the row (it may be
 * the very thing failing) must not turn a 500 into something worse.
 */
export async function recordError({ method, path, status = 500, message }) {
  try {
    await run('INSERT INTO error_log (at, method, path, status, message) VALUES (?, ?, ?, ?, ?)',
      sqlNow(), clip(method, 10), clip(path, 200), status, clip(message, 500));
  } catch (err) {
    console.error('could not record the error:', err);
  }
}

/** The runs of one hour's jobs, in one statement. */
export async function recordRuns(runs) {
  if (!runs.length) return;
  await run(
    `INSERT INTO job_runs (job, started_at, finished_at, ok, message) VALUES ${runs.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
    ...runs.flatMap((r) => [r.job, r.started, r.finished, r.ok ? 1 : 0, r.message == null ? null : clip(r.message, 500)])
  );
}

/** The error log keeps its newest rows. */
export async function trimLogs() {
  const r = await run('DELETE FROM error_log WHERE id <= (SELECT id FROM error_log ORDER BY id DESC LIMIT 1 OFFSET ?)', ERROR_LOG_KEEP);
  return r.changes ? `${r.changes} old error rows removed` : null;
}

/**
 * New errors or failed jobs since the last alert, if there was none in the
 * last hour: one email to whoever ticked "Something failed". One query when
 * there is nothing to say.
 */
export async function raiseProblems() {
  const row = await get(`
    WITH last AS (SELECT MAX(created_at) AS raised FROM notifications WHERE event = 'system.problem'),
         since AS (SELECT COALESCE(raised, datetime('now', '-1 day')) AS t, raised FROM last)
    SELECT since.raised AS raised,
           since.raised >= datetime('now', '-1 hour') AS recent,
           (SELECT COUNT(*) FROM error_log e, since s WHERE e.at > s.t) AS errors,
           (SELECT e.method || ' ' || e.path || ' — ' || IFNULL(e.message, '') FROM error_log e, since s WHERE e.at > s.t ORDER BY e.id DESC LIMIT 1) AS latest_error,
           (SELECT COUNT(*) FROM job_runs j, since s WHERE j.ok = 0 AND j.finished_at > s.t) AS failed,
           (SELECT group_concat(job || ': ' || IFNULL(message, 'no message'), char(10))
              FROM (SELECT j.job, j.message FROM job_runs j, since s WHERE j.ok = 0 AND j.finished_at > s.t ORDER BY j.id DESC LIMIT 5)) AS failures
      FROM since`);
  if (!row || row.recent || !(row.errors || row.failed)) return null;
  const parts = [
    row.errors && `${row.errors} server error${row.errors === 1 ? '' : 's'}`,
    row.failed && `${row.failed} failed job${row.failed === 1 ? '' : 's'}`,
  ].filter(Boolean);
  const failures = String(row.failures || '').split('\n').filter(Boolean)
    .map((line) => { const at = line.indexOf(': '); return `- ${jobLabel(line.slice(0, at))}: ${line.slice(at + 2)}`; });
  await notify.notify('system.problem', {
    subject: `Something failed: ${parts.join(' and ')}`,
    body: [
      `Since ${row.raised ? `the last alert (${String(row.raised).slice(0, 16)} UTC)` : 'yesterday'}:`,
      row.errors ? `${parts[0]}. The latest: ${row.latest_error}` : null,
      failures.length ? `Jobs that failed:\n${failures.join('\n')}` : null,
      `Settings → Setup shows what is still wrong: ${notify.link('/setup')}`,
    ].filter(Boolean).join('\n\n'),
  });
  return parts.join(', ');
}

/**
 * The optional heartbeat (HEARTBEAT_URL): called once a day after the night's
 * jobs, and only if none failed, so a monitor outside Cloudflare alerts when it
 * stops hearing it.
 */
export async function heartbeat(url) {
  const failed = (await get(`SELECT COUNT(*) AS c FROM job_runs WHERE ok = 0 AND finished_at >= datetime('now', '-1 day')`)).c;
  if (failed) return `not sent: ${failed} job${failed === 1 ? '' : 's'} failed in the last day`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`the heartbeat address answered ${res.status}`);
  return 'sent';
}
