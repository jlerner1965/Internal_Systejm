// The Worker's scheduled work, one job per hour of its own: the hourly cron
// (wrangler.toml) calls morningJob with the hour, because D1 allows 50 queries
// per invocation on the Free plan and the jobs together could pass that. The
// notifications sweep at 13:00 and 21:00 UTC, the Google Analytics pull at
// 14:00 when there is a key file and the Google script is not sending (the
// script runs by itself at script.google.com), the morning digest at 15:00
// (8am in California, 7am in winter), the going-cold nudges at 16:00, and the
// nightly backup into R2 from 10:00, a part an hour (backups.js).
// Kept out of index.js: a Worker's main module exports only its handlers.
import { sweep } from './notify.js';
import * as ga4 from './ga4.js';
import * as hub from './hub.js';
import * as backups from './backups.js';
import * as leads from './leads.js';
import { pruneLoginAttempts } from './login-attempts.js';

export async function morningJob(hourUtc) {
  await pruneLoginAttempts();
  await leads.enquiriesPastCap();
  if (hourUtc === 13 || hourUtc === 21) await sweep();
  if (hourUtc === 14) await ga4.morningPull();
  if (hourUtc === 15) await hub.digests();
  if (hourUtc === 16) await hub.goingCold();
  if (hourUtc >= backups.FIRST_HOUR && hourUtc < backups.FIRST_HOUR + backups.PARTS) await backups.nightlyPart(hourUtc - backups.FIRST_HOUR);
}
