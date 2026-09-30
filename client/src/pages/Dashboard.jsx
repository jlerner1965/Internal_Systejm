import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Icon } from '../components/ui.jsx';
import NeedsYou, { loadTasks } from '../components/NeedsYou.jsx';
import { ColumnChart, FunnelChart } from '../components/Charts.jsx';
import { MentionText, timeAgo } from '../components/hub.jsx';
import { fmtNum, fmtCountShort, fmtMoneyCompact, fmtDate, monthLabel, monthName, prevMonth, todayISO, personName, localDate } from '../format.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

// A person is greeted by their first name; a shared account named for its
// role ("System Administrator") just gets the greeting.
const ROLE_ACCOUNT = /^(system\s+|office\s+)?(admin|administrator|manager|staff|user|office|test|demo)(\s+(user|account))?$/i;
function greetingName(fullName) {
  const name = personName(fullName);
  return !name || ROLE_ACCOUNT.test(name) ? '' : name.split(/\s+/)[0];
}

// When a figure was last brought up to date: the latest of its rows.
const updatedOn = (rows) => {
  const latest = rows.map((r) => r?.updated_at).filter(Boolean).sort().pop();
  return latest ? `Updated ${fmtDate(localDate(latest))}` : null;
};

// A headline figure. The whole tile opens the page behind it. `alert` turns it
// red: only for something late that is the viewer's to act on.
function Tile({ to, icon, label, value, sub, note, alert }) {
  return (
    <Link to={to} className={`stat stat-link ${alert ? 'alert' : ''}`}>
      <div className="stat-top">
        <span className="label">{label}</span>
        <span className="stat-icon"><Icon name={icon} size={15} /></span>
      </div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
      {note && <div className="sub note">{note}</div>}
    </Link>
  );
}

// A dashboard card. `order` places it on a phone, where the two columns
// become one.
function Panel({ icon, title, hint, link, order, children }) {
  return (
    <section className="card" style={{ order }}>
      <div className="card-title">
        <span className="card-title-main"><Icon name={icon} size={15} />{title}</span>
        {link ? <Link className="card-link" to={link.to}>{link.label}</Link> : hint && <span className="hint">{hint}</span>}
      </div>
      <div className="card-body">{children}</div>
    </section>
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The newest lines on every company's timeline, newest first, in one list.
function Feed({ items }) {
  return (
    <ul className="feed">
      {items.map((a) => (
        <li key={a.id}>
          <span className="when">{whenLabel(a.happened_at)}</span>
          <span className="what">
            <Link to={`/customers?open=${a.customer_id}`}>{a.customer}</Link> — {a.summary}
            {a.by && <span className="by"> · {a.by.split(' ')[0]}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
function whenLabel(when) {
  const day = String(when).slice(0, 10);
  const today = todayISO();
  if (day === today) return 'Today';
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return fmtDate(day);
}

export default function Dashboard() {
  const { user, can } = useAuth();
  const { data, error, loading } = useLoad(() => api('/dashboard'));
  const { data: samples } = useLoad(() => api('/samples/metrics'));
  const { data: customers } = useLoad(() => api('/customers'));
  const { data: quotes } = useLoad(() => api('/documents?type=quote'));
  const { data: webReports } = useLoad(() => api('/marketing/web-reports'));
  const { data: adResults } = useLoad(() => api('/marketing/ad-results'));
  const { data: monthExpenses } = useLoad(() => api(`/expenses?month=${todayISO().slice(0, 7)}`));
  const { data: feed } = useLoad(() => api('/dashboard/feed'));
  const { data: posts } = useLoad(() => api('/comments?entity_type=team&entity_id=0'));
  // What is waiting on the viewer. It heads the page, and it is the only thing
  // that turns a tile red, so red means late and theirs — never just that
  // something, somewhere in the company, is waiting on someone.
  const needs = useLoad(() => loadTasks(user, can('manager'), can('admin')), [user?.id]);
  const lateIn = (area) => (needs.data || []).some((t) => t.area === area && t.late);

  if (loading) return <div className="splash">Loading dashboard…</div>;
  if (error) return <div className="banner error">{error}</div>;

  const { kpis } = data;
  const firstName = greetingName(user?.full_name);
  const samplePipeline = samples
    ? samples.pipeline.requested + samples.pipeline.approved + samples.pipeline.pulled + samples.pipeline.shipped
    : 0;

  // Accounts by stage; a quote is "out" while it is issued and not yet an invoice.
  const stage = (s) => (customers || []).filter((c) => !c.closed_reason && (c.pipeline_stage || 'prospect') === s).length;
  const quotesOut = (quotes || []).filter((q) => q.status === 'issued' && !q.converted_to_number && !q.outcome);
  const quotesWon = (quotes || []).filter((q) => q.converted_to_number || q.outcome === 'accepted').length;

  // Last month's marketing (the last full month), and the month before it for
  // the comparison. No figures for a month is said as such, never as a zero.
  const lastMonth = prevMonth(todayISO().slice(0, 7));
  const lastName = monthName(lastMonth);
  const web = (webReports || []).find((r) => r.month === lastMonth);
  const webBefore = (webReports || []).find((r) => r.month === prevMonth(lastMonth));
  const adRows = (adResults || []).filter((r) => r.month === lastMonth);
  const adSpend = adRows.reduce((sum, r) => sum + (r.cost || 0), 0);
  const adConv = adRows.reduce((sum, r) => sum + (r.conversions || 0), 0);
  const spent = (monthExpenses || []).filter((e) => e.status === 'approved').reduce((sum, e) => sum + e.amount, 0);
  const pendingSpend = (monthExpenses || []).filter((e) => e.status === 'pending').reduce((sum, e) => sum + e.amount, 0);

  // Website visitors by month: the six months to last month; a month with no
  // report shows as missing, not as zero visitors.
  const months = [];
  for (let i = 5; i >= 0; i--) {
    let m = lastMonth;
    for (let k = 0; k < i; k++) m = prevMonth(m);
    months.push(m);
  }
  const visitors = months.map((m) => ({ month: m, quantity: (webReports || []).find((r) => r.month === m)?.users ?? null }));

  return (
    <>
      <PageHeader
        title={firstName ? `${greeting()}, ${firstName}` : greeting()}
        sub={`${WEEKDAYS[new Date().getDay()]} ${fmtDate(todayISO())}`}
      />

      <NeedsYou tasks={needs.data} error={needs.error} />

      <div className="section-label">The company at a glance</div>
      <div className="stat-grid kpis">
        <Tile to="/customers" icon="users" label="Leads & customers" value={(customers || []).filter((c) => !c.closed_reason).length} alert={lateIn('leads')}
          sub={`${stage('prospect')} leads · ${stage('sampling')} sampling · ${stage('spec_approved')} spec approved · ${stage('customer')} customers`} />
        {samples && (
          <Tile to="/samples" icon="beaker" label="Samples in pipeline" value={samplePipeline} alert={lateIn('samples')}
            sub={`${samples.pipeline.requested} to approve · ${samples.overdue.length} overdue · ${plural(samples.followupsDue.length, 'follow-up')} due`} />
        )}
        <Tile to="/quotes" icon="invoice" label="Quotes out" value={quotesOut.length} alert={lateIn('quotes')}
          sub={`${fmtMoneyCompact(quotesOut.reduce((sum, q) => sum + (q.amount || 0), 0))} waiting on an answer · ${quotesWon} accepted`} />
        <Tile to="/invoices" icon="receipt" label="Outstanding receivables" value={fmtMoneyCompact(kpis.unpaidAmount)}
          sub={plural(kpis.unpaidCount, 'open invoice') + (kpis.overdueInvoiceCount > 0 ? ` · ${kpis.overdueInvoiceCount} overdue` : '')}
          alert={lateIn('invoices')} />
        <Tile to="/marketing/website" icon="globe" label={`Website · ${lastName} (last full month)`}
          value={web ? fmtCountShort(web.users) : '—'}
          sub={web
            ? `users · ${web.key_events == null ? 'enquiries not recorded' : plural(web.key_events, 'enquiry', 'enquiries')}${webBefore?.users != null ? ` · ${fmtCountShort(webBefore.users)} in ${monthLabel(webBefore.month)}` : ''}`
            : `No website figures for ${lastName} yet`}
          note={web && updatedOn([web])} />
        <Tile to="/marketing/ads" icon="megaphone" label={`Google Ads · ${lastName} (last full month)`}
          value={adResults && adRows.length ? fmtMoneyCompact(adSpend) : '—'}
          sub={!adResults ? null : adRows.length
            ? `spent · ${adConv > 0 ? `${fmtNum(adConv)} conversions, ${fmtMoneyCompact(adSpend / adConv)} each` : 'no conversions'}`
            : `No Google Ads figures for ${lastName} yet`}
          note={adRows.length ? updatedOn(adRows) : null} />
        <Tile to="/expenses" icon="dollar" label={`Spend · ${monthName(todayISO().slice(0, 7))} so far`} value={fmtMoneyCompact(spent)} alert={lateIn('expenses')}
          sub={[
            spent > 0 ? 'logged' : pendingSpend > 0 ? null : 'nothing logged yet',
            pendingSpend > 0 && `${fmtMoneyCompact(pendingSpend)} pending`,
            kpis.draftExpenseCount > 0 && `${plural(kpis.draftExpenseCount, 'draft')} waiting`,
          ].filter(Boolean).join(' · ')} />
        <Tile to="/quotes?state=draft" icon="check" label="Quotes to issue" value={(quotes || []).filter((q) => q.status === 'draft').length}
          sub="drafted, waiting for a manager to issue" />
      </div>

      <div className="dash-columns">
        <div className="dash-col">
          <Panel order={1} icon="globe" title="Website visitors by month" hint="users, last 6 months" link={{ to: '/marketing/website', label: 'Website analytics' }}>
            {(webReports || []).length === 0
              ? <div className="empty">No website reports yet — add last month’s on Marketing.</div>
              : <ColumnChart data={visitors} fmt={fmtCountShort} what="visitors" ariaLabel="Website visitors by month" />}
          </Panel>
          <Panel order={3} icon="activity" title="What’s happening" hint="across the company" link={{ to: '/customers', label: 'Leads & customers' }}>
            {!feed || feed.length === 0
              ? <div className="empty">Nothing logged yet — a lead, a sample request, a quote or a call shows here as it happens.</div>
              : <Feed items={feed.slice(0, 8)} />}
          </Panel>
        </div>
        <div className="dash-col">
          <Panel order={2} icon="message" title="Team board" hint="updates for everyone" link={{ to: '/team', label: 'Post an update' }}>
            {!posts || posts.length === 0
              ? <div className="empty">No updates yet — the team board is where news, wins and questions go.</div>
              : (
                <ul className="feed">
                  {posts.slice(0, 3).map((p) => (
                    <li key={p.id}>
                      <span className="when">{timeAgo(p.created_at)}</span>
                      <span className="what">
                        <Link to={`/team?post=${p.id}`}>{p.author_name.split(' ')[0]}</Link> — <MentionText text={p.body.length > 180 ? `${p.body.slice(0, 179)}…` : p.body} />
                        {p.reply_count > 0 && <span className="by"> · {p.reply_count} repl{p.reply_count === 1 ? 'y' : 'ies'}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
          </Panel>
          {samples && (
            <Panel order={4} icon="beaker" title="Sample conversion" hint="by month requested">
              <FunnelChart data={samples.funnel} />
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
