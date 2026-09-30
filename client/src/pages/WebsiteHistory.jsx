// Marketing → Website history: how the company website has changed, how it
// scores each night, and what came after — visitors and enquiries.
//
// The history has four sources: what the nightly check finds changed on the
// live site; the site's own repository (its merged pull requests and audit
// reports); notes people add of what they changed and why; and the check's
// score of every page. Visitors (Google Analytics) and website enquiries are
// set beside it week by week, and each day something was changed shows the
// four weeks before against the weeks after.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, PageTabs, MARKETING_TABS, Modal, Field, SearchBox, EmptyState, Icon, Badge, Delta, useUrlSearch,
} from '../components/ui.jsx';
import { ColumnChart } from '../components/Charts.jsx';
import { timeAgo } from '../components/hub.jsx';
import { fmtDate, fmtCountShort, localDate, monthLabel, personName, todayISO } from '../format.js';

const DAY = 86400000;
const toDay = (iso) => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (iso, n) => isoOf(toDay(iso) + n * DAY);
const dayLabel = (iso) => `${Number(iso.slice(8, 10))} ${monthLabel(iso)}`;
const weekLabel = (iso) => `w/c ${dayLabel(iso)}`;
// The Monday of the week a day is in.
const mondayOf = (iso) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
const perWeek = (n, days) => (days > 0 ? (n * 7) / days : 0);
const fmtRate = (v) => (v >= 10 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, ''));

// What the timeline can be narrowed to.
const SHOW = [
  { key: 'all', label: 'All' },
  { key: 'made', label: 'Changes made', sources: ['repo', 'note'] },
  { key: 'found', label: 'Found each night', sources: ['check'] },
  { key: 'audit', label: 'Audits', sources: ['audit'] },
];
const SOURCE = {
  repo: { icon: 'wrench', label: 'Website change' },
  note: { icon: 'message', label: 'Noted' },
  check: { icon: 'activity', label: 'Nightly check' },
  audit: { icon: 'listChecks', label: 'Audit' },
};
// The changes that can move visitors or enquiries: what was made, and what the
// check saw change on the pages — not its findings about them.
const MOVES = new Set(['pr', 'note', 'page_added', 'page_back', 'page_gone', 'title', 'description', 'h1', 'content', 'file_added', 'file_changed', 'file_gone', 'file_back']);

const scoreKind = (s) => (s == null ? 'muted' : s >= 90 ? 'ok' : s >= 70 ? 'warn' : 'danger');

/** Per-day counts → { total, days covered } over [from, to). */
function windowOf(byDay, from, to, first) {
  let total = 0;
  let days = 0;
  for (let t = toDay(from); t < toDay(to); t += DAY) {
    const iso = isoOf(t);
    if (iso < first) continue;
    days += 1;
    total += byDay.get(iso) || 0;
  }
  return { total, days };
}

/**
 * The four weeks before a day against the weeks after it (up to four, or as
 * many as have passed), as a rate a week, for visitors and enquiries.
 */
function beforeAfter(day, visitors, enquiries, today) {
  const out = [];
  const end = addDays(day, 29) < today ? addDays(day, 29) : today;
  if (toDay(end) - toDay(day) < 8 * DAY) return out; // under a week after: too soon to say
  for (const [what, series] of [['Visitors', visitors], ['Enquiries', enquiries]]) {
    if (!series.first) continue;
    const before = windowOf(series.byDay, addDays(day, -28), day, series.first);
    const after = windowOf(series.byDay, addDays(day, 1), end, series.first);
    if (before.days < 7 || after.days < 7) continue;
    out.push({ what, before: perWeek(before.total, before.days), after: perWeek(after.total, after.days), weeks: Math.round(after.days / 7) });
  }
  return out;
}

function Tile({ label, value, sub, children }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
      {children && <div className="sub">{children}</div>}
    </div>
  );
}

// A score's change in whole points ("▲ +3 vs 30 days ago"): up is better.
function ScoreDelta({ now, before, vs, good = 'up' }) {
  if (now == null || before == null) return null;
  const diff = now - before;
  if (!diff) return <span className="delta muted">no change vs {vs}</span>;
  const kind = (diff > 0) === (good === 'up') ? 'ok' : 'danger';
  return <span className={`delta ${kind}`}>{diff > 0 ? '▲ +' : '▼ −'}{Math.abs(diff)} vs {vs}</span>;
}

function NoteForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    // A note's date is stored as the day chosen (at noon in California), so it
    // is read back as that day wherever the reader is.
    day: initial.at ? String(initial.at).slice(0, 10) : todayISO(), title: initial.title || '', detail: initial.detail || '', path: initial.path || '',
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api(isNew ? '/website/history/notes' : `/website/history/notes/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body: form });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={isNew ? 'Log a change to the website' : 'Edit the note'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="What changed" hint="One line, the way you would say it to the team">
          <input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="New glass industry page with the GL-CAL data sheet" autoFocus />
        </Field>
        <div className="form-grid">
          <Field label="When">
            <input className="input" type="date" value={form.day} max={todayISO()} onChange={(e) => set('day', e.target.value)} />
          </Field>
          <Field label="Page" hint="Optional — its address on the website">
            <input className="input" value={form.path} onChange={(e) => set('path', e.target.value)} placeholder="/industries/glass" />
          </Field>
        </div>
        <Field label="Why, and what you expect" hint="Optional — the benefit to look for in the weeks after">
          <textarea className="input" value={form.detail} onChange={(e) => set('detail', e.target.value)} placeholder="Glass buyers asked for the batch chemistry; expect more glass enquiries" />
        </Field>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Log the change' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

function RepoCard({ repo, onChange }) {
  const [token, setToken] = useState('');
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      await api('/website/history/repo-token', { method: 'PUT', body: { token } });
      setToken('');
      setNote({ ok: true, text: 'Saved. New pull requests are added at each night’s check.' });
      onChange();
    } catch (err) {
      setNote({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm('Remove the repository token? The history already added stays.')) return;
    try {
      await api('/website/history/repo-token', { method: 'DELETE' });
      onChange();
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
  };
  return (
    <section className="card">
      <div className="card-title"><span className="card-title-main"><Icon name="key" size={15} />The website’s repository</span><span className="hint">optional</span></div>
      <div className="card-body">
        <p className="form-note">
          The history already holds every pull request merged on <strong>{repo.name}</strong> up to 29 Sep 2026. To add new ones each night,
          set a GitHub fine-grained token that can only read that one repository (Pull requests: read-only; nothing else).
          {repo.connected === 'server' && ' A token is set on the server.'}
          {repo.connected === 'app' && ' A token is set.'}
        </p>
        {repo.connected !== 'server' && (
          <form className="field-row" onSubmit={save}>
            <input className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)}
              placeholder={repo.connected ? 'Paste a new token to replace it' : 'github_pat_…'} style={{ flex: '1 1 260px' }} />
            <button className="btn" type="submit" disabled={busy || !token.trim()}>{busy ? 'Saving…' : 'Save token'}</button>
            {repo.connected === 'app' && <button className="btn ghost" type="button" onClick={remove}>Remove</button>}
          </form>
        )}
        {note && <div className={note.ok ? 'form-ok' : 'form-error'}>{note.text}</div>}
      </div>
    </section>
  );
}

function Entry({ c, site, canEdit, onEdit }) {
  const s = SOURCE[c.source] || SOURCE.check;
  return (
    <li className={`site-entry ${c.source}`}>
      <span className="tl-icon" title={s.label}><Icon name={s.icon} size={13} /></span>
      <div className="tl-body">
        <div className="site-entry-title">{c.title}</div>
        {c.detail && <div className="site-entry-detail">{c.detail}</div>}
        <div className="site-entry-meta">
          <span>{s.label}{c.source === 'note' && c.created_by_name ? ` by ${personName(c.created_by_name)}` : ''}</span>
          {c.path && c.path.startsWith('/') && (
            <a href={`${site}${c.path}`} target="_blank" rel="noopener noreferrer">{c.path} <Icon name="external" size={11} /></a>
          )}
          {c.url && (
            <a href={c.url} target="_blank" rel="noopener noreferrer">
              {c.source === 'audit' ? 'The report' : c.ref?.startsWith('pr:') ? `Pull request ${c.ref.slice(3)}` : 'Link'} <Icon name="external" size={11} />
            </a>
          )}
          {c.source === 'note' && canEdit(c) && <button className="btn small ghost" onClick={() => onEdit(c)}>Edit</button>}
        </div>
      </div>
    </li>
  );
}

export default function WebsiteHistory() {
  const { user, can } = useAuth();
  const isManager = can('manager');
  const { data, error, reload } = useLoad(() => api('/website/history'));
  const [searchParams] = useSearchParams();
  const [q, setQ] = useUrlSearch(searchParams);
  const [show, setShow] = useState('all');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const [allPages, setAllPages] = useState(false);
  const [dayLimit, setDayLimit] = useState(10);

  const today = todayISO();
  const site = data?.site || 'https://www.aragocorminerals.com';
  const labels = data?.issue_labels || {};
  const audits = data?.audits || [];
  const pages = data?.pages || [];
  const changes = data?.changes || [];
  const latest = audits[audits.length - 1];
  const monthAgo = [...audits].reverse().find((a) => localDate(a.checked_at) <= addDays(today, -30)) || (audits.length > 1 ? audits[0] : null);

  const series = (rows, key) => {
    const byDay = new Map(rows.map((r) => [r.date, r[key] || 0]));
    return { byDay, first: rows.length ? rows[0].date : null };
  };
  const visitors = series(data?.visitors || [], 'users');
  const enquiries = series(data?.enquiries || [], 'n');
  const sum = (s, from, to) => windowOf(s.byDay, from, to, s.first || from).total;
  const madeIn = (from, to) => changes.filter((c) => (c.source === 'repo' || c.source === 'note') && localDate(c.at) >= from && localDate(c.at) < to).length;

  // Weeks from the first thing in the history (at most 26), Monday to Sunday.
  const firstDay = changes.length ? localDate(changes[changes.length - 1].at) : today;
  const weeks = [];
  for (let w = mondayOf(firstDay < addDays(today, -182) ? addDays(today, -182) : firstDay); w <= today; w = addDays(w, 7)) weeks.push(w);
  const weekly = (fn) => weeks.map((w) => ({ week: w, quantity: fn(w, addDays(w, 7)) }));
  const changesWeekly = weekly((a, b) => madeIn(a, b));
  const visitorsWeekly = weekly((a, b) => sum(visitors, a, b));
  const enquiriesWeekly = weekly((a, b) => sum(enquiries, a, b));
  const scoreDaily = (() => {
    const byDay = new Map();
    for (const a of audits) byDay.set(localDate(a.checked_at), a.score ?? 0);
    return [...byDay].slice(-60).map(([date, quantity]) => ({ date, quantity }));
  })();

  const needle = q.trim().toLowerCase();
  const wanted = SHOW.find((s) => s.key === show);
  const shown = changes.filter((c) => (!wanted.sources || wanted.sources.includes(c.source))
    && (!needle || [c.title, c.detail, c.path, c.created_by_name].some((v) => v && String(v).toLowerCase().includes(needle))));
  const days = [];
  for (const c of shown) {
    const d = localDate(c.at);
    if (!days.length || days[days.length - 1].day !== d) days.push({ day: d, items: [] });
    days[days.length - 1].items.push(c);
  }

  const issues = Object.entries(latest ? JSON.parse(latest.detail || '{}') : {})
    .sort((a, b) => b[1] - a[1] || String(labels[a[0]]).localeCompare(String(labels[b[0]])));
  const worstFirst = [...pages].sort((a, b) => (a.score ?? 0) - (b.score ?? 0) || a.path.localeCompare(b.path));
  const canEdit = (c) => isManager || c.created_by === user?.id;

  const checkNow = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const r = await api('/website/check', { method: 'POST' });
      setBanner({ kind: 'ok', text: `Done: ${r.message}` });
    } catch (err) {
      setBanner({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
      reload();
    }
  };

  const vsMonth = monthAgo ? (localDate(monthAgo.checked_at) <= addDays(today, -30) ? '30 days ago' : `the first check (${fmtDate(monthAgo.checked_at)})`) : null;
  const last30 = addDays(today, -29);
  const prev30 = addDays(today, -59);
  const tomorrow = addDays(today, 1);

  return (
    <>
      <PageHeader
        title="Marketing"
        sub="How the website has changed and how it scores each night — with the visitors and enquiries that came after"
        actions={
          <>
            <SearchBox value={q} onChange={setQ} placeholder="Search the history…" />
            <button className="btn" onClick={() => setEditing({})}>Log a change</button>
            {isManager && <button className="btn" disabled={busy} onClick={checkNow}>{busy ? 'Checking the website…' : 'Check the website now'}</button>}
          </>
        }
      />
      <PageTabs label="Marketing" tabs={MARKETING_TABS} />
      {error && <div className="banner error">{error}</div>}
      {banner && <div className={`banner ${banner.kind}`}>{banner.text}</div>}
      {data?.checked && !data.checked.ok && (
        <div className="banner warn">The last website check ran into a problem ({fmtDate(data.checked.finished_at)}): {data.checked.message}</div>
      )}

      {data && (
        <div className="stat-grid">
          <Tile label="Site score" value={latest ? `${latest.score}` : '—'} sub={latest ? `out of 100 · checked ${timeAgo(latest.checked_at)}` : 'after the first nightly check'}>
            {latest && monthAgo && monthAgo !== latest ? <ScoreDelta now={latest.score} before={monthAgo.score} vs={vsMonth} /> : null}
          </Tile>
          <Tile label="Things to fix" value={latest ? fmtCountShort(latest.issues) : '—'} sub={latest ? `across ${latest.pages} pages` : ''}>
            {latest && monthAgo && monthAgo !== latest ? <ScoreDelta now={latest.issues} before={monthAgo.issues} vs={vsMonth} good="down" /> : null}
          </Tile>
          <Tile label="Changes made, last 30 days" value={fmtCountShort(madeIn(last30, tomorrow))}>
            <Delta now={madeIn(last30, tomorrow)} before={madeIn(prev30, last30)} vs="the 30 days before" good="neutral" />
          </Tile>
          <Tile label="Website enquiries, last 30 days" value={fmtCountShort(sum(enquiries, last30, tomorrow))}>
            <Delta now={sum(enquiries, last30, tomorrow)} before={sum(enquiries, prev30, last30)} vs="the 30 days before" />
          </Tile>
          <Tile label="Visitors, last 30 days" value={visitors.first ? fmtCountShort(sum(visitors, last30, tomorrow)) : '—'}
            sub={visitors.first ? '' : 'once Google Analytics is connected'}>
            {visitors.first && <Delta now={sum(visitors, last30, tomorrow)} before={sum(visitors, prev30, last30)} vs="the 30 days before" />}
          </Tile>
        </div>
      )}

      {data && weeks.length > 1 && (
        <section className="card site-weeks">
          <div className="card-title">
            <span className="card-title-main"><Icon name="activity" size={15} />Week by week</span>
            <span className="hint">changes made, then what came after — {weekLabel(weeks[0])} to now</span>
          </div>
          <div className="card-body site-weeks-grid">
            {[
              ['Changes made', changesWeekly, 'changes'],
              ['Visitors', visitorsWeekly, 'visitors'],
              ['Website enquiries', enquiriesWeekly, 'enquiries'],
            ].map(([title, rows, what]) => (
              <div key={title}>
                <ColumnChart data={rows} xKey="week" label={weekLabel} fmt={fmtCountShort} what={what} ariaLabel={`${title} by week`}
                  whole tickEvery={Math.max(1, Math.ceil(rows.length / 4))}
                  headline={
                    <div className="chart-headline">
                      <span className="big">{fmtCountShort(rows[rows.length - 1].quantity)}</span>
                      <span className="note">{title.toLowerCase()} this week · {fmtCountShort(rows[rows.length - 2].quantity)} the week before</span>
                    </div>
                  } />
              </div>
            ))}
          </div>
          {!visitors.first && <p className="form-note" style={{ padding: '0 20px 12px' }}>Visitors appear once Google Analytics is connected (Marketing → Website analytics).</p>}
        </section>
      )}

      <div className="dash-columns" style={{ margin: '16px 0' }}>
        <div className="dash-col">
          <section className="card">
            <div className="card-title">
              <span className="card-title-main"><Icon name="clock" size={15} />What changed, and when</span>
              <span className="hint">{needle ? `${shown.length} of ${changes.length}` : `${changes.length} entries`}</span>
            </div>
            <div className="card-body">
              <div className="list-tools">
                <div className="seg" role="group" aria-label="Show">
                  {SHOW.map((s) => (
                    <button key={s.key} className={show === s.key ? 'active' : ''} aria-pressed={show === s.key} onClick={() => setShow(s.key)}>{s.label}</button>
                  ))}
                </div>
              </div>
              {data && days.length === 0 && (
                <EmptyState>{needle ? `Nothing in the history matches “${q.trim()}”.` : 'Nothing here yet.'}</EmptyState>
              )}
              {days.slice(0, dayLimit).map((d) => {
                const moved = d.items.some((c) => MOVES.has(c.kind));
                const effect = moved ? beforeAfter(d.day, visitors, enquiries, today) : [];
                return (
                  <div className="site-day" key={d.day}>
                    <div className="site-day-head">
                      <strong>{fmtDate(d.day)}</strong>
                      {effect.length > 0 && (
                        <span className="site-effect" title="A week on average: the 4 weeks before this day against the weeks after it (other changes in those weeks count too)">
                          {effect.map((e) => {
                            const up = e.after > e.before;
                            const same = Math.abs(e.after - e.before) < 0.05;
                            return (
                              <span key={e.what} className={same ? '' : up ? 'up' : 'down'}>
                                {e.what} a week {fmtRate(e.before)} → {fmtRate(e.after)}{same ? '' : up ? ' ▲' : ' ▼'}
                              </span>
                            );
                          })}
                          <span className="dim">4 weeks before · {effect[0].weeks} week{effect[0].weeks === 1 ? '' : 's'} after</span>
                        </span>
                      )}
                    </div>
                    <ul className="timeline site-timeline">
                      {d.items.map((c) => <Entry key={c.id} c={c} site={site} canEdit={canEdit} onEdit={setEditing} />)}
                    </ul>
                  </div>
                );
              })}
              {days.length > dayLimit && (
                <button className="btn small ghost site-more" onClick={() => setDayLimit((n) => n + 20)}>
                  Show earlier days ({days.length - dayLimit} more)
                </button>
              )}
            </div>
          </section>
        </div>

        <div className="dash-col">
          <section className="card">
            <div className="card-title"><span className="card-title-main"><Icon name="checkSquare" size={15} />Site score by night</span><span className="hint">out of 100</span></div>
            <div className="card-body">
              {scoreDaily.length > 0
                ? (
                  <ColumnChart data={scoreDaily} xKey="date" label={dayLabel} what="score" ariaLabel="Site score by night" whole
                    tickEvery={Math.max(1, Math.ceil(scoreDaily.length / 5))}
                    headline={
                      <div className="chart-headline">
                        <span className="big">{scoreDaily[scoreDaily.length - 1].quantity}</span>
                        <span className="note">
                          on {dayLabel(scoreDaily[scoreDaily.length - 1].date)}
                          {scoreDaily.length > 1 && ` · ${scoreDaily[scoreDaily.length - 2].quantity} on ${dayLabel(scoreDaily[scoreDaily.length - 2].date)}`}
                        </span>
                      </div>
                    } />
                )
                : <EmptyState>The first check runs early tomorrow morning{isManager ? <> — or press <strong>Check the website now</strong></> : ''}.</EmptyState>}
            </div>
          </section>

          <section className="card">
            <div className="card-title"><span className="card-title-main"><Icon name="alert" size={15} />Things to fix</span><span className="hint">pages affected</span></div>
            <div className="card-body">
              {issues.length === 0
                ? <EmptyState>{latest ? 'Nothing: every page passes every check.' : 'After the first check.'}</EmptyState>
                : (
                  <ul className="site-issues">
                    {issues.map(([code, n]) => <li key={code}><span>{labels[code] || code}</span><span className="num">{n}</span></li>)}
                  </ul>
                )}
            </div>
          </section>

          {isManager && data?.repo && <RepoCard repo={data.repo} onChange={reload} />}
        </div>
      </div>

      {pages.length > 0 && (
        <>
          <div className="locker-head">
            <h2>Pages <span className="count">{pages.length} · worst first</span></h2>
          </div>
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr><th>Page</th><th className="num">Score</th><th>Things to fix</th><th className="num">Words</th><th>Content changed</th></tr>
              </thead>
              <tbody>
                {(allPages ? worstFirst : worstFirst.slice(0, 12)).map((p) => (
                  <tr key={p.path}>
                    <td>
                      <a className="strong" href={`${site}${p.path}`} target="_blank" rel="noopener noreferrer">{p.path}</a>
                      {p.title && <div className="cell-sub">{p.title}</div>}
                    </td>
                    <td className="num"><Badge kind={scoreKind(p.score)}>{p.score ?? '—'}</Badge></td>
                    <td className="site-page-issues">
                      {p.status !== 200 && <Badge kind="danger">{labels.not_ok || 'Did not load'}{p.status ? ` (${p.status})` : ''}</Badge>}{' '}
                      {p.issues.length ? p.issues.map((c) => labels[c] || c).join(' · ') : p.status === 200 && <span className="dim">—</span>}
                    </td>
                    <td className="num">{p.words ?? '—'}</td>
                    <td className="nowrap">{p.changed_at ? fmtDate(p.changed_at) : <span className="dim">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {worstFirst.length > 12 && (
              <div style={{ padding: '8px 12px' }}>
                <button className="btn small ghost" onClick={() => setAllPages((v) => !v)}>{allPages ? 'Show the 12 worst' : `Show all ${worstFirst.length}`}</button>
              </div>
            )}
          </div>
        </>
      )}

      {editing && (
        <NoteForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </>
  );
}
