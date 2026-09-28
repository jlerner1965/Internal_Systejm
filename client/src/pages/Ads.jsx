// Marketing → Google Ads — each campaign, with what it is for and what it may
// spend, and each month's results copied in from Google Ads (schema.js says
// why they are typed, not fetched). The money is approved in Expenses like any
// other spend. Google charges the card by itself, though, so this page sets
// each month's spend against what Expenses approved for it, and says when the
// two part.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, PageTabs, MARKETING_TABS, Modal, Field, SelectInput, StatusBadge, EmptyState, Delta, SpendMeter, num, useOpenParam,
} from '../components/ui.jsx';
import { Collaboration } from '../components/hub.jsx';
import { AdsConnection, AdsReturns, AdsSearchTerms, AdsConversions } from '../components/AdsLoop.jsx';
import { fmtCount, fmtCountShort, fmtDate, fmtMoney, fmtMonth, fmtNum, monthLabel, prevMonth, todayISO } from '../format.js';

const STATUS_OPTIONS = [
  { value: 'planned', label: 'Planned — not running yet' },
  { value: 'active', label: 'Active — running' },
  { value: 'paused', label: 'Paused' },
  { value: 'ended', label: 'Ended' },
];

const lastChanged = (row) =>
  row.updated_by_name ? `Last changed ${fmtDate(row.updated_at)} by ${row.updated_by_name}` : undefined;

// "aragocorminerals.com/aquaculture" — enough to recognise the page.
const shortLink = (url) => {
  try {
    const u = new URL(url);
    return (u.host + u.pathname).replace(/\/$/, '');
  } catch {
    return url;
  }
};

// The rates Google Ads reports, worked out from the four figures typed in.
// A rate over nothing is no figure at all, not zero.
const per = (a, b) => (b ? a / b : null);
const money = (n) => (n == null ? '—' : fmtMoney(n));
const rate = (r) => (r == null ? '—' : `${(r * 100).toFixed(2)}%`);

// The last day of a month, to date that month's spend in Expenses.
const monthEnd = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

// A new expense for Google Ads, filled in. The vendor and category are what
// the approval check below matches on, so they are not left to typing.
const expenseLink = (fields) =>
  `/expenses?${new URLSearchParams({ new: '1', vendor: 'Google Ads', category: 'Marketing', ...fields })}`;

// A month's campaigns added together.
function sumMonth(rows) {
  const t = { impressions: 0, clicks: 0, cost: 0, conversions: 0, budget: 0, unbudgeted: 0 };
  for (const r of rows) {
    t.impressions += r.impressions;
    t.clicks += r.clicks;
    t.cost += r.cost;
    t.conversions += r.conversions;
    if (r.monthly_budget == null) t.unbudgeted += 1;
    else t.budget += r.monthly_budget;
  }
  return t;
}

// What Expenses holds for one month's Google Ads, in words.
const coverText = (c) =>
  c.approved + c.pending === 0
    ? 'nothing is approved for it in Expenses'
    : `Expenses has ${fmtMoney(c.approved)} approved${c.pending ? ` and ${fmtMoney(c.pending)} waiting for approval` : ''}`;

/* ------------------------------------------------------------------ forms */

function HowItWorks({ open }) {
  return (
    <details className="policy-note" open={open}>
      <summary>How Google Ads spend is approved and tracked</summary>
      <ol>
        <li>
          Approve the money first: <strong>Expenses &amp; Budgets → Submit expense</strong>, category Marketing,
          vendor “Google Ads”, dated in the month the ads run. Google charges the card by itself, so this is the
          only approval the spend gets.
        </li>
        <li>
          <strong>New campaign</strong> here — named as it is in Google Ads, with its goal, the page the ads send
          people to, and the approved monthly budget.
        </li>
        <li>
          In Google Ads, link the account to Google Analytics and import the website’s key events as conversions.
          Then a conversion here means an enquiry from the site, and ad visitors show in Website analytics.
        </li>
        <li>
          <strong>Connect Google Ads</strong> (the card above, once): each month’s results then fill themselves in every
          day, and the business the ads bring is reported back to Google. Until then, early each month,{' '}
          <strong>Add a month’s results</strong> for every campaign that ran.
        </li>
      </ol>
    </details>
  );
}

function CampaignForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', status: initial.status || 'planned',
    monthly_budget: initial.monthly_budget ?? '', start_date: initial.start_date || '',
    goal: initial.goal || '', landing_page: initial.landing_page || '',
    owner: initial.owner || '', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/marketing/campaigns' : `/marketing/campaigns/${initial.id}`, {
        method: isNew ? 'POST' : 'PUT',
        body: { ...form, monthly_budget: num(form.monthly_budget) },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'New campaign' : `Edit ${initial.name}`} onClose={onClose} size="lg">
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Campaign name" hint="As it is named in Google Ads, so the two match">
            <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)}
              placeholder="Zeolite — aquaculture buyers" autoFocus />
          </Field>
          <Field label="Status">
            <SelectInput value={form.status} onChange={(v) => set('status', v)} options={STATUS_OPTIONS} />
          </Field>
          <Field label="Monthly budget (USD)" hint="The most it may spend in a month — what Expenses approves">
            <input className="input" type="number" min="0" step="any" value={form.monthly_budget}
              onChange={(e) => set('monthly_budget', e.target.value)} />
          </Field>
          <Field label="Start date">
            <input className="input" type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
          </Field>
          <div className="full">
            <Field label="Goal" hint="What it should bring in, so each month can be judged against it">
              <input className="input" value={form.goal} onChange={(e) => set('goal', e.target.value)}
                placeholder="Quote requests from aquaculture buyers" />
            </Field>
          </div>
          <Field label="Landing page" hint="The page the ads send people to">
            {/* Not type="url", as in the locker: "aragocorminerals.com/…" is fine. */}
            <input className="input" inputMode="url" value={form.landing_page}
              onChange={(e) => set('landing_page', e.target.value)} placeholder="https://aragocorminerals.com/…" />
          </Field>
          <Field label="Run by" hint="Who looks after it in Google Ads">
            <input className="input" value={form.owner} onChange={(e) => set('owner', e.target.value)} />
          </Field>
          <div className="full">
            <Field label="Notes" hint="Keywords, audiences, what changed — never a login">
              <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
            </Field>
          </div>
        </div>
        {!isNew && lastChanged(initial) && <p className="form-note">{lastChanged(initial)}</p>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add campaign' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ResultsForm({ initial, campaigns, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    campaign_id: initial.campaign_id ?? (campaigns.length === 1 ? campaigns[0].id : ''),
    month: initial.month || prevMonth(todayISO().slice(0, 7)),
    impressions: initial.impressions ?? '', clicks: initial.clicks ?? '',
    cost: initial.cost ?? '', conversions: initial.conversions ?? '', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/marketing/ad-results' : `/marketing/ad-results/${initial.id}`, {
        method: isNew ? 'POST' : 'PUT',
        body: {
          campaign_id: num(form.campaign_id), month: form.month,
          impressions: num(form.impressions), clicks: num(form.clicks),
          cost: num(form.cost), conversions: num(form.conversions), notes: form.notes,
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  // The same rates Google Ads shows beside these columns: if they differ from
  // Google's, a figure was copied wrong.
  const has = (k) => form[k] !== '';
  const check = has('impressions') && has('clicks') && has('cost')
    ? [
      `CTR ${rate(per(Number(form.clicks), Number(form.impressions)))}`,
      `Avg. CPC ${money(per(Number(form.cost), Number(form.clicks)))}`,
      has('conversions') && `Cost / conv. ${money(per(Number(form.cost), Number(form.conversions)))}`,
    ].filter(Boolean).join(' · ')
    : null;

  return (
    <Modal title={isNew ? 'Add a month’s results' : `Edit ${initial.campaign_name} — ${fmtMonth(initial.month)}`} onClose={onClose}>
      <form onSubmit={submit}>
        <details className="policy-note">
          <summary>Where these numbers are in Google Ads</summary>
          <ul>
            <li>Open <strong>Campaigns</strong> and set the date range (top right) to last month.</li>
            <li>Copy the campaign’s row: <strong>Impr.</strong>, <strong>Clicks</strong>, <strong>Cost</strong> and <strong>Conversions</strong>.</li>
            <li>A column missing? <strong>Columns</strong>, above the table, adds it.</li>
            <li>To keep a copy, the download icon above the table saves it as a PDF — file it with <strong>Documents → Add a file</strong>.</li>
          </ul>
        </details>
        <div className="form-grid">
          <Field label="Campaign">
            <SelectInput value={form.campaign_id} onChange={(v) => set('campaign_id', v)} placeholder="Choose…"
              options={campaigns.map((c) => ({ value: c.id, label: c.status === 'active' ? c.name : `${c.name} (${c.status})` }))} />
          </Field>
          <Field label="Month">
            <input className="input" type="month" value={form.month} onChange={(e) => set('month', e.target.value)} />
          </Field>
          <Field label="Impressions" hint="“Impr.” — times the ads were shown">
            <input className="input" type="number" min="0" step="1" value={form.impressions}
              onChange={(e) => set('impressions', e.target.value)} autoFocus={!!initial.campaign_id} />
          </Field>
          <Field label="Clicks">
            <input className="input" type="number" min="0" step="1" value={form.clicks} onChange={(e) => set('clicks', e.target.value)} />
          </Field>
          <Field label="Cost (USD)" hint="What Google charged for the month">
            <input className="input" type="number" min="0" step="any" value={form.cost} onChange={(e) => set('cost', e.target.value)} />
          </Field>
          <Field label="Conversions" hint="Can have decimals — Google shares credit between ads">
            <input className="input" type="number" min="0" step="any" value={form.conversions}
              onChange={(e) => set('conversions', e.target.value)} />
          </Field>
          <div className="full">
            <Field label="Notes" hint="What changed this month — a new ad, a budget change, a pause">
              <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
            </Field>
          </div>
        </div>
        {check && <p className="form-note">{check} — these should match the same columns in Google Ads.</p>}
        {!isNew && lastChanged(initial) && <p className="form-note">{lastChanged(initial)}</p>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add results' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------------------------------------------------------- the page */

// One of the month's headline figures: its value, a line of context, and its
// change against the month before.
function Tile({ label, value, meter, note, delta }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {meter}
      {note && <div className="sub">{note}</div>}
      {delta && <div className="sub">{delta}</div>}
    </div>
  );
}

export default function Ads() {
  const { can } = useAuth();
  const campaigns = useLoad(() => api('/marketing/campaigns'));
  const results = useLoad(() => api('/marketing/ad-results'));
  const approvals = useLoad(() => api('/marketing/approved-ad-spend'));
  const adsStatus = useLoad(() => api('/ads/status'));
  const [editingCampaign, setEditingCampaign] = useState(null);
  const [editingResult, setEditingResult] = useState(null);
  const [banner, setBanner] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [talkId, setTalkId, closeTalk] = useOpenParam(searchParams, setSearchParams, 'campaign');

  const allCampaigns = campaigns.data || [];
  const allResults = results.data || [];
  const reloadAll = () => {
    campaigns.reload();
    results.reload();
  };
  const approvedIn = (month) =>
    (approvals.data || []).find((a) => a.month === month) || { approved: 0, pending: 0 };

  // Each campaign's latest month (the results arrive newest first).
  const latestOf = new Map();
  for (const r of allResults) if (!latestOf.has(r.campaign_id)) latestOf.set(r.campaign_id, r);

  // The newest month with results, every campaign together, against the month before.
  const month = allResults[0]?.month;
  const now = month ? sumMonth(allResults.filter((r) => r.month === month)) : null;
  const priorRows = month ? allResults.filter((r) => r.month === prevMonth(month)) : [];
  const before = priorRows.length ? sumMonth(priorRows) : null;
  const vs = before && monthLabel(prevMonth(month));

  // After the fact: that month's spend beyond what Expenses approved, or holds
  // waiting, for it.
  const spentCover = month ? approvedIn(month) : null;
  const unapproved = now && approvals.data ? now.cost - spentCover.approved - spentCover.pending : 0;

  // Before the fact: this month's running campaigns against what is approved
  // for them so far. Google will spend up to the budgets whether or not it is.
  const thisMonth = todayISO().slice(0, 7);
  const running = allCampaigns.filter((c) => c.status === 'active');
  const runningBudget = running.reduce((s, c) => s + (c.monthly_budget || 0), 0);
  const cover = approvedIn(thisMonth);
  const covered = cover.approved + cover.pending;
  const shortfall = approvals.data && running.length > 0 && covered < Math.max(runningBudget, 0.01) - 0.005;

  const remove = async (path, question) => {
    if (!window.confirm(question)) return;
    setBanner(null);
    try {
      await api(path, { method: 'DELETE' });
      reloadAll();
    } catch (err) {
      setBanner(err.message);
    }
  };

  const error = campaigns.error || results.error || approvals.error || banner;

  return (
    <>
      <PageHeader
        title="Marketing"
        sub="Our Google Ads campaigns, what they cost and what they bring in — the money itself is approved in Expenses"
        actions={
          <>
            <button className="btn" onClick={() => setEditingCampaign({})}>New campaign</button>
            <button className="btn primary" onClick={() => setEditingResult({})} disabled={!allCampaigns.length}
              title={allCampaigns.length ? undefined : 'Add a campaign first'}>
              Add a month’s results
            </button>
          </>
        }
      />
      <PageTabs label="Marketing" tabs={MARKETING_TABS} />
      {error && <div className="banner error">{error}</div>}

      {unapproved > 0.005 && (
        <div className="banner warn">
          Google Ads spent {fmtMoney(now.cost)} in {fmtMonth(month)}, but {coverText(spentCover)}.
          Submit {spentCover.approved + spentCover.pending ? `the ${fmtMoney(unapproved)} difference` : 'it'} so
          it is approved like any other spend.{' '}
          <Link className="btn small" to={expenseLink({
            date: monthEnd(month), amount: unapproved.toFixed(2),
            purpose: `Google Ads, ${fmtMonth(month)}: spend beyond the amount approved`,
          })}>
            Submit it for approval
          </Link>
        </div>
      )}
      {shortfall && (
        <div className="banner warn">
          {covered
            ? `Expenses has ${fmtMoney(covered)} for Google Ads in ${fmtMonth(thisMonth)}${cover.pending ? ' (some of it still waiting for approval)' : ''}, but the running campaigns may spend up to ${fmtMoney(runningBudget)}. Approve the rest, or lower the budgets in Google Ads.`
            : `No Google Ads spend is approved for ${fmtMonth(thisMonth)} yet, and ${running.length === 1 ? 'a campaign is' : `${running.length} campaigns are`} running. Google charges the card by itself — approve the month’s ad budget in Expenses first.`}{' '}
          <Link className="btn small" to={expenseLink({
            ...(runningBudget > covered ? { amount: (runningBudget - covered).toFixed(2) } : {}),
            purpose: `Google Ads, ${fmtMonth(thisMonth)}: ${running.map((c) => c.name).join(', ')}`,
          })}>
            Submit the month’s ad budget
          </Link>
        </div>
      )}

      {adsStatus.data && (
        <AdsConnection status={adsStatus.data} onChanged={() => { adsStatus.reload(); reloadAll(); }} />
      )}

      {now && (
        <>
          <div className="locker-head"><h2>{fmtMonth(month)} — all campaigns</h2></div>
          <div className="stat-grid">
            <Tile
              label="Spend" value={fmtMoney(now.cost)}
              meter={!now.unbudgeted && <SpendMeter spent={now.cost} budget={now.budget} />}
              note={now.unbudgeted ? 'not every campaign has a budget set'
                : now.cost > now.budget ? `${fmtMoney(now.cost - now.budget)} over the ${fmtMoney(now.budget)} budget`
                  : `of ${fmtMoney(now.budget)} budget`}
              delta={before && <Delta now={now.cost} before={before.cost} vs={vs} good="neutral" />}
            />
            <Tile
              label="Clicks" value={fmtCountShort(now.clicks)}
              note={`CTR ${rate(per(now.clicks, now.impressions))} of ${fmtCountShort(now.impressions)} impressions`}
              delta={before && <Delta now={now.clicks} before={before.clicks} vs={vs} />}
            />
            <Tile
              label="Conversions" value={fmtNum(now.conversions)} note="as Google Ads counts them"
              delta={before && <Delta now={now.conversions} before={before.conversions} vs={vs} />}
            />
            <Tile
              label="Cost per conversion" value={money(per(now.cost, now.conversions))}
              note={`Avg. CPC ${money(per(now.cost, now.clicks))}`}
              delta={before && (
                <Delta now={per(now.cost, now.conversions)} before={per(before.cost, before.conversions)} vs={vs} good="down" />
              )}
            />
          </div>
        </>
      )}

      <AdsReturns />
      <AdsSearchTerms />
      <AdsConversions />

      <HowItWorks open={campaigns.data?.length === 0} />

      <div className="locker-head">
        <h2>Campaigns {campaigns.data && <span className="count">{allCampaigns.length}</span>}</h2>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Campaign</th><th>Status</th><th className="num">Budget / month</th>
              <th>Last reported</th><th className="num">To date</th><th />
            </tr>
          </thead>
          <tbody>
            {allCampaigns.map((c) => {
              const last = latestOf.get(c.id);
              return (
                <tr key={c.id} title={lastChanged(c)}>
                  <td style={{ maxWidth: 320 }}>
                    <div className="strong">{c.name}</div>
                    {c.goal && <div className="cell-sub">{c.goal}</div>}
                    {c.landing_page && (
                      <div className="cell-sub">
                        <a href={c.landing_page} target="_blank" rel="noopener noreferrer" title={c.landing_page}>
                          {shortLink(c.landing_page)}
                        </a>
                      </div>
                    )}
                  </td>
                  <td><StatusBadge status={c.status} /></td>
                  <td className="num">
                    {money(c.monthly_budget)}
                    {c.start_date && <div className="cell-sub">since {fmtDate(c.start_date)}</div>}
                  </td>
                  <td>
                    {last ? (
                      <>
                        <div className="nowrap">{fmtMonth(last.month)} · {fmtMoney(last.cost)}</div>
                        <SpendMeter spent={last.cost} budget={c.monthly_budget} />
                        {c.monthly_budget != null && last.cost > c.monthly_budget && (
                          <div className="cell-sub">over its budget</div>
                        )}
                      </>
                    ) : <span className="dim">no results yet</span>}
                  </td>
                  <td className="num">
                    {c.months_reported ? (
                      <>
                        {fmtMoney(c.total_cost)}
                        <div className="cell-sub">{fmtCount(c.total_clicks)} clicks · {fmtNum(c.total_conversions)} conv.</div>
                        <div className="cell-sub">{money(per(c.total_cost, c.total_conversions))} per conversion</div>
                      </>
                    ) : <span className="dim">—</span>}
                  </td>
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setTalkId(c.id)} title="Notes, questions and tasks on this campaign">Discuss</button>
                    <button className="btn small ghost" onClick={() => setEditingResult({ campaign_id: c.id })}>Add results</button>
                    <button className="btn small ghost" onClick={() => setEditingCampaign(c)}>Edit</button>
                    {can('manager') && (
                      <button className="btn small ghost" onClick={() => remove(
                        `/marketing/campaigns/${c.id}`, `Delete the campaign “${c.name}”?`
                      )}>Delete</button>
                    )}
                  </td>
                </tr>
              );
            })}
            {campaigns.data && allCampaigns.length === 0 && (
              <tr><td colSpan={6}>
                <EmptyState>
                  No campaigns yet. Approve the first month’s budget in Expenses, then add the campaign with <strong>New campaign</strong>.
                </EmptyState>
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="locker-head">
        <h2>Monthly results {results.data && <span className="count">{allResults.length}</span>}</h2>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Month</th><th>Campaign</th><th className="num">Impr.</th><th className="num">Clicks</th>
              <th className="num">CTR</th><th className="num">Cost</th><th className="num">Avg. CPC</th>
              <th className="num">Conv.</th><th className="num">Cost / conv.</th><th />
            </tr>
          </thead>
          <tbody>
            {allResults.map((r) => (
              <tr key={r.id} title={lastChanged(r)}>
                <td className="strong nowrap">{fmtMonth(r.month)}</td>
                <td style={{ maxWidth: 260 }}>
                  {r.campaign_name}
                  {r.notes && <div className="cell-sub">{r.notes}</div>}
                </td>
                <td className="num">{fmtCount(r.impressions)}</td>
                <td className="num">{fmtCount(r.clicks)}</td>
                <td className="num">{rate(per(r.clicks, r.impressions))}</td>
                <td className="num">{fmtMoney(r.cost)}</td>
                <td className="num">{money(per(r.cost, r.clicks))}</td>
                <td className="num">{fmtNum(r.conversions)}</td>
                <td className="num">{money(per(r.cost, r.conversions))}</td>
                <td className="row-actions">
                  <button className="btn small ghost" onClick={() => setEditingResult(r)}>Edit</button>
                  {can('manager') && (
                    <button className="btn small ghost" onClick={() => remove(
                      `/marketing/ad-results/${r.id}`, `Remove the ${fmtMonth(r.month)} results for ${r.campaign_name}?`
                    )}>Delete</button>
                  )}
                </td>
              </tr>
            ))}
            {results.data && allResults.length === 0 && (
              <tr><td colSpan={10}>
                <EmptyState>
                  {allCampaigns.length
                    ? 'No results yet. Early each month, add last month’s figures for each campaign from Google Ads.'
                    : 'Results appear here once there is a campaign to add them to.'}
                </EmptyState>
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editingCampaign && (
        <CampaignForm initial={editingCampaign} onClose={() => setEditingCampaign(null)}
          onSaved={() => { setEditingCampaign(null); reloadAll(); }} />
      )}
      {editingResult && (
        <ResultsForm initial={editingResult} campaigns={allCampaigns} onClose={() => setEditingResult(null)}
          onSaved={() => { setEditingResult(null); reloadAll(); }} />
      )}
      {talkId && (
        <Modal size="lg" title={(allCampaigns.find((c) => c.id === talkId) || {}).name || 'Campaign'} onClose={closeTalk}>
          <p className="guide-summary">Everything the team is saying and doing about this campaign — ad copy to change, a landing page to fix, a question for the agency.</p>
          <Collaboration entityType="campaign" entityId={talkId} />
        </Modal>
      )}
    </>
  );
}
