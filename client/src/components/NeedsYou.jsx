// "Needs you" — what is waiting on whoever is signed in, so nobody has to know
// where to look. Worked out from the same lists the pages show and by the same
// rules they apply: an expense someone else submitted that you have not voted
// on, a document you did not draft, a sample request that is not your own —
// and last month's marketing figures, for whoever keeps them.
// Each line links to a view holding exactly those items.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, Icon, Badge } from './ui.jsx';
import { fmtDate, fmtMoneyCompact, fmtMonth, localDate, prevMonth, todayISO } from '../format.js';

const WELCOME_KEY = 'aragocor.welcome.dismissed';

// Per browser, not per person — a convenience. If storage is blocked or
// cleared, the tip simply shows again.
function welcomeDismissed() {
  try {
    return localStorage.getItem(WELCOME_KEY) === '1';
  } catch {
    return false;
  }
}

function dismissWelcome() {
  try {
    localStorage.setItem(WELCOME_KEY, '1');
  } catch {
    // shows again next visit
  }
}

function plusDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// The first two items, then a count — enough to recognise them at a glance.
const preview = (items, describe) =>
  items.slice(0, 2).map(describe).join(' · ') + (items.length > 2 ? ` · and ${items.length - 2} more` : '');

async function loadTasks(user, isManager, isAdmin) {
  const [pending, drafts, samples, docs, webReports, campaigns, adResults] = await Promise.all([
    isManager ? api('/expenses?status=pending') : [],
    api('/expenses?status=draft'),
    api('/samples'),
    isManager ? api('/documents?status=pending_approval') : [],
    api('/marketing/web-reports'),
    api('/marketing/campaigns'),
    api('/marketing/ad-results'),
  ]);
  // A register row carries no votes, so open the few that could be waiting on
  // this person and see whether they have voted already.
  const docDetails = await Promise.all(
    docs.filter((d) => d.created_by !== user.id).map((d) => api(`/documents/${d.id}`))
  );

  const today = todayISO();
  const weekEnd = plusDays(today, 6);
  const tasks = [];
  const add = (key, items, one, many, to, extra) => {
    if (items.length) tasks.push({ key, count: items.length, label: items.length === 1 ? one : many, to, ...extra });
  };
  const voted = (record) => record.approvals.some((a) => a.approver === user.full_name);

  if (isManager) {
    const expenses = pending.filter((e) => e.submitted_by !== user.id && !voted(e));
    const alone = isAdmin ? expenses.filter((e) => e.escalationDecidesAlone).length : 0;
    add('expenses', expenses, 'expense waiting for your approval', 'expenses waiting for your approval', '/expenses?view=pending', {
      detail: preview(expenses, (e) => `${e.expense_number} · ${e.vendor} ${fmtMoneyCompact(e.amount)}`)
        + (alone ? ` — ${alone} waited 48 hours, so you can decide ${alone === 1 ? 'it' : 'them'} alone` : ''),
      late: expenses.some((e) => e.escalated),
    });

    const documents = docDetails.filter((d) => !voted(d));
    add('documents', documents, 'document waiting for your approval', 'documents waiting for your approval', '/documents?status=pending_approval', {
      detail: preview(documents, (d) => d.title),
    });

    const requests = samples.filter((s) => s.status === 'requested' && s.created_by !== user.id);
    add('sample-requests', requests, 'sample request to approve', 'sample requests to approve', '/samples?status=requested', {
      detail: preview(requests, (s) => `${s.customer_name} · ${s.quantity_lb} lb`),
      late: requests.some((s) => s.overdue),
    });

    const toPull = samples.filter((s) => s.status === 'approved');
    add('sample-pull', toPull, 'sample to pull from stock', 'samples to pull from stock', '/samples?status=approved', {
      detail: preview(toPull, (s) => `${s.sample_no} · ${s.customer_name}`),
      late: toPull.some((s) => s.overdue),
    });

    const toShip = samples.filter((s) => s.status === 'pulled');
    add('sample-ship', toShip, 'sample to ship', 'samples to ship', '/samples?status=pulled', {
      detail: 'Attach the COA first — no COA, no shipping',
      late: toShip.some((s) => s.overdue),
    });
  }

  const myDrafts = drafts.filter((e) => e.submitted_by === user.id);
  add('drafts', myDrafts, 'draft expense to finish and submit', 'draft expenses to finish and submit', '/expenses?view=drafts', {
    detail: preview(myDrafts, (e) => e.vendor || e.purpose),
  });

  const followups = samples.filter(
    (s) => s.status === 'shipped' && s.created_by === user.id && s.next_followup_at && s.next_followup_at <= weekEnd
  );
  add('followups', followups, 'sample follow-up due this week', 'sample follow-ups due this week', '/samples?status=shipped', {
    detail: preview(followups, (s) => `${s.customer_name} · ${fmtDate(s.next_followup_at)}`),
    late: followups.some((s) => s.next_followup_at < today),
  });

  // Last month's marketing figures, from the 3rd — by then Google has finished
  // counting it. Each reminder goes to whoever keeps that record: the person
  // who entered the latest website report, and for each running campaign
  // whoever entered its latest results (or, before any, set it up).
  const lastMonth = prevMonth(today.slice(0, 7));
  if (Number(today.slice(8, 10)) >= 3) {
    const report = webReports[0]; // newest first
    if (report && report.month < lastMonth && report.updated_by === user.id) {
      add('web-report', [report], `website report to add for ${fmtMonth(lastMonth)}`, '', '/marketing/website?new=1', {
        detail: 'Last month’s figures, from Google Analytics',
      });
    }

    const keeper = new Map(); // campaign → who entered its latest results
    for (const r of adResults) if (!keeper.has(r.campaign_id)) keeper.set(r.campaign_id, r.updated_by);
    const missing = campaigns.filter((c) =>
      c.status === 'active'
      && localDate(c.start_date || c.created_at).slice(0, 7) <= lastMonth // it was running last month
      && !adResults.some((r) => r.campaign_id === c.id && r.month === lastMonth)
      && (keeper.get(c.id) ?? c.updated_by) === user.id);
    add('ad-results', missing, `campaign missing its ${fmtMonth(lastMonth)} results`,
      `campaigns missing their ${fmtMonth(lastMonth)} results`, '/marketing/ads', {
        detail: `${preview(missing, (c) => c.name)} — from Google Ads`,
      });
  }

  // Anything late first; otherwise the order above (sort is stable).
  return tasks.sort((a, b) => Number(!!b.late) - Number(!!a.late));
}

export default function NeedsYou() {
  const { user, can } = useAuth();
  const { data: tasks, error } = useLoad(() => loadTasks(user, can('manager'), can('admin')), [user?.id]);
  const [welcomed, setWelcomed] = useState(welcomeDismissed);

  return (
    <div className="card needs-you">
      <div className="card-title">
        Needs you
        {tasks?.length > 0 && <span className="hint">click a line to open those items</span>}
      </div>
      <div className="card-body">
        {!welcomed && (
          <div className="welcome-tip">
            <Icon name="help" />
            <span>
              New to the system? <Link to="/help">Help &amp; guides</Link> has a two-minute start for your role,
              and every page has <strong>How this page works</strong> at the top.
            </span>
            <button className="btn small ghost" onClick={() => { dismissWelcome(); setWelcomed(true); }} aria-label="Dismiss this tip">
              <Icon name="x" size={14} />
            </button>
          </div>
        )}

        {error && <p className="dim">Could not load your list: {error}</p>}
        {!tasks && !error && <p className="dim">Checking what needs you…</p>}
        {tasks?.length === 0 && (
          <p className="all-clear"><Icon name="check" /> Nothing is waiting on you right now.</p>
        )}
        {tasks?.length > 0 && (
          <ul className="task-list">
            {tasks.map((t) => (
              <li key={t.key}>
                <Link to={t.to} className={t.late ? 'late' : undefined}>
                  <span className="task-count">{t.count}</span>
                  <span className="task-text">
                    <span className="task-label">{t.label}</span>
                    {t.detail && <span className="task-detail">{t.detail}</span>}
                  </span>
                  {t.late && <Badge kind="danger">late</Badge>}
                  <Icon name="arrowRight" />
                </Link>
              </li>
            ))}
          </ul>
        )}

        <div className="quick-actions">
          <span className="dim">Start something:</span>
          <Link className="btn small" to="/expenses?new=1">Submit an expense</Link>
          <Link className="btn small" to="/samples?new=1">Request a sample</Link>
          <Link className="btn small" to="/documents?new=file">File a document</Link>
        </div>
      </div>
    </div>
  );
}
