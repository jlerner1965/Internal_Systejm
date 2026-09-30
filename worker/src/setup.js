// Setup — the Worker port of server/src/setup.js: the same checks and words
// (composeSetup is the server's, line for line, apart from WP-7's two checks
// and its shorter website silence; server/test/setup.test.js holds the rest
// the same), the facts read from D1 and R2 at once.
import * as keys from './keys.js';
import * as notify from './notify.js';
import * as ga4 from './ga4.js';
import * as ads from './ads.js';
import * as hub from './hub.js';
import * as backups from './backups.js';
import { get, all, currentEnv } from './db.js';
import { today } from './validate.js';
import { DAILY_JOBS, jobLabel } from './problems.js';

const CHAT_NAMES = { slack: 'Slack', google: 'Google Chat', teams: 'Microsoft Teams', discord: 'Discord' };
export const MANUAL = ['passwords'];
// The groups the page shows; the first two are what "done" counts.
const COUNTED = ['essentials', 'team'];

const hoursSince = (utc) => (Date.now() - Date.parse(`${String(utc).replace(' ', 'T')}Z`)) / 36e5;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${String(from).slice(0, 10)}T00:00:00Z`)) / 864e5);

async function manualMarks() {
  try {
    const marks = JSON.parse((await notify.setting('setup_manual')) || '{}');
    return marks && typeof marks === 'object' ? marks : {};
  } catch {
    return {};
  }
}

/** An admin confirms (or takes back) a step the system cannot see. */
export async function setManual(key, done, user) {
  if (!MANUAL.includes(key)) return false;
  const marks = await manualMarks();
  if (done) marks[key] = { at: new Date().toISOString().slice(0, 19).replace('T', ' '), by: user.full_name };
  else delete marks[key];
  await notify.setSetting('setup_manual', JSON.stringify(marks), user.id);
  return true;
}

// How the website comes in: 'vercel', 'vercel+key' (its token, with the key
// beside it), 'key' (before it said, always the key), or null if it never
// has. Once it has come in signed, the key speaks for it no more: a lead with
// the key alone is another form tool's, or anyone's who read the key on
// Vercel, and must not say the website has stopped signing. And the key it
// sent beside its token no longer works once a new one is made after it.
export function wayIn(f) {
  const via = f.inboundVia || (f.inboundLast || f.inboundCheckedAt ? 'key' : null);
  const viaAt = f.inboundCheckedAt || f.inboundLast;
  if (via === 'vercel+key') return f.inboundKeyAt && f.inboundKeyAt > viaAt ? 'vercel' : via;
  return f.inboundSignedSince ? 'vercel' : via;
}

/**
 * The checks, from what each one reads. Kept apart from the reading so the
 * Worker's port shares the words exactly: `facts` is plain data.
 */
export function composeSetup(f) {
  const items = [];
  const add = (item) => items.push({ at: null, at_label: null, manual: false, ...item });

  // Email: the key, and whether the last attempt went.
  add({
    key: 'mail', group: 'essentials', title: 'Email goes out', link: '/notify', link_label: 'Settings → Notify',
    state: !f.mailKey ? 'todo' : f.lastMail?.status === 'failed' ? 'warn' : 'done',
    detail: !f.mailKey ? 'Not connected — alerts are only logged, and quotes cannot be emailed from here'
      : f.lastMail?.status === 'failed' ? `The last email did not go: ${f.lastMail.error || 'no reason given'}`
        : `Sending as ${f.sender}`,
    at: f.mailKey ? f.lastSent : null, at_label: 'last sent',
  });

  // Somebody hears about a new lead.
  const onLeads = f.recipients.filter((r) => r.events.includes('lead.new'));
  add({
    key: 'alerts', group: 'essentials', title: 'Someone is told about new leads', link: '/notify', link_label: 'Settings → Notify',
    state: onLeads.length ? 'done' : f.recipients.length ? 'warn' : 'todo',
    detail: onLeads.length
      ? `${onLeads.map((r) => r.name).join(', ')} ${onLeads.length === 1 ? 'hears' : 'hear'} about new leads${f.recipients.length > onLeads.length ? ` · ${f.recipients.length} people get alerts in all` : ''}`
      : f.recipients.length ? `${f.recipients.length === 1 ? 'One person gets' : `${f.recipients.length} people get`} alerts, but nobody hears about new leads`
        : 'Nobody gets alerts yet — add the people who should',
  });

  // The website reaches here: a lead, or its daily check. It proves itself with
  // a token Vercel signs; the key only matters if it has never come in signed
  // (wayIn). Signed, the key it had before must go — deleted on Vercel and
  // replaced here — or any preview deployment can still get in with it: while
  // it still sends it beside the token, or the key is older than its first
  // signed request. And the check comes every morning: a morning can be
  // missed, two in a row cannot.
  const heard = [f.inboundLast, f.inboundCheckedAt].filter(Boolean).sort().pop() || null;
  const viaAt = f.inboundCheckedAt || f.inboundLast;
  const via = wayIn(f);
  const signed = via === 'vercel' || via === 'vercel+key';
  const rotatedSince = heard && !signed && f.inboundKeyAt && f.inboundKeyAt > viaAt;
  // A missed morning is enough to say so (WP-7): 26 hours, not two days.
  const quietSite = f.inboundCheckedAt && hoursSince(f.inboundCheckedAt) > 26;
  const keyOnVercel = via === 'vercel+key';
  const oldKey = f.inboundSignedSince && f.inboundKeyAt && f.inboundKeyAt < f.inboundSignedSince;
  add({
    key: 'website', group: 'essentials', title: 'Website leads arrive', link: '/notify', link_label: 'Settings → Notify',
    state: !heard ? 'todo' : rotatedSince || quietSite || keyOnVercel || oldKey ? 'warn' : 'done',
    detail: !heard ? 'The website has not reached the system yet — it checks in by itself each morning, and this ticks when it does'
      : rotatedSince ? 'The key was changed after the website last came in with it — put the new one in INTERNAL_LEADS_KEY on Vercel'
        : quietSite ? 'The website’s morning check has not come in for over a day — www.aragocorminerals.com/api/health says why, under checks.internal'
          : keyOnVercel ? 'INTERNAL_LEADS_KEY is still set on Vercel — delete it there, then make a new key'
            : oldKey ? 'The website no longer needs the key, but the one it had still works — delete INTERNAL_LEADS_KEY on Vercel, then make a new key'
              : signed ? 'The website’s form reaches the system — Vercel signs each request, so there is no key to keep in step'
                : 'The website’s form reaches the system',
    how: rotatedSince ? 'website_key' : quietSite ? 'website_quiet' : keyOnVercel || oldKey ? 'website_old_key' : 'website',
    at: heard, at_label: 'last heard from',
  });

  // Google Analytics: the Google script (no key file), or a key file. The
  // script counts as quiet with no run here at all, too: a restored backup
  // keeps the account it sent as, but not its runs or its key.
  const ga = f.ga;
  const byScript = ga.mode === 'script';
  const gaUnheard = byScript && !ga.last_run;
  const gaQuiet = byScript && ga.last_run ? hoursSince(ga.last_run.ran_at) > 36 : false;
  add({
    key: 'analytics', group: 'essentials', title: 'Google Analytics fills in by itself', link: '/marketing/website', link_label: 'Marketing → Website analytics',
    state: !ga.mode ? 'todo' : gaUnheard || gaQuiet ? 'warn' : ga.last_run && !ga.last_run.ok ? 'warn' : ga.configured && ga.last_run?.ok ? 'done' : 'todo',
    detail: !ga.mode ? 'Not connected yet — a Google script connects it, no key file needed'
      : !ga.property_id ? 'The GA4 property id is missing'
        : gaUnheard ? 'The Google script has not sent anything yet — copy it again, paste it over the old one at script.google.com and run setUp'
          : ga.last_run && !ga.last_run.ok ? `The last pull failed: ${ga.last_run.message}`
            : gaQuiet ? 'The Google script has not sent anything for over a day — script.google.com → the project → Executions shows why'
              : !ga.last_run ? 'The key is set — press Sync now to check it works'
                : byScript ? `Reading through the Google script${ga.script_account ? `, as ${ga.script_account}` : ''}`
                  : `Reading as ${ga.account_email}`,
    at: ga.last_run?.ok ? ga.last_run.ran_at : null, at_label: 'last pull',
  });

  // Google Ads: the script runs, and what it found in the account.
  const ad = f.ads;
  const quiet = ad.last_run ? hoursSince(ad.last_run.ran_at) > 36 : false;
  add({
    key: 'ads', group: 'essentials', title: 'Google Ads syncs every day', link: '/marketing/ads', link_label: 'Marketing → Google Ads',
    state: !ad.connected ? 'todo' : quiet || !ad.last_run.ok ? 'warn' : 'done',
    detail: !ad.connected ? 'The script is not in Google Ads yet'
      : quiet ? 'The script has not run for over a day — Google Ads → Tools → Bulk actions → Scripts shows why'
        : !ad.last_run.ok ? `The last sync had problems: ${ad.last_run.message}`
          : `${ad.account?.name || 'Google Ads'}${ad.account?.id ? ` (${ad.account.id})` : ''}`,
    at: ad.last_run?.ran_at || null, at_label: 'last sync',
  });
  let actionsState;
  let actionsDetail;
  if (!ad.connected) {
    actionsState = 'todo';
    actionsDetail = 'The script makes the conversion actions and turns auto-tagging on by itself, on its first real run';
  } else if (!ad.checks) {
    actionsState = 'warn';
    actionsDetail = 'Paste the script in again (Script & settings → Copy the script): the new one sets up the conversion actions and auto-tagging by itself';
  } else {
    const missing = ad.checks.actions.filter((a) => !a.found)
      .map((a) => (a.near ? `“${a.name}” (Google Ads has “${a.near}” — make the two names match)` : `“${a.name}”`));
    const wrong = ad.checks.actions.filter((a) => a.found && !a.ok).map((a) => `“${a.name}”`);
    const problems = [
      missing.length && `not in Google Ads: ${missing.join(', ')}`,
      wrong.length && `not an enabled “conversions from clicks” import: ${wrong.join(', ')}`,
      ad.checks.auto_tagging === false && 'auto-tagging is off',
    ].filter(Boolean);
    actionsState = problems.length ? 'warn' : 'done';
    actionsDetail = problems.length ? `${problems.join('; ')}` : 'All four conversion actions are ready, and auto-tagging is on';
  }
  add({
    key: 'ads_actions', group: 'essentials', title: 'Won business can reach Google', link: '/marketing/ads', link_label: 'Marketing → Google Ads',
    state: actionsState, detail: actionsDetail,
  });

  // Nightly backups, judged by the newest night saved whole (WP-8): a night
  // missing a part could not be restored. The newest night, still missing a
  // part after every part was due, is said as well (backups.js).
  const age = f.latestBackup ? daysBetween(f.latestBackup, f.today) : null;
  const brokenNight = f.partialBackup || null;
  add({
    key: 'backups', group: 'essentials', title: 'A backup is made every night', link: '/users', link_label: 'Settings → Users & Access',
    state: !f.latestBackup ? (brokenNight ? 'warn' : 'todo') : age > 2 || brokenNight ? 'warn' : 'done',
    detail: !f.latestBackup ? (brokenNight ? `No night has been saved whole yet — the night of ${brokenNight} is missing a part; download one by hand` : 'The first is made tonight, by itself')
      : age > 2 ? `The latest whole one is ${age} days old — the nightly job may have stopped; download one by hand`
        : brokenNight ? `The night of ${brokenNight} is missing a part — the latest whole one is ${f.latestBackup}`
          : 'Kept 30 days, and the first whole night of each month for a year',
    at: f.latestBackup, at_label: 'latest',
  });

  // Server errors, and the hourly jobs (WP-7, problems.js).
  const errs = f.errors || { n: 0 };
  add({
    key: 'errors', group: 'essentials', title: 'No server errors in the last 24 hours', link: null,
    state: errs.n ? 'warn' : 'done',
    detail: errs.n
      ? `${errs.n} in the last day — the latest: ${errs.latest}`
      : 'Every request in the last day was answered without one',
    at: errs.n ? errs.latestAt : null, at_label: 'latest',
  });
  const jobs = f.jobs || { runs: [] };
  // The job that failed most recently first.
  const failed = jobs.runs.filter((r) => r.failed > 0).sort((a, b) => String(b.failedAt).localeCompare(String(a.failedAt)));
  const stale = jobs.lastAt && hoursSince(jobs.lastAt) > 2;
  const settled = jobs.firstAt && hoursSince(jobs.firstAt) > 25;
  const missing = settled ? DAILY_JOBS.filter((j) => !jobs.runs.some((r) => r.job === j)) : [];
  add({
    key: 'jobs', group: 'essentials', title: 'Every nightly job ran', link: null,
    state: !jobs.firstAt ? 'todo' : failed.length || stale || missing.length ? 'warn' : 'done',
    detail: !jobs.firstAt ? 'The hourly jobs report here from their first run — within the hour'
      : failed.length ? `${failed.map((r) => jobLabel(r.job)).join(', ')} failed in the last day: ${failed[0].failure || 'no message'}`
        : stale ? `The hourly jobs have not run since ${String(jobs.lastAt).slice(0, 16)} UTC`
          : missing.length ? `${missing.map(jobLabel).join(', ')} did not run in the last day`
            : 'Every job of the last day ran, and the hourly ones are running',
    how: failed.length ? 'jobs_failed' : stale ? 'jobs_stopped' : missing.length ? 'jobs_missing' : 'jobs',
    at: jobs.lastAt, at_label: 'last run',
  });

  // The team.
  const noEmail = f.team.filter((p) => !p.email);
  add({
    key: 'emails', group: 'team', title: 'Everyone has an email on their profile', link: '/users', link_label: 'Settings → Users & Access',
    state: noEmail.length ? 'todo' : 'done',
    detail: noEmail.length
      ? `${f.team.length - noEmail.length} of ${f.team.length} — still without one: ${noEmail.map((p) => p.full_name).join(', ')}`
      : `All ${f.team.length} — mentions, tasks, the morning email and replies to quotes reach them`,
  });
  add({
    key: 'passwords', group: 'team', title: 'Nobody signs in with a starter password', link: '/users', link_label: 'Settings → Users & Access', manual: true,
    state: f.marks.passwords ? 'done' : 'todo',
    detail: f.marks.passwords ? `Confirmed by ${f.marks.passwords.by}`
      : 'Each person changes theirs with the key icon at the foot of the menu; then an admin confirms it here',
    at: f.marks.passwords?.at || null, at_label: 'on',
  });

  // Nice to have.
  add({
    key: 'chat', group: 'optional', title: 'The team chat hears the big moments', link: '/notify', link_label: 'Settings → Notify',
    state: f.chat.chat_configured ? 'done' : 'todo',
    detail: f.chat.chat_configured ? `Posting to ${CHAT_NAMES[f.chat.chat_kind] || 'the channel'}` : 'Slack, Google Chat, Teams or Discord — optional',
  });

  // The person looking.
  add({
    key: 'my_email', group: 'you', title: 'Your email', link: '/profile', link_label: 'Your profile',
    state: f.myEmail ? 'done' : 'todo',
    detail: f.myEmail || 'Add it so mentions, tasks and replies from customers reach you',
  });

  const counted = items.filter((i) => COUNTED.includes(i.group));
  const done = counted.filter((i) => i.state === 'done').length;
  return { items, done, total: counted.length, left: counted.length - done };
}

// The sender a wrangler secret sets wins over the one on the page, as when mail goes out.
const envSender = () => { try { return currentEnv().NOTIFY_FROM || null; } catch { return null; } };

// When the website last came in with a lead and with its daily check, how it
// proved itself, when it first came in signed by Vercel, and when the key was
// made (never the key itself). The way is the check's whenever there is one:
// only the website's signed check is noted, while a lead may be another form
// tool's, with the key. One query.
const INBOUND_SQL = `SELECT key, value FROM settings WHERE key IN ('inbound_last_at', 'inbound_last_via', 'inbound_checked_at', 'inbound_checked_via', 'inbound_signed_since')
  UNION ALL SELECT 'inbound_key_at', updated_at FROM connection_keys WHERE name = 'inbound_key'`;
export function inboundFacts(rows) {
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const last = s.inbound_last_at || null;
  const checked = s.inbound_checked_at || null;
  return {
    inboundLast: last,
    inboundCheckedAt: checked,
    inboundVia: (checked ? s.inbound_checked_via : s.inbound_last_via) || null,
    inboundSignedSince: s.inbound_signed_since || null,
    inboundKeyAt: s.inbound_key_at || null,
  };
}

// Settings → Notify says from this whether the website uses the key.
export const websiteVia = async () => wayIn(inboundFacts(await all(INBOUND_SQL)));

// Server errors in the last day, and the hourly jobs' runs (WP-7): three
// queries, all small (error_log keeps 1,000 rows; job_runs is indexed by when).
const ERRORS_SQL = `SELECT COUNT(*) AS n, MAX(at) AS latest_at,
    (SELECT method || ' ' || path || ' — ' || IFNULL(message, '') FROM error_log WHERE at >= datetime('now', '-1 day') ORDER BY id DESC LIMIT 1) AS latest
  FROM error_log WHERE at >= datetime('now', '-1 day')`;
const JOBS_SQL = `SELECT job, MAX(finished_at) AS last_at, SUM(ok = 0 AND finished_at >= datetime('now', '-1 day')) AS failed,
    MAX(CASE WHEN ok = 0 THEN finished_at END) AS failed_at,
    (SELECT f.message FROM job_runs f WHERE f.job = j.job AND f.ok = 0 AND f.finished_at >= datetime('now', '-1 day') ORDER BY f.id DESC LIMIT 1) AS failure
  FROM job_runs j WHERE finished_at >= datetime('now', '-25 hours') GROUP BY job`;
// Two scalar reads, so each is one step down the index rather than a scan.
const JOBS_SPAN_SQL = 'SELECT (SELECT MIN(finished_at) FROM job_runs) AS first_at, (SELECT MAX(finished_at) FROM job_runs) AS last_at';

export async function setupStatus(user) {
  const [lastMail, lastSent, mailKey, sender, recipients, inbound, ga, adsStatus, stored, team, marks, chat, me, errors, jobRuns, jobSpan] = await Promise.all([
    get(`SELECT status, error, created_at FROM notifications WHERE status IN ('sent', 'failed') ORDER BY id DESC LIMIT 1`),
    get(`SELECT created_at FROM notifications WHERE status = 'sent' ORDER BY id DESC LIMIT 1`),
    keys.keyValue('resend_api_key'),
    notify.setting('notify_from'),
    notify.recipients(),
    all(INBOUND_SQL),
    ga4.status(),
    ads.status(),
    backups.listStored(),
    hub.people(),
    manualMarks(),
    notify.chatStatus(),
    hub.person(user.id),
    get(ERRORS_SQL),
    all(JOBS_SQL),
    get(JOBS_SPAN_SQL),
  ]);
  const wholeNight = stored.find((b) => b.complete)?.day || null;
  return composeSetup({
    mailKey: !!mailKey,
    sender: envSender() || sender,
    lastMail: lastMail || null,
    lastSent: lastSent?.created_at || null,
    recipients: recipients.filter((r) => r.active),
    ...inboundFacts(inbound),
    ga,
    ads: adsStatus,
    // Judged by the newest night saved whole (WP-8); a newer one still missing
    // a part after every part was due is said as well (tonight's, while its
    // parts are being made, is neither).
    latestBackup: wholeNight,
    partialBackup: stored.find((b) => b.overdue && (!wholeNight || b.day > wholeNight))?.day || null,
    team,
    marks,
    chat,
    myEmail: me?.email || null,
    errors: { n: errors?.n || 0, latest: errors?.latest || null, latestAt: errors?.latest_at || null },
    jobs: { runs: jobRuns.map((r) => ({ job: r.job, lastAt: r.last_at, failed: r.failed || 0, failedAt: r.failed_at, failure: r.failure })), firstAt: jobSpan?.first_at || null, lastAt: jobSpan?.last_at || null },
    today: today(),
  });
}
