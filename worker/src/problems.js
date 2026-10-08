// Knowing when something breaks (WP-7). Unexpected server errors and the
// hourly jobs' runs are written down; whoever ticked "Something failed" on
// Settings → Notifications hears about them at most once an hour; Setup reads
// both. Errors only reached console.error before, and the nightly jobs left no
// trace: leads could stop arriving for two days with nobody told.
import { get, run } from './db.js';
import * as notify from './notify.js';
import { PARTS } from './backups.js';

export const sqlNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
export const ERROR_LOG_KEEP = 1000;

// The hourly jobs by the names their runs are recorded under, and what they
// are called on the page. Each backup part is a job of its own, so a part the
// runtime killed cannot hide behind the other's row.
export const backupJob = (part) => `backup_${part + 1}`;
const BACKUP_JOBS = Array.from({ length: PARTS }, (_, i) => backupJob(i));
export const JOBS = {
  login_attempts: 'Sign-in counters',
  enquiries: 'Website enquiry count',
  reminders: 'Reminders: unanswered enquiries and late sample feedback',
  sweep: 'Notifications sweep',
  ga4: 'Google Analytics pull',
  digests: 'Morning digest',
  going_cold: 'Going-cold nudges',
  ...Object.fromEntries(BACKUP_JOBS.map((job, i) => [job, `Nightly backup, part ${i + 1} of ${PARTS}`])),
  housekeeping: 'Housekeeping',
  website: 'Website check',
  website_files: 'Website files copy',
  vault_imports: 'Files sent with the code, onto Assets',
  heartbeat: 'Heartbeat',
  problems: 'Problems check',
};
// The ones that run once a day (the sweep twice): each should have a run in
// any 25 hours, once the system has been running that long.
export const DAILY_JOBS = ['sweep', 'ga4', 'digests', 'going_cold', ...BACKUP_JOBS, 'housekeeping', 'website'];
export const jobLabel = (job) => JOBS[job] || job;
const clip = (text, n) => String(text ?? '').slice(0, n);
const list = (items) => items.map((s) => `'${s}'`).join(', ');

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

// A daily job that last ran between 24.5 and 25.5 hours ago missed the run
// it was due within the last hour: said once, in the hour after. Only once
// the system has recorded runs for more than a day, and only for jobs that
// have run before (a new one has nothing to miss yet).
const JUST_MISSED_SQL = `
  SELECT group_concat(job, char(31)) FROM (
    SELECT job, MAX(finished_at) AS last_at FROM job_runs WHERE job IN (${list(DAILY_JOBS)}) GROUP BY job)
   WHERE last_at < datetime('now', '-1470 minutes') AND last_at >= datetime('now', '-1530 minutes')
     AND (SELECT MIN(finished_at) FROM job_runs) < datetime('now', '-25 hours')`;

/**
 * New errors, failed jobs, or a daily job that missed its run, since the last
 * alert (or the last day), if there was no alert in the last 50 minutes: one
 * email to whoever ticked "Something failed". The check runs at the end of each
 * hour's jobs, a little later some hours than others, so "an hour" is read as
 * 50 minutes, not to hold a new problem back until the hour after. One query
 * when there is nothing to say. The jobs stopping altogether cannot be said
 * from here (this runs in them): Setup shows it, and the heartbeat is for it.
 */
export async function raiseProblems() {
  const row = await get(`
    WITH last AS (SELECT MAX(created_at) AS raised FROM notifications WHERE event = 'system.problem'),
         since AS (SELECT COALESCE(raised, datetime('now', '-1 day')) AS t, raised FROM last)
    SELECT since.raised AS raised,
           since.raised >= datetime('now', '-50 minutes') AS recent,
           (SELECT COUNT(*) FROM error_log e, since s WHERE e.at > s.t) AS errors,
           (SELECT e.method || ' ' || e.path || ' — ' || replace(IFNULL(e.message, ''), char(10), ' ') FROM error_log e, since s WHERE e.at > s.t ORDER BY e.id DESC LIMIT 1) AS latest_error,
           (SELECT COUNT(*) FROM job_runs j, since s WHERE j.ok = 0 AND j.finished_at > s.t) AS failed,
           (SELECT group_concat(job || char(31) || replace(IFNULL(message, 'no message'), char(10), ' '), char(30))
              FROM (SELECT j.job, j.message FROM job_runs j, since s WHERE j.ok = 0 AND j.finished_at > s.t ORDER BY j.id DESC LIMIT 5)) AS failures,
           (${JUST_MISSED_SQL}) AS missed
      FROM since`);
  if (!row || row.recent) return null;
  const missed = String(row.missed || '').split('\u001f').filter(Boolean);
  if (!(row.errors || row.failed || missed.length)) return null;
  const parts = [
    row.errors && `${row.errors} server error${row.errors === 1 ? '' : 's'}`,
    row.failed && `${row.failed} failed job${row.failed === 1 ? '' : 's'}`,
    missed.length && `${missed.length} job${missed.length === 1 ? '' : 's'} that did not run`,
  ].filter(Boolean);
  const failures = String(row.failures || '').split('\u001e').filter(Boolean)
    .map((item) => { const [job, message] = item.split('\u001f'); return `- ${jobLabel(job)}: ${message}`; });
  await notify.notify('system.problem', {
    subject: `Something failed: ${parts.join(' and ')}`,
    body: [
      `Since ${row.raised ? `the last alert (${String(row.raised).slice(0, 16)} UTC)` : 'yesterday'}:`,
      row.errors ? `${row.errors} server error${row.errors === 1 ? '' : 's'}. The latest: ${row.latest_error}` : null,
      failures.length ? `Jobs that failed:\n${failures.join('\n')}` : null,
      missed.length ? `Due in the last hour and did not run: ${missed.map(jobLabel).join(', ')}.` : null,
      `Settings → Setup shows what is still wrong: ${notify.link('/setup')}`,
    ].filter(Boolean).join('\n\n'),
  });
  return parts.join(', ');
}

/**
 * The optional heartbeat (HEARTBEAT_URL): called once a day after the night's
 * jobs, and only when they succeeded, so a monitor outside Cloudflare alerts
 * when it stops hearing it. "Succeeded": no job failed since the last
 * heartbeat was tried, and, once the system has run for a day, every daily job
 * (each backup part too) has a successful run in the last 25 hours. A job the
 * runtime killed leaves no row, and would otherwise look like one that worked.
 */
export async function heartbeat(url) {
  const row = await get(`
    SELECT (SELECT COUNT(*) FROM job_runs WHERE ok = 0 AND job != 'heartbeat'
              AND finished_at > COALESCE((SELECT MAX(finished_at) FROM job_runs WHERE job = 'heartbeat'), datetime('now', '-1 day'))) AS failed,
           (SELECT MIN(finished_at) FROM job_runs) < datetime('now', '-25 hours') AS settled,
           (SELECT group_concat(job, char(31)) FROM (SELECT job FROM job_runs WHERE ok = 1 AND finished_at >= datetime('now', '-25 hours')
              AND job IN (${list(DAILY_JOBS)}) GROUP BY job)) AS ran`);
  if (row.failed) return `not sent: ${row.failed} job${row.failed === 1 ? '' : 's'} failed since the last heartbeat`;
  const ran = String(row.ran || '').split('\u001f');
  const missing = row.settled ? DAILY_JOBS.filter((j) => !ran.includes(j)) : [];
  if (missing.length) return `not sent: ${missing.map(jobLabel).join(', ')} did not run in the last day`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`the heartbeat address answered ${res.status}`);
  return 'sent';
}
