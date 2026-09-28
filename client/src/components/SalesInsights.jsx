// What turns into business (server/src/leads.js salesInsights): the win /
// loss card on Quotes, and the Insights view of Leads & customers — the
// numbers, why deals are lost, and the few things they say in plain words.
import { useState } from 'react';
import { api } from '../api.js';
import { useLoad, SelectInput, Icon } from './ui.jsx';
import { fmtMoney } from '../format.js';

const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
export const PERIODS = [
  { value: 90, label: 'Last 90 days' },
  { value: 180, label: 'Last 6 months' },
  { value: 365, label: 'Last 12 months' },
  { value: 730, label: 'Last 2 years' },
];

export function useInsights(initial = 365) {
  const [days, setDays] = useState(initial);
  const r = useLoad(() => api(`/customers/insights?days=${days}`), [days]);
  return { ...r, days, setDays };
}

export function Sentences({ items }) {
  if (!items?.length) return null;
  return (
    <ul className="ads-insights">
      {items.map((i) => (
        <li key={i.text} className={i.kind}>
          <Icon name={i.kind === 'warn' ? 'alert' : i.kind === 'ok' ? 'check' : 'help'} size={14} />{i.text}
        </li>
      ))}
    </ul>
  );
}

function Tile({ label, value, note }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {note && <div className="sub">{note}</div>}
    </div>
  );
}

// Loss reasons as bars: each kind's share, with what was actually said.
function Reasons({ groups, total, empty }) {
  if (!groups.length) return <p className="dim" style={{ margin: 0 }}>{empty}</p>;
  return (
    <ul className="reason-bars">
      {groups.map((g) => (
        <li key={g.key} title={g.examples.length ? g.examples.map((e) => `“${e}”`).join('\n') : undefined}>
          <span className="reason-label">{g.label}</span>
          <span className="reason-num">{g.count}</span>
          <span className="reason-bar"><i style={{ width: `${Math.max(4, Math.round((g.count / Math.max(total, 1)) * 100))}%` }} /></span>
          {g.examples[0] && <span className="reason-example">“{g.examples[0]}”</span>}
        </li>
      ))}
    </ul>
  );
}

/** Quotes: how many are won, what they were worth, and why the rest were not. */
export function WinLoss() {
  const r = useInsights(365);
  const q = r.data?.quotes;
  if (!r.data || (!q.decided && !q.open)) return null;
  const quoteWords = r.data.insights.filter((i) => /quote/i.test(i.text));
  return (
    <section className="card win-loss">
      <div className="card-title">
        <span className="card-title-main"><Icon name="activity" size={15} />Win / loss</span>
        <SelectInput value={r.days} onChange={(v) => r.setDays(Number(v))} options={PERIODS} aria-label="Period" style={{ width: 'auto' }} />
      </div>
      <div className="card-body">
        <div className="stat-grid">
          <Tile label="Win rate" value={pct(q.win_rate)} note={q.decided ? `${q.accepted} of ${q.decided} answered` : 'no answers yet'} />
          <Tile label="Won" value={fmtMoney(q.won_value)} note={`${q.accepted} quote${q.accepted === 1 ? '' : 's'} accepted`} />
          <Tile label="Lost" value={fmtMoney(q.lost_value)} note={`${q.declined} declined · ${q.expired} expired`} />
          <Tile label="Waiting" value={fmtMoney(q.open_value)}
            note={q.median_days_to_answer == null ? `${q.open} without an answer`
              : q.median_days_to_answer === 0 ? 'answered the same day, typically' : `answers take ${q.median_days_to_answer} days, typically`} />
        </div>
        <Sentences items={quoteWords} />
        <div className="section-label">Why quotes are declined</div>
        <Reasons groups={r.data.decline_reasons} total={q.declined} empty="No quote declined in this period." />
      </div>
    </section>
  );
}

function SourceTable({ rows, first }) {
  return (
    <div className="card table-wrap">
      <table className="table">
        <thead>
          <tr><th>{first}</th><th className="num">Leads</th><th className="num">Sampled</th><th className="num">Customers</th><th className="num">Not a fit</th><th className="num">Become customers</th></tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.key || 'none'}>
              <td className={s.key ? 'strong' : 'dim'}>{s.label}</td>
              <td className="num">{s.leads}</td>
              <td className="num">{s.sampled}</td>
              <td className="num strong">{s.customers}</td>
              <td className="num">{s.lost}</td>
              <td className="num">
                <span className="conv-bar"><i style={{ width: `${Math.round((s.conversion || 0) * 100)}%` }} /></span>
                {pct(s.conversion)}
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={6} className="dim">No new companies in this period.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/** Leads: where customers come from, what samples lead to, why companies are lost. */
export function WhatConverts() {
  const r = useInsights(365);
  if (r.error) return <div className="banner error">{r.error}</div>;
  if (!r.data) return <p className="dim">Working it out…</p>;
  const d = r.data;
  const smp = d.samples;
  return (
    <div className="what-converts">
      <div className="locker-head">
        <h2>What turns into business</h2>
        <SelectInput value={r.days} onChange={(v) => r.setDays(Number(v))} options={PERIODS} aria-label="Period" style={{ width: 'auto' }} />
      </div>
      <Sentences items={d.insights} />
      {!d.insights.length && <p className="guide-summary">Not enough yet to say much — the more quotes are answered and leads closed with a reason, the more this page can tell.</p>}
      <div className="stat-grid">
        <Tile label="Quotes won" value={pct(d.quotes.win_rate)} note={`${d.quotes.accepted} of ${d.quotes.decided} answered`} />
        <Tile label="Samples that led somewhere" value={smp.with_outcome ? pct(smp.positive / smp.with_outcome) : '—'} note={`${smp.positive} of ${smp.with_outcome} with an outcome`} />
        <Tile label="First contact to first invoice" note="the median, for new customers"
          value={d.median_days_to_first_invoice == null ? '—' : d.median_days_to_first_invoice === 0 ? 'Same day' : `${d.median_days_to_first_invoice} days`} />
        <Tile label="Waiting on an answer" value={fmtMoney(d.quotes.open_value)} note={`${d.quotes.open} quote${d.quotes.open === 1 ? '' : 's'}`} />
      </div>
      <div className="locker-head"><h2>Where customers come from <span className="count">companies added in the period</span></h2></div>
      <SourceTable rows={d.by_source} first="Came from" />
      {d.by_segment.length > 0 && (
        <>
          <div className="locker-head"><h2>By market</h2></div>
          <SourceTable rows={d.by_segment} first="Segment" />
        </>
      )}
      <div className="locker-head"><h2>Why business is lost</h2></div>
      <div className="three-up">
        <section className="card">
          <div className="card-title"><span className="card-title-main">Quotes declined</span><span className="hint">{d.quotes.declined}</span></div>
          <div className="card-body"><Reasons groups={d.decline_reasons} total={d.quotes.declined} empty="None declined." /></div>
        </section>
        <section className="card">
          <div className="card-title"><span className="card-title-main">Companies not a fit</span><span className="hint">{d.not_fit_reasons.reduce((t, g) => t + g.count, 0)}</span></div>
          <div className="card-body"><Reasons groups={d.not_fit_reasons} total={d.not_fit_reasons.reduce((t, g) => t + g.count, 0)} empty="None closed." /></div>
        </section>
        <section className="card">
          <div className="card-title"><span className="card-title-main">Samples turned down</span><span className="hint">{smp.rejected}</span></div>
          <div className="card-body"><Reasons groups={smp.reasons} total={smp.rejected} empty="No sample turned down." /></div>
        </section>
      </div>
    </div>
  );
}
