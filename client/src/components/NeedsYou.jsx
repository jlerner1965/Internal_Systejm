// "Needs you" — what is waiting on whoever is signed in, so nobody has to know
// where to look. Worked out from the same lists the pages show and by the same
// rules they apply: a document you did not draft, a sample request that is not your own,
// your own samples' follow-ups and outcomes — for managers, invoices past due
// and domains about to lapse — and last month's marketing figures, for
// whoever keeps them.
// Each line links to a view holding exactly those items. A line is late when
// something in it is past its deadline; `area` names the dashboard tile it
// belongs to, and a tile turns red only for a late line of its own — so red on
// the dashboard always means late, and yours to act on.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Icon, Badge, RENEWAL_ALERTS, renewalText } from './ui.jsx';
import { fmtDate, fmtMoneyCompact, fmtMonth, localDate, prevMonth, todayISO, titleWithoutRole } from '../format.js';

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

export async function loadTasks(user, isManager, isAdmin) {
  const [companies, drafts, samples, docs, webReports, campaigns, adResults, invoices, domains, quotes, myTasks, unread, me, setup] = await Promise.all([
    api('/customers'),
    api('/expenses?status=draft'),
    api('/samples'),
    isManager ? api('/documents?status=pending_approval') : [],
    api('/marketing/web-reports'),
    api('/marketing/campaigns'),
    api('/marketing/ad-results'),
    isManager ? api('/invoices') : [],
    isManager ? api('/locker/domains') : [],
    api('/documents?type=quote'),
    api('/tasks?scope=mine'),
    api('/inbox?filter=unread'),
    api('/people/me').catch(() => null),
    isManager ? api('/setup').catch(() => null) : null,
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

  // The team hub: tasks given to you, mentions waiting, and an address to reach you at.
  const dueTasks = myTasks.filter((t) => t.due_on && t.due_on <= weekEnd);
  add('my-tasks', dueTasks, 'task due this week', 'tasks due this week', '/tasks', {
    area: 'tasks',
    detail: preview(dueTasks, (t) => `${t.title}${t.entity_label ? ` · ${t.entity_label}` : ''}`),
    late: dueTasks.some((t) => t.due_on < today),
  });
  const mentions = unread.filter((i) => i.kind === 'mention' || i.kind === 'task');
  add('mentions', mentions, 'mention or task waiting in your inbox', 'mentions and tasks waiting in your inbox', '/inbox', {
    detail: preview(mentions, (i) => titleWithoutRole(i.title)),
  });
  if (me && !me.email) {
    add('profile', [me], 'Add your email so mentions, tasks and your morning summary reach you', '', '/profile', {
      detail: 'Your name at the foot of the menu → Email',
    });
  }

  if (isManager) {
    const documents = docDetails.filter((d) => !voted(d));
    add('documents', documents, 'document waiting for your approval', 'documents waiting for your approval', '/documents?status=pending_approval', {
      detail: preview(documents, (d) => d.title),
    });

    const requests = samples.filter((s) => s.status === 'requested' && s.created_by !== user.id);
    add('sample-requests', requests, 'sample request to approve', 'sample requests to approve', '/samples?status=requested', {
      area: 'samples',
      detail: preview(requests, (s) => `${s.customer_name} · ${s.quantity_lb} lb`),
      late: requests.some((s) => s.overdue),
    });

    const toPull = samples.filter((s) => s.status === 'approved');
    add('sample-pull', toPull, 'sample to pull', 'samples to pull', '/samples?status=approved', {
      area: 'samples',
      detail: preview(toPull, (s) => `${s.sample_no} · ${s.customer_name}`),
      late: toPull.some((s) => s.overdue),
    });

    const toShip = samples.filter((s) => s.status === 'pulled');
    add('sample-ship', toShip, 'sample to ship', 'samples to ship', '/samples?status=pulled', {
      area: 'samples',
      detail: 'Attach the COA first — no COA, no shipping',
      late: toShip.some((s) => s.overdue),
    });

    // Past due, by the invoice list's own flag: record the payment, or chase it.
    const overdue = invoices.filter((i) => i.overdue);
    add('invoices', overdue, 'invoice past its due date', 'invoices past their due date', '/invoices', {
      area: 'invoices',
      detail: preview(overdue, (i) => `${i.invoice_number} · ${i.customer} ${fmtMoneyCompact(i.total - i.paid)}, due ${fmtDate(i.due_date)}`),
      late: true,
    });

    // A lapsed domain takes the website and its mail down with it. "Expiry
    // not recorded" stays on the Assets page.
    const renewals = domains.filter((d) => RENEWAL_ALERTS.includes(d.renewal));
    add('domains', renewals, 'domain needs attention', 'domains need attention', '/assets', {
      detail: preview(renewals, (d) => `${d.domain} ${renewalText(d)}`),
      late: renewals.some((d) => d.renewal === 'expired'),
    });
  }

  // Your leads: a next step due this week, or already past.
  const steps = companies.filter((c) => !c.closed_reason && c.owner_id === user.id && c.next_step && c.next_step_at && c.next_step_at <= weekEnd);
  add('lead-steps', steps, 'lead to follow up this week', 'leads to follow up this week', '/customers?stage=prospect', {
    area: 'leads',
    detail: preview(steps, (c) => `${c.name} · ${c.next_step}`),
    late: steps.some((c) => c.next_step_at < today),
  });
  // Your leads gone quiet: no call, email or note for two weeks, and nothing
  // planned (server/src/hub.js goingCold nudges the same ones).
  const coldSince = plusDays(today, -14);
  const cold = companies.filter((c) => !c.closed_reason && c.owner_id === user.id && (c.pipeline_stage || 'prospect') !== 'customer'
    && !c.next_step_at && (c.last_touch_at || localDate(c.created_at)) <= coldSince);
  add('lead-cold', cold, 'lead going cold', 'leads going cold', '/customers?whose=mine', {
    area: 'leads',
    detail: `${preview(cold, (c) => c.name)} — no contact for two weeks, nothing planned`,
  });
  // Leads nobody owns yet — a website form waiting for someone to pick it up.
  if (isManager) {
    const unowned = companies.filter((c) => !c.closed_reason && !c.owner_id && (c.pipeline_stage || 'prospect') === 'prospect' && c.source);
    add('lead-unowned', unowned, 'new lead with no owner', 'new leads with no owner', '/customers?stage=prospect', {
      area: 'leads',
      detail: preview(unowned, (c) => c.name),
    });
  }

  // Quotes: yours to chase when they have had no answer for a week or run out
  // inside it; a manager also sees drafts waiting to be issued.
  const validUntil = (q) => { try { return JSON.parse(q.payload_json || '{}').validUntil || null; } catch { return null; } };
  const open = quotes.filter((q) => q.status === 'issued' && !q.outcome && !q.converted_to_number);
  const mineOrAll = (q) => isManager || q.created_by === user.id;
  const chase = open.filter((q) => mineOrAll(q) && (q.issued_at.slice(0, 10) <= plusDays(today, -7) || (validUntil(q) && validUntil(q) <= weekEnd)));
  add('quotes-chase', chase, 'quote to chase', 'quotes to chase', '/quotes?state=waiting', {
    area: 'quotes',
    detail: preview(chase, (q) => `${q.doc_number} · ${q.customer || q.title}${validUntil(q) && validUntil(q) < today ? ' — expired' : ''}`),
    late: chase.some((q) => validUntil(q) && validUntil(q) < today),
  });
  if (isManager) {
    const toIssue = quotes.filter((q) => q.status === 'draft');
    add('quotes-issue', toIssue, 'quote drafted, waiting to be issued', 'quotes drafted, waiting to be issued', '/quotes?state=draft', {
      area: 'quotes',
      detail: preview(toIssue, (q) => `${q.title} · ${fmtMoneyCompact(q.amount)}`),
    });
  }

  const myDrafts = drafts.filter((e) => e.submitted_by === user.id);
  add('drafts', myDrafts, 'draft expense to finish and submit', 'draft expenses to finish and submit', '/expenses?view=drafts', {
    area: 'expenses',
    detail: preview(myDrafts, (e) => e.vendor || e.purpose),
  });

  // Your own shipped samples: follow-ups due this week, and — once a sample
  // has been out over 30 days — closing it with its outcome, which is what it
  // needs from then on, whatever follow-up was next.
  const mine = samples.filter((s) => s.status === 'shipped' && s.created_by === user.id);
  const followups = mine.filter((s) => !s.stale && s.next_followup_at && s.next_followup_at <= weekEnd);
  add('followups', followups, 'sample follow-up due this week', 'sample follow-ups due this week', '/samples?status=shipped', {
    area: 'samples',
    detail: preview(followups, (s) => `${s.customer_name} · ${fmtDate(s.next_followup_at)}`),
    late: followups.some((s) => s.next_followup_at < today),
  });
  // Feedback past the date it was expected (the sample reached them; they have not said).
  const feedbackLate = mine.filter((s) => !s.stale && s.feedback_due_at && s.feedback_due_at < today);
  add('sample-feedback', feedbackLate, 'sample whose feedback is late', 'samples whose feedback is late', '/samples?status=shipped', {
    area: 'samples',
    detail: preview(feedbackLate, (s) => `${s.customer_name} · expected ${fmtDate(s.feedback_due_at)}`),
    late: true,
  });
  const toClose = mine.filter((s) => s.stale);
  add('sample-close', toClose, 'shipped sample to close with its outcome', 'shipped samples to close with their outcome', '/samples?status=shipped', {
    area: 'samples',
    detail: preview(toClose, (s) => `${s.customer_name} · shipped ${fmtDate(s.shipped_at)}`) + ' — out over 30 days',
    late: true,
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

  // Setup not finished (Settings → Setup): the steps left, for whoever can finish them.
  if (setup?.left > 0) {
    const left = setup.items.filter((i) => (i.group === 'essentials' || i.group === 'team') && i.state !== 'done');
    add('setup', left, 'step left on the launch checklist', 'steps left on the launch checklist', '/setup', {
      area: 'setup',
      detail: preview(left, (i) => i.title),
    });
  }

  // Anything late first; otherwise the order above (sort is stable).
  return tasks.sort((a, b) => Number(!!b.late) - Number(!!a.late));
}

// The list itself. The dashboard loads it (loadTasks), because its tiles read
// the same lines to decide what shows red.
export default function NeedsYou({ tasks, error }) {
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
              and the <strong>?</strong> at the top of every page explains how it works.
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
          <Link className="btn small" to="/expenses?new=1">Log spend</Link>
          <Link className="btn small" to="/samples?new=1">Request a sample</Link>
          <Link className="btn small" to="/documents?new=file">File a document</Link>
        </div>
      </div>
    </div>
  );
}
