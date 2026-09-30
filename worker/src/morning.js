// The Worker's scheduled work, one job per hour of its own: the hourly cron
// (wrangler.toml) calls morningJob with the hour, because D1 allows 50 queries
// per invocation on the Free plan and the jobs together could pass that. The
// notifications sweep at 13:00 and 21:00 UTC, the Google Analytics pull at
// 14:00 when there is a key file and the Google script is not sending (the
// script runs by itself at script.google.com), the morning digest at 15:00
// (8am in California, 7am in winter), the going-cold nudges at 16:00, and the
// nightly backup into R2 from 10:00, a part an hour (backups.js). Every hour:
// the sign-in counters' prune and the count of website enquiries past the
// hourly cap. At midnight UTC: housekeeping of the error log.
//
// Each job runs on its own (WP-7): a failing one is written down with its
// message and never stops the next; every run lands in job_runs, where Setup
// reads whether every nightly job ran, and the last step of each hour tells
// whoever ticked "Something failed", at most once an hour (problems.js).
// Kept out of index.js: a Worker's main module exports only its handlers.
import { sweep } from './notify.js';
import * as ga4 from './ga4.js';
import * as hub from './hub.js';
import * as backups from './backups.js';
import * as leads from './leads.js';
import { currentEnv } from './db.js';
import { pruneLoginAttempts } from './login-attempts.js';
import { sqlNow, recordRuns, trimLogs, raiseProblems, heartbeat } from './problems.js';

// The last of the night's jobs; the optional heartbeat follows it.
export const HEARTBEAT_HOUR = 16;
export const HOUSEKEEPING_HOUR = 0;

const heartbeatUrl = () => {
  try { return String(currentEnv().HEARTBEAT_URL || '').trim() || null; } catch { return null; }
};

export async function morningJob(hourUtc) {
  const runs = [];
  const job = async (name, fn) => {
    const started = sqlNow();
    try {
      const said = await fn();
      runs.push({ job: name, started, finished: sqlNow(), ok: true, message: typeof said === 'string' ? said : null });
    } catch (err) {
      console.error(`job ${name} failed:`, err);
      runs.push({ job: name, started, finished: sqlNow(), ok: false, message: err?.message || String(err) });
    }
  };
  await job('login_attempts', pruneLoginAttempts);
  await job('enquiries', leads.enquiriesPastCap);
  if (hourUtc === 13 || hourUtc === 21) await job('sweep', sweep);
  if (hourUtc === 14) await job('ga4', ga4.morningPull);
  if (hourUtc === 15) await job('digests', hub.digests);
  if (hourUtc === 16) await job('going_cold', hub.goingCold);
  if (hourUtc >= backups.FIRST_HOUR && hourUtc < backups.FIRST_HOUR + backups.PARTS) {
    const part = hourUtc - backups.FIRST_HOUR;
    await job('backup', async () => { await backups.nightlyPart(part); return `part ${part + 1} of ${backups.PARTS}`; });
  }
  if (hourUtc === HOUSEKEEPING_HOUR) await job('housekeeping', trimLogs);
  // Written before the check, so the check sees this hour's failures too.
  await writeRuns(runs);
  const url = hourUtc === HEARTBEAT_HOUR ? heartbeatUrl() : null;
  const after = [];
  const later = async (name, fn) => { runs.length = 0; await job(name, fn); after.push(...runs); };
  if (url) await later('heartbeat', () => heartbeat(url));
  await later('problems', raiseProblems);
  await writeRuns(after);
}

// Writing the runs down must not become the hour's failure: if D1 cannot take
// them, the console has them.
async function writeRuns(runs) {
  try {
    await recordRuns(runs);
  } catch (err) {
    console.error('could not record the job runs:', err, runs);
  }
}
