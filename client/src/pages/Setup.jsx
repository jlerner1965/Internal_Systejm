// Settings → Setup — everything the system needs connected, each step checked
// from what the system can see (server/src/setup.js): done, needs a look, or
// still to do — with how to do it, and a button to the page where it is done.
// The steps tick themselves; the one exception, starter passwords, an admin
// confirms here.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Icon } from '../components/ui.jsx';
import { fmtDate } from '../format.js';

const GROUPS = [
  { key: 'essentials', title: 'The essentials', sub: 'What lets the system run by itself' },
  { key: 'team', title: 'The team', sub: 'Everyone in, and safe' },
  { key: 'optional', title: 'Nice to have' },
  { key: 'you', title: 'You' },
];
const STATE_WORDS = { done: 'done', warn: 'needs a look', todo: 'to do' };

// How to do each step, short — the pages themselves say the rest.
const HOW = {
  mail: [
    'At resend.com — the account the website already sends from — API Keys → Create API key, with Sending access.',
    'Settings → Notifications → Mail service: paste it and press Save key.',
    'Send yourself a test from the same card.',
  ],
  alerts: [
    'Settings → Notifications → Add a person.',
    'Tick “A new lead arrives” for whoever follows up leads — and whatever else each person should hear about.',
  ],
  website: [
    'Nothing to do by hand: the website checks in by itself each morning, and this ticks when it does.',
    'Not ticked by the next morning? Open www.aragocorminerals.com/api/health — checks.internal says whether the website gets through.',
    'Once it ticks, the key on Settings → Notifications is only for other form tools — Wix, Zapier and the like. If INTERNAL_LEADS_KEY is still set on Vercel from before, this then asks you to delete it and make a new key.',
  ],
  // The website came in with the key, and the key has changed since.
  website_key: [
    'Settings → Notifications → The website form → Copy the key.',
    'In Vercel (team ARProject), the project aragocor-buddy-finder → Settings → Environment Variables → INTERNAL_LEADS_KEY: paste it, as Sensitive, for Production only.',
    'Deployments → the latest → ⋯ → Redeploy. This ticks when the website next comes in.',
  ],
  // Its morning check has stopped.
  website_quiet: [
    'Open www.aragocorminerals.com/api/health and read checks.internal.',
    '“refused”: the system does not trust the website’s Vercel signature — a renamed Vercel team or project needs WEBSITE_OIDC_ISSUER, WEBSITE_OIDC_AUDIENCE and WEBSITE_OIDC_SUBJECTS set.',
    '“unreachable”, or nothing ticks the next morning either: Vercel → aragocor-buddy-finder → Logs, and Settings → Cron Jobs.',
  ],
  // Signed by Vercel, with the key from before still there.
  website_old_key: [
    'In Vercel (team ARProject), the project aragocor-buddy-finder → Settings → Environment Variables: delete INTERNAL_LEADS_KEY, from every environment.',
    'Deployments → the latest → ⋯ → Redeploy.',
    'Settings → Notifications → The website form → New key, so the old one — which any preview deployment could read — stops working. Give the new one to any other form tool that sends here.',
  ],
  analytics: [
    'Marketing → Website analytics → Copy the script. No key file needed.',
    'script.google.com → New project → paste it over what is there → Save; on the left, Services → + → Google Analytics Data API → Add.',
    'Pick setUp in the function menu → Run → Review permissions → the Google account that can see Google Analytics (not verified? Advanced → Go to …) → tick Select all → Continue. It then runs every morning by itself.',
  ],
  ads: [
    'Marketing → Google Ads → Connect Google Ads → Copy the script.',
    'Google Ads → Tools → Bulk actions → Scripts → + → paste it → Authorize → Preview → Save.',
    'In the list of scripts, set its Frequency to Daily.',
  ],
  ads_actions: [
    'Nothing to do by hand: on its first real run (a Preview changes nothing) the script makes the four conversion actions and turns auto-tagging on.',
    'It makes them secondary, so nothing changes in the bidding. When you are ready, make Qualified lead primary: Google Ads → Goals → Conversions → Summary → the action → Edit settings → Goal and action optimization.',
    'If a name here differs from a conversion action you already have, change it on Marketing → Google Ads (Script & settings) to match. This ticks itself after the script’s next run.',
  ],
  backups: [
    'Nothing to do: a copy is made every night by itself, in two parts an hour apart; a night missing a part could not be restored, so the latest whole one is what counts.',
    'A night missing a part: download a backup by hand on Users & Access, and look at Every nightly job ran below for why.',
    'Until the off-site copy runs (James sets it up once), download the latest from Users & Access once a month and keep it in the company Google Drive.',
  ],
  errors: [
    'The detail names the latest: what was asked for, and what went wrong. Whoever ticked “Something failed” on Settings → Notifications hears about it by email, once mail is connected.',
    'Try what it names again. If it fails again, send James the detail; Cloudflare → Workers & Pages → aragocor → Logs has the rest.',
    'This ticks by itself once a day passes without another.',
  ],
  jobs: [
    'Nothing to do by hand: every hour the system runs its jobs by itself, and this ticks once they report.',
  ],
  jobs_failed: [
    'The detail names the job and what went wrong. Each runs again at its time: the hourly ones next hour, the digest, the nudges, the pull and the backup tomorrow, the sweep this afternoon or tomorrow morning.',
    'A backup part failed: download a backup by hand on Settings → Users & Access until a night passes cleanly.',
    'The Google Analytics pull failed: Marketing → Website analytics says why, often a key that has lapsed.',
  ],
  jobs_missing: [
    'The job named did not run at its time and left no trace, so the runtime most likely stopped it part-way (Cloudflare → Workers & Pages → aragocor → Logs, for that hour, shows why).',
    'It runs again at its time tomorrow. A backup part that did not run: download a backup by hand on Settings → Users & Access until a night passes cleanly.',
  ],
  jobs_stopped: [
    'The hourly schedule has stopped, so nothing can email about it: this page is where it shows. Cloudflare → Workers & Pages → aragocor → Settings → Trigger events must show the cron “0 * * * *”.',
    'If it is there, the latest deploy may have failed: GitHub → Actions → Deploy to Cloudflare shows the last run.',
  ],
  emails: [
    'Each person adds theirs on their profile — their name, at the foot of the menu.',
    'Or an admin adds it: Users & Access → Edit.',
  ],
  passwords: [
    'Each person: the key icon at the foot of the menu → a password of their own.',
    'Then an admin presses Confirm here.',
  ],
  chat: [
    'In the channel, add an incoming webhook (Slack: Apps → Incoming Webhooks; Google Chat: the space → Apps & integrations → Webhooks).',
    'Settings → Notifications → Team chat: paste it, press Connect, then Send a test.',
  ],
  my_email: ['Your profile → Email → Save.'],
};

function Mark({ state }) {
  return (
    <span className={`setup-mark ${state}`} title={STATE_WORDS[state]} aria-label={STATE_WORDS[state]} role="img">
      {state === 'done' && <Icon name="check" size={14} />}
      {state === 'warn' && <Icon name="alert" size={13} />}
    </span>
  );
}

function Step({ item, open, canConfirm, onConfirm, busy }) {
  const { can } = useAuth();
  // Users & Access is an admin's page; the others see where to go in the words.
  const showLink = item.link && !(item.link === '/users' && !can('admin'));
  // A step whose fix depends on what is wrong names its steps (server/src/setup.js).
  const how = HOW[item.how || item.key];
  return (
    <li className={`setup-item ${item.state}`}>
      <Mark state={item.state} />
      <div className="setup-body">
        <div className="setup-title">{item.title}</div>
        <div className="setup-detail">
          {item.detail}
          {item.at && <span className="dim"> · {item.at_label} {fmtDate(item.at)}</span>}
        </div>
        {item.state !== 'done' && how && (
          <details className="setup-how" open={open}>
            <summary>How</summary>
            <ol>{how.map((s) => <li key={s}>{s}</li>)}</ol>
          </details>
        )}
      </div>
      <div className="setup-actions">
        {item.manual && canConfirm && (
          <button className={`btn small${item.state === 'done' ? ' ghost' : ''}`} disabled={busy} onClick={() => onConfirm(item.key, item.state !== 'done')}>
            {item.state === 'done' ? 'Undo' : 'Confirm'}
          </button>
        )}
        {showLink && item.state !== 'done' && <Link className="btn small" to={item.link}>{String(item.link_label || '').replace('Settings → Notify', 'Settings → Notifications')}</Link>}
      </div>
    </li>
  );
}

export default function Setup() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/setup'));
  const [override, setOverride] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const s = override || data;

  const confirm = async (key, done) => {
    setProblem(null);
    setBusy(true);
    try {
      setOverride(await api(`/setup/manual/${key}`, { method: 'PUT', body: { done } }));
    } catch (err) {
      setProblem(err.message);
    }
    setBusy(false);
  };

  // The first step still to do in the list opens its How by itself.
  const firstOpen = s?.items.find((i) => i.state !== 'done' && (i.group === 'essentials' || i.group === 'team'))?.key;

  return (
    <>
      <PageHeader
        title="Launch checklist"
        sub="Everything the system needs connected — each step ticks itself as it is done"
        actions={<button className="btn" onClick={() => { setOverride(null); reload(); }}>Check again</button>}
      />
      {(error || problem) && <div className="banner error">{error || problem}</div>}
      {s && (
        <>
          <div className="setup-progress">
            <div className="setup-count"><strong>{s.done}</strong> of {s.total} done</div>
            <div className="meter" aria-hidden="true"><i style={{ width: `${Math.round((s.done / Math.max(1, s.total)) * 100)}%` }} /></div>
          </div>
          {s.left === 0 && <div className="banner ok">All set — the system runs by itself now. This page keeps watching: if something stops, it shows here.</div>}
          {GROUPS.map((g) => {
            const items = s.items.filter((i) => i.group === g.key);
            if (!items.length) return null;
            return (
              <section key={g.key} className="setup-group">
                <div className="locker-head">
                  <h2>{g.title} {g.sub && <span className="count">{g.sub}</span>}</h2>
                </div>
                <ul className="setup-list card">
                  {items.map((i) => (
                    <Step key={i.key} item={i} open={i.key === firstOpen} canConfirm={can('admin')} onConfirm={confirm} busy={busy} />
                  ))}
                </ul>
              </section>
            );
          })}
          <p className="form-note">What runs by itself and when, and what to do if something stops: ask whoever looks after the system.</p>
        </>
      )}
    </>
  );
}
