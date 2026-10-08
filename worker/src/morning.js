// The Worker's scheduled work, one job per hour of its own: the hourly cron
// (wrangler.toml) calls morningJob with the hour. On the Workers Paid plan D1
// allows 1,000 queries per invocation (50 on Free), and the smoke test holds
// each hour to 45 as a guard. The notifications sweep at 13:00 and 21:00 UTC,
// the Google Analytics pull at 14:00 when there is a key file and the Google
// script is not sending (the script runs by itself at script.google.com), the
// morning digest at 15:00 (8am in California, 7am in winter), the going-cold
// nudges at 16:00, and the nightly backup into R2 from 10:00, a part an hour
// (backups.js). Every hour: the sign-in counters' prune, the count of
// website enquiries past the hourly cap, and (in California's working hours)
// the reminders of unanswered enquiries and late sample feedback. At
// midnight UTC: housekeeping of the error log. At 12:00 UTC: the website
// check, which copies the website's files into R2 (website.js); in any other
// hour with files still waiting, the next batch of them. In any other hour
// but the backup's, the next file sent with the code for Assets, one an hour
// (vault-imports.js). At 16:00, after the night's last job: the optional
// heartbeat.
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
import * as website from './website.js';
import * as vaultImports from './vault-imports.js';
import { reminders } from './reminders.js';
import { currentEnv } from './db.js';
import { pruneLoginAttempts } from './login-attempts.js';
import { sqlNow, recordRuns, trimLogs, raiseProblems, heartbeat, backupJob } from './problems.js';

// The last of the night's jobs; the optional heartbeat follows it.
export const HEARTBEAT_HOUR = 16;
export const HOUSEKEEPING_HOUR = 0;

const heartbeatUrl = () => {
  try { return String(currentEnv().HEARTBEAT_URL || '').trim() || null; } catch { return null; }
};

// The Google Analytics pull reports a failure instead of throwing it (the
// Website analytics page shows it); as a job, a failure is a failure.
async function analyticsPull() {
  const r = await ga4.morningPull();
  if (r && r.ok === false) throw new Error(r.message || 'the pull failed');
  return r?.message ?? null;
}

async function backupPart(part) {
  const done = await backups.nightlyPart(part);
  if (!done) throw new Error('No backup was written: the R2 bucket (VAULT) is not bound');
  return `${done.rows} rows`;
}

export async function morningJob(hourUtc) {
  let runs = [];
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
  // Unanswered enquiries and late sample feedback, in working hours
  // (reminders.js); not in the morning digest's hour, which has its own work.
  if (hourUtc !== 15) await job('reminders', () => reminders());
  if (hourUtc === 13 || hourUtc === 21) await job('sweep', sweep);
  if (hourUtc === 14) await job('ga4', analyticsPull);
  if (hourUtc === 15) await job('digests', hub.digests);
  if (hourUtc === 16) await job('going_cold', hub.goingCold);
  const backupHour = hourUtc >= backups.FIRST_HOUR && hourUtc < backups.FIRST_HOUR + backups.PARTS;
  if (backupHour) {
    const part = hourUtc - backups.FIRST_HOUR;
    await job(backupJob(part), () => backupPart(part));
  }
  if (hourUtc === HOUSEKEEPING_HOUR) await job('housekeeping', trimLogs);
  if (hourUtc === website.WEBSITE_HOUR) await job('website', website.check);
  else if (await website.hasWaiting()) await job('website_files', website.copyWaiting);
  // One file an hour, never beside a backup part or the website's files: each
  // of those is an hour's work already.
  else if (!backupHour && await vaultImports.hasWaiting()) await job('vault_imports', vaultImports.copyWaiting);
  // Written before what follows reads them.
  await writeRuns(runs);
  // The heartbeat looks at the day's runs, and its own row goes in before the
  // problems check, so a heartbeat that failed is in this hour's alert.
  const url = hourUtc === HEARTBEAT_HOUR ? heartbeatUrl() : null;
  if (url) {
    runs = [];
    await job('heartbeat', () => heartbeat(url));
    await writeRuns(runs);
  }
  runs = [];
  await job('problems', raiseProblems);
  await writeRuns(runs);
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
