// Marketing → Website analytics — the site's months from Google Analytics.
// Filled in each morning once connected (server ga4.js) — by the Google script,
// which needs no key file, or a service-account key file; typed in by hand
// until then, with the exported report filed in Documents.
// What the month brought in leads the page (enquiries, sample requests,
// quotes sent and won); the traffic is under it: one report per month, the
// newest set against the month before, then the last 90 days by day and last
// month's top pages. Once Google Analytics is connected and well, its card is
// one line.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, PageTabs, MARKETING_TABS, Modal, Field, EmptyState, Delta, Icon, num } from '../components/ui.jsx';
import { toBase64 } from '../components/Attachments.jsx';
import { ColumnChart } from '../components/Charts.jsx';
import { analyticsScript } from '../analyticsScript.js';
import { fmtCount, fmtCountShort, fmtDate, fmtMonth, fmtMoneyCompact, monthLabel, monthName, prevMonth, todayISO, personName } from '../format.js';

// What the vault takes for an exported report, by file extension.
const FORMATS = { pdf: 'pdf', csv: 'csv', xlsx: 'xlsx', png: 'png', jpg: 'jpg', jpeg: 'jpg', webp: 'webp' };
const MAX_BYTES = 25 * 1024 * 1024; // the vault's limit

const lastChanged = (row) =>
  row.updated_by_name ? `Last changed ${fmtDate(row.updated_at)} by ${personName(row.updated_by_name)}` : row.updated_at ? `Pulled from Google Analytics ${fmtDate(row.updated_at)}` : undefined;

const dayLabel = (iso) => `${Number(iso.slice(8, 10))} ${monthLabel(iso)}`;
const hoursSince = (ts) => (Date.now() - new Date(`${String(ts).replace(' ', 'T')}Z`).getTime()) / 36e5;

// The Google script (analyticsScript.js), made here with this system's address
// and its own key, for a manager to paste once at script.google.com — where it
// runs as them, so no key file is needed.
function ScriptSetup() {
  const setup = useLoad(() => api('/marketing/ga/setup'));
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const script = setup.data ? analyticsScript({ url: `${window.location.origin}${setup.data.path}`, key: setup.data.key }) : '';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(script);
      setNote({ ok: true, text: 'Script copied.' });
    } catch {
      setNote({ ok: false, text: 'Could not copy — select it and copy it instead.' });
    }
  };
  const rotate = async () => {
    if (!window.confirm('Make a new key? The script at script.google.com stops working until it is pasted again with the new key.')) return;
    setNote(null);
    setBusy(true);
    try {
      await api('/marketing/ga/setup/rotate', { method: 'POST' });
      setup.reload();
      setNote({ ok: true, text: 'New key made — copy the script again and paste it over the old one at script.google.com.' });
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
    setBusy(false);
  };

  return (
    <div className="ga-script">
      <h3>Connect with a Google script — no key file</h3>
      <p className="guide-summary">
        It reads Google Analytics as you, so there is no key file and no Google Cloud project to set up. About five minutes, once:
      </p>
      <ol className="ga-steps">
        <li><strong>Copy the script</strong> below.</li>
        <li>At <a href="https://script.google.com/" target="_blank" rel="noopener noreferrer">script.google.com</a>: <strong>New project</strong>, paste it over what is there, and <strong>Save</strong>.</li>
        <li>On the left, <strong>Services → + → Google Analytics Data API → Add</strong>.</li>
        <li>
          Pick <strong>setUp</strong> in the function menu at the top → <strong>Run</strong> → <strong>Review permissions</strong> →
          choose the Google account that can see Google Analytics (if Google says the app is not verified: <strong>Advanced → Go to …</strong>)
          → tick <strong>Select all</strong> → <strong>Continue</strong>. It is your own script.
        </li>
        <li>The log shows what was sent. It then runs every morning by itself.</li>
      </ol>
      <div className="ads-script-head">
        <button className="btn primary small" onClick={copy} disabled={!script}>Copy the script</button>
        <span className="dim">It carries its own key to this system — keep it out of email and chat.</span>
      </div>
      {setup.error && <div className="form-error">{setup.error}</div>}
      <textarea className="input ads-script" readOnly rows={10} value={script || 'Loading…'} onFocus={(e) => e.target.select()}
        aria-label="The Google Analytics script" spellCheck={false} />
      <p className="form-note">
        <button className="link-btn" onClick={rotate} disabled={busy}>Make a new key</button> — if the script was shared by
        mistake. The old one stops working until the new one is pasted in.
      </p>
      {note && <div className={note.ok ? 'form-ok' : 'form-error'}>{note.text}</div>}
    </div>
  );
}

// The connection to Google Analytics: how it is connected — the Google script,
// or a service-account key file — when it last pulled, and a manager's way to
// connect it. The script leads: many Google organisations block key files.
// A key file is uploaded once, kept on the server and never shown again; the
// property id is typed in once. Either way can be undone from here.
function GoogleCard({ status, onChange }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [propertyId, setPropertyId] = useState(status.property_id || '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [showScript, setShowScript] = useState(false);
  const manager = can('manager');
  const last = status.last_run;
  const byScript = status.mode === 'script';
  // Nothing from the script here at all: a restored backup keeps who it was, not its runs or its key.
  const unheard = byScript && !last;
  const quiet = byScript && last && hoursSince(last.ran_at) > 36;

  const savePropertyId = async () => {
    setNote(null);
    setBusy(true);
    try {
      onChange(await api('/marketing/ga/settings', { method: 'PUT', body: { property_id: propertyId } }));
      setNote({ ok: true, text: 'Saved.' });
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
    setBusy(false);
  };
  const uploadKey = async (file) => {
    if (!file) return;
    setNote(null);
    setBusy(true);
    try {
      if (file.size > 20000) throw new Error('That is not a Google key file — upload the small .json file Google downloaded');
      const next = await api('/marketing/ga/key', { method: 'PUT', body: { key_json: await file.text() } });
      onChange(next);
      setNote({ ok: true, text: next.mode === 'key' ? 'Key saved. Press Sync now to pull the figures.' : 'Key saved — it takes over once you stop using the script.' });
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
    setBusy(false);
  };
  const removeKey = async () => {
    if (!window.confirm('Remove the Google key? The figures stop pulling until a key is uploaded again; what was pulled stays.')) return;
    setNote(null);
    try {
      onChange(await api('/marketing/ga/key', { method: 'DELETE' }));
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
  };
  const stopScript = async () => {
    if (!window.confirm('Stop using the Google script? Its key stops working, so delete the project at script.google.com too. What it sent stays.')) return;
    setNote(null);
    try {
      onChange(await api('/marketing/ga/setup', { method: 'DELETE' }));
      setShowScript(false);
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
  };
  const syncNow = async () => {
    setNote(null);
    setBusy(true);
    try {
      const r = await api('/marketing/ga/sync', { method: 'POST' });
      onChange(r.status, true);
      setNote({ ok: true, text: `Pulled: ${r.message}.` });
    } catch (err) {
      setNote({ ok: false, text: err.message });
    }
    setBusy(false);
  };

  // Connected and sending (a pull in the last day and a half, however it is
  // connected): one line, the details a click away.
  const well = status.mode && last && last.ok && hoursSince(last.ran_at) <= 36 && (byScript || status.configured);
  if (well && !open && !showScript) {
    return (
      <div className="ga-line">
        <Icon name="check" size={15} />
        <span><strong>Google Analytics</strong> connected{byScript ? ' (the Google script)' : ''} · last pull {fmtDate(last.ran_at)}: {last.message}</span>
        <button className="link-btn" onClick={() => setOpen(true)}>Details</button>
      </div>
    );
  }

  return (
    <section className="card">
      <div className="card-title">
        <span className="card-title-main"><Icon name="globe" size={15} />Google Analytics</span>
        <span className="hint">
          {!status.mode ? 'not connected'
            : byScript ? (unheard ? 'waiting for the Google script' : quiet ? 'the script has stopped' : !last.ok ? 'the Google script’s last run had problems' : 'connected — the Google script sends it every morning')
              : status.configured ? 'connected — pulls every morning' : 'nearly there'}
        </span>
      </div>
      <div className="card-body">
        {!status.mode && (
          <p className="guide-summary">
            Not connected yet, so the figures below are typed in each month. Connect it once and this page fills itself in every
            morning — users, sessions, engagement, key events, where visitors came from, the top pages.
          </p>
        )}
        {manager && (!status.mode || showScript || unheard) && <ScriptSetup />}
        {!manager && !status.mode && <p className="form-note">A manager connects it — with a Google script, no key file needed.</p>}
        {manager && !status.account_email && (
          <details className="policy-note ga-keyfile">
            <summary>Or connect with a Google key file</summary>
            <p>
              Some Google organisations block key files — Google Cloud then says “Service account key creation is disabled”.
              If yours does, use the Google script instead; it reads the same figures.
            </p>
            <ol className="ga-steps">
              <li>At <a href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer">console.cloud.google.com</a>, make a project (any name), then <strong>APIs &amp; Services → Library</strong> → enable <strong>Google Analytics Data API</strong>.</li>
              <li><strong>IAM &amp; Admin → Service accounts → Create</strong> (no roles needed). Open it → <strong>Keys → Add key → JSON</strong>: a small file downloads.</li>
              <li>In Google Analytics, <strong>Admin → Property access management → +</strong>: add the account’s email (it ends <code>iam.gserviceaccount.com</code>) as <strong>Viewer</strong>.</li>
              <li>Upload the file here.</li>
            </ol>
            <label className="btn ga-upload">
              {busy ? 'Checking…' : 'Upload the key file'}
              <input type="file" accept=".json,application/json" hidden disabled={busy}
                onChange={(e) => { uploadKey(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </details>
        )}
        {status.mode === 'key' && !status.property_id && (
          <p className="guide-summary">
            The key for <strong>{status.account_email}</strong> is set. Make sure that email is a Viewer on the GA4 property
            (Admin → Property access management), then enter the property id here.
          </p>
        )}
        <div className="ga-row">
          <Field label="GA4 property id" hint="Google Analytics → Admin → Property details — a number">
            <div className="ga-inline">
              <input className="input" inputMode="numeric" value={propertyId} onChange={(e) => setPropertyId(e.target.value)}
                placeholder="e.g. 123456789" disabled={!manager} style={{ maxWidth: 200 }} />
              {manager && <button className="btn" onClick={savePropertyId} disabled={busy || propertyId === (status.property_id || '')}>Save</button>}
            </div>
          </Field>
          <div className="ga-status">
            {byScript && (
              <div>
                <span className="dim">Sent by</span> the Google script{status.script_account && <>, as {status.script_account}</>}
                {manager && !unheard && <> · <button className="link-btn" onClick={() => setShowScript((v) => !v)}>{showScript ? 'hide the script' : 'the script and its key'}</button></>}
                {manager && <> · <button className="link-btn" onClick={stopScript}>stop using the script</button></>}
              </div>
            )}
            {unheard && (
              <div className="late-text">
                The Google script has not sent anything yet — copy it again, paste it over the old one at script.google.com and run setUp.
              </div>
            )}
            {status.account_email && (
              <div>
                <span className="dim">{status.mode === 'key' ? 'Reads as' : 'A key file is set too, for'}</span> {status.account_email}
                {status.key_source === 'server' && <span className="dim"> · key set on the server</span>}
                {status.key_source === 'app' && manager && <> · <button className="link-btn" onClick={removeKey}>remove key</button></>}
              </div>
            )}
            {status.mode && last ? (
              <div className={last.ok && !quiet ? '' : 'late-text'}>
                <span className="dim">Last pull</span> {fmtDate(last.ran_at)} — {last.ok ? last.message : `failed: ${last.message}`}
                {quiet && <div>It has not sent anything for over a day — at script.google.com, the project → Executions shows why.</div>}
              </div>
            ) : status.mode === 'key' && status.configured && <div className="dim">Not pulled yet — the first run is on the next morning, or Sync now.</div>}
            {/* setUp, not sync: it also sets the daily run, which a run that failed may not have. */}
            {byScript && !unheard && (
              <div className="dim">
                {last.ok ? 'It runs every morning by itself. To run it now' : 'Once that is fixed'}: script.google.com → the project → setUp → Run.
              </div>
            )}
            {manager && status.mode === 'key' && status.configured && (
              <button className="btn primary small" onClick={syncNow} disabled={busy}>{busy ? 'Pulling…' : 'Sync now'}</button>
            )}
          </div>
        </div>
        {note && <div className={note.ok ? 'form-ok' : 'form-error'}>{note.text}</div>}
        {well && open && <button className="link-btn" onClick={() => setOpen(false)} style={{ marginTop: 8 }}>Show as one line</button>}
      </div>
    </section>
  );
}

// What marketing brought in: the month's enquiries, sample requests, quotes
// sent and quotes won, each against the month before, each opening its list.
function Results() {
  const thisMonth = todayISO().slice(0, 7);
  const [month, setMonth] = useState(prevMonth(thisMonth));
  const { data: loaded, error } = useLoad(() => api(`/marketing/results?month=${month}`), [month]);
  // The month just asked for, not the one still on screen from before.
  const data = loaded?.month === month ? loaded : null;
  // This month so far is set against the same days of the month before.
  const vs = data?.through ? `${monthLabel(data.before)} 1–${data.before_through}` : monthLabel(prevMonth(month));
  const state = error ? '—' : '…';
  return (
    <>
      <div className="locker-head">
        <h2>Business results <span className="count">{month === thisMonth ? `${monthName(month)} so far` : `${monthName(month)}, the last full month`}</span></h2>
        <div className="seg" role="group" aria-label="Month">
          <button type="button" className={month !== thisMonth ? 'active' : ''} aria-pressed={month !== thisMonth} onClick={() => setMonth(prevMonth(thisMonth))}>{monthName(prevMonth(thisMonth))}</button>
          <button type="button" className={month === thisMonth ? 'active' : ''} aria-pressed={month === thisMonth} onClick={() => setMonth(thisMonth)}>{monthName(thisMonth)} so far</button>
        </div>
      </div>
      {error && <div className="banner error">The business results could not be loaded: {error}</div>}
      <div className="stat-grid kpis results-grid">
        <ResultTile to="/customers" label="Website enquiries" value={data?.enquiries} before={data?.enquiries_before} vs={vs} empty={state}
          note="forms sent from the website" />
        <ResultTile to="/samples" label="Sample requests" value={data?.samples} before={data?.samples_before} vs={vs} empty={state}
          note="asked for, from any source" />
        <ResultTile to="/quotes" label="Quotes sent" value={data?.quotes} before={data?.quotes_before} vs={vs} empty={state}
          note={data && data.quotes > 0 ? `${fmtMoneyCompact(data.quoted)} quoted` : 'issued in the month'} />
        <ResultTile to="/quotes" label="Wins" value={data?.wins} before={data?.wins_before} vs={vs} empty={state}
          note={data && data.wins > 0 ? `${fmtMoneyCompact(data.won)} accepted` : 'quotes accepted in the month'} />
      </div>
    </>
  );
}

function ResultTile({ to, label, value, before, vs, note, empty }) {
  return (
    <Link to={to} className="stat stat-link">
      <div className="label">{label}</div>
      <div className="value">{value == null ? empty : fmtCount(value)}</div>
      <div className="sub">{value != null && <Delta now={value} before={before} vs={vs} />}</div>
      <div className="sub note">{note}</div>
    </Link>
  );
}

function DailyChart({ days }) {
  const data = days.map((d) => ({ date: d.date, quantity: d.users ?? 0 }));
  const week = data.slice(-7).reduce((s, d) => s + d.quantity, 0);
  const before = data.slice(-14, -7).reduce((s, d) => s + d.quantity, 0);
  return (
    <ColumnChart data={data} xKey="date" label={dayLabel} fmt={fmtCountShort} what="users" ariaLabel="Website users by day, last 90 days"
      headline={
        <div className="chart-headline">
          <span className="big">{fmtCountShort(week)}</span>
          <span className="note">users in the last 7 days{data.length >= 14 && ` · ${fmtCountShort(before)} the week before`}</span>
        </div>
      } />
  );
}

function WhereToFind({ open }) {
  return (
    <details className="policy-note" open={open}>
      <summary>Typing a month in by hand — where these numbers are in Google Analytics</summary>
      <ul>
        <li>Set the date range (top right) to last month.</li>
        <li><strong>Reports → Reports snapshot</strong>: Users (“Active users”) and Key events.</li>
        <li><strong>Reports → Acquisition → Traffic acquisition</strong>: Sessions, Engagement rate, and where visitors came from.</li>
        <li><strong>Reports → Engagement → Pages and screens</strong>: Views.</li>
        <li>To keep a copy: <strong>Share this report → Download file</strong> (PDF or CSV), then attach it to the month here.</li>
      </ul>
    </details>
  );
}

function ReportForm({ initial, onClose, onSaved }) {
  const [savedId, setSavedId] = useState(initial.id || null);
  const [form, setForm] = useState({
    month: initial.month || prevMonth(todayISO().slice(0, 7)),
    users: initial.users ?? '', sessions: initial.sessions ?? '', views: initial.views ?? '',
    engagement_rate: initial.engagement_rate ?? '', key_events: initial.key_events ?? '',
    top_sources: initial.top_sources || '', notes: initial.notes || '', report_url: initial.report_url || '',
  });
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const ext = file ? file.name.split('.').pop().toLowerCase() : null;
    if (file && !FORMATS[ext]) return setError('Attach the report as a PDF, CSV, Excel file or image');
    if (file && file.size > MAX_BYTES) return setError('That file is over 25 MB — export a shorter date range');
    setBusy(true);
    const body = {
      month: form.month,
      users: num(form.users), sessions: num(form.sessions), views: num(form.views),
      engagement_rate: num(form.engagement_rate), key_events: num(form.key_events),
      top_sources: form.top_sources, notes: form.notes, report_url: form.report_url,
      document_id: initial.document_id ?? null,
    };
    try {
      // The figures first: if they are refused, nothing is filed in the vault.
      let saved = await api(savedId ? `/marketing/web-reports/${savedId}` : '/marketing/web-reports', {
        method: savedId ? 'PUT' : 'POST', body,
      });
      setSavedId(saved.id);
      if (file) {
        const doc = await api('/documents/upload', {
          method: 'POST',
          body: {
            title: `Website report — ${fmtMonth(saved.month)}`, filename: file.name,
            file_format: FORMATS[ext], file_base64: await toBase64(file),
          },
        });
        saved = await api(`/marketing/web-reports/${saved.id}`, { method: 'PUT', body: { ...body, document_id: doc.id } });
      }
      onSaved(saved);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={initial.id ? `Edit ${fmtMonth(initial.month)}` : 'Add a month’s website report'} onClose={onClose} size="lg">
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Month">
            <input className="input" type="month" value={form.month} onChange={(e) => set('month', e.target.value)} autoFocus />
          </Field>
          <Field label="Users" hint="“Active users” in Analytics">
            <input className="input" type="number" min="0" step="1" value={form.users} onChange={(e) => set('users', e.target.value)} />
          </Field>
          <Field label="Sessions">
            <input className="input" type="number" min="0" step="1" value={form.sessions} onChange={(e) => set('sessions', e.target.value)} />
          </Field>
          <Field label="Views" hint="Pages viewed">
            <input className="input" type="number" min="0" step="1" value={form.views} onChange={(e) => set('views', e.target.value)} />
          </Field>
          <Field label="Engagement rate (%)">
            <input className="input" type="number" min="0" max="100" step="any" value={form.engagement_rate} onChange={(e) => set('engagement_rate', e.target.value)} />
          </Field>
          <Field label="Key events" hint="Enquiries and quote requests the site counted">
            <input className="input" type="number" min="0" step="1" value={form.key_events} onChange={(e) => set('key_events', e.target.value)} />
          </Field>
          <div className="full">
            <Field label="Top traffic sources" hint="As Analytics lists them, e.g. Organic search 52%, Direct 27%">
              <input className="input" value={form.top_sources} onChange={(e) => set('top_sources', e.target.value)} />
            </Field>
          </div>
          <div className="full">
            <Field label="What happened this month">
              <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)}
                placeholder="A trade show, a new page, the first month of an ad campaign…" />
            </Field>
          </div>
          <Field label="Link to the report" hint="Optional — the Analytics or Looker Studio page">
            <input className="input" inputMode="url" value={form.report_url} onChange={(e) => set('report_url', e.target.value)}
              placeholder="https://analytics.google.com/…" />
          </Field>
          <Field
            label="Attach the exported report"
            hint={initial.document_id ? `Filed: ${initial.document_title} — choosing a file adds a new one` : 'Optional — PDF or CSV, filed in Documents'}
          >
            <input className="input" type="file" accept=".pdf,.csv,.xlsx,image/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Field>
        </div>
        {initial.id && lastChanged(initial) && <p className="form-note">{lastChanged(initial)}</p>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : initial.id ? 'Save changes' : 'Add report'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// One tile of the month's headline figures, set against the month before.
function Tile({ label, value, now, before, vs, points }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      <div className="sub">{before !== undefined && <Delta now={now} before={before} vs={vs} points={points} />}</div>
    </div>
  );
}

export default function Website() {
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: reports, error, reload } = useLoad(() => api('/marketing/web-reports'));
  const { data: ga, reload: reloadGa } = useLoad(() => api('/marketing/ga/status'));
  const { data: days, reload: reloadDays } = useLoad(() => api('/marketing/ga/daily'));
  const { data: pages, reload: reloadPages } = useLoad(() => api('/marketing/ga/pages'));
  const gaChanged = (next, synced) => {
    reloadGa();
    if (synced) { reload(); reloadDays(); reloadPages(); }
  };
  // ?new=1 — the dashboard's reminder — opens the form straight away.
  const [editing, setEditing] = useState(searchParams.get('new') === '1' ? {} : null);
  const [banner, setBanner] = useState(null);

  const closeForm = () => {
    setEditing(null);
    if (searchParams.has('new')) {
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  };

  const remove = async (r) => {
    if (!window.confirm(`Remove the ${fmtMonth(r.month)} report? Its filed copy stays in Documents.`)) return;
    setBanner(null);
    try {
      await api(`/marketing/web-reports/${r.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  const latest = reports?.[0];
  const prior = latest && reports.find((r) => r.month === prevMonth(latest.month));
  const vs = prior && monthLabel(prior.month);
  const was = (key) => (prior ? prior[key] : undefined);
  const pagesMonth = pages?.[0]?.month;
  const pageViews = (pages || []).reduce((s, p) => s + (p.views || 0), 0);

  return (
    <>
      <PageHeader
        title="Marketing"
        sub="What each month brought in (enquiries, sample requests, quotes and wins), then the website’s traffic from Google Analytics"
        actions={<button className={`btn ${ga?.configured ? '' : 'primary'}`} onClick={() => setEditing({})}>Add a month by hand</button>}
      />
      <PageTabs label="Marketing" tabs={MARKETING_TABS} />
      {(error || banner) && <div className="banner error">{error || banner}</div>}

      <Results />

      {latest && (
        <>
          <div className="locker-head"><h2>Website traffic <span className="count">{fmtMonth(latest.month)}, from Google Analytics</span></h2></div>
          <div className="stat-grid">
            <Tile label="Users" value={fmtCountShort(latest.users)} now={latest.users} before={was('users')} vs={vs} />
            <Tile label="Sessions" value={fmtCountShort(latest.sessions)} now={latest.sessions} before={was('sessions')} vs={vs} />
            <Tile label="Views" value={fmtCountShort(latest.views)} now={latest.views} before={was('views')} vs={vs} />
            <Tile label="Engagement rate" value={latest.engagement_rate == null ? '—' : `${latest.engagement_rate}%`}
              now={latest.engagement_rate} before={was('engagement_rate')} vs={vs} points />
            <Tile label="Key events" value={fmtCountShort(latest.key_events)} now={latest.key_events} before={was('key_events')} vs={vs} />
          </div>
        </>
      )}

      {ga && <GoogleCard key={ga.property_id || ''} status={ga} onChange={gaChanged} />}

      {((days && days.length > 0) || (pages && pages.length > 0)) && (
        <div className="dash-columns" style={{ margin: '12px 0' }}>
          <div className="dash-col">
            <section className="card">
              <div className="card-title"><span className="card-title-main"><Icon name="activity" size={15} />Users by day</span><span className="hint">last 90 days</span></div>
              <div className="card-body">
                {days && days.length > 0 ? <DailyChart days={days} /> : <div className="empty">Nothing by day yet.</div>}
              </div>
            </section>
          </div>
          <div className="dash-col">
            <section className="card">
              <div className="card-title"><span className="card-title-main"><Icon name="invoice" size={15} />Top pages</span><span className="hint">{pagesMonth ? fmtMonth(pagesMonth) : ''}</span></div>
              <div className="card-body">
                {pages && pages.length > 0 ? (
                  <ol className="top-pages">
                    {pages.slice(0, 10).map((p) => (
                      <li key={p.path}>
                        <span className="path" title={p.path}>{p.path}</span>
                        <span className="bar" style={{ width: `${Math.max(2, Math.round((p.views / (pages[0].views || 1)) * 100))}%` }} />
                        <span className="num">{fmtCount(p.views)}{p.key_events > 0 && <span className="dim" title="key events — enquiries the page led to"> · {p.key_events} enq.</span>}</span>
                      </li>
                    ))}
                  </ol>
                ) : <div className="empty">No pages yet.</div>}
                {pageViews > 0 && <p className="form-note" style={{ marginTop: 8 }}>{fmtCount(pageViews)} views across the top {Math.min(pages.length, 15)}.</p>}
              </div>
            </section>
          </div>
        </div>
      )}

      <WhereToFind open={reports?.length === 0 && !ga?.configured} />

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Month</th><th className="num">Users</th><th className="num">Sessions</th><th className="num">Views</th>
              <th className="num">Engagement</th><th className="num">Key events</th><th>Sources &amp; notes</th><th>Report</th><th />
            </tr>
          </thead>
          <tbody>
            {(reports || []).map((r) => (
              <tr key={r.id} title={lastChanged(r)}>
                <td className="strong nowrap">{fmtMonth(r.month)}</td>
                <td className="num">{fmtCount(r.users)}</td>
                <td className="num">{fmtCount(r.sessions)}</td>
                <td className="num">{fmtCount(r.views)}</td>
                <td className="num">{r.engagement_rate == null ? '—' : `${r.engagement_rate}%`}</td>
                <td className="num">{fmtCount(r.key_events)}</td>
                <td style={{ maxWidth: 320 }}>
                  {r.top_sources || <span className="dim">—</span>}
                  {r.notes && <div className="cell-sub">{r.notes}</div>}
                </td>
                <td className="report-links">
                  {r.document_id && (
                    <a href={`/api/documents/${r.document_id}/file`} target="_blank" rel="noopener noreferrer" title={r.document_title}>
                      File{r.document_format ? ` (${r.document_format.toUpperCase()})` : ''}
                    </a>
                  )}
                  {r.report_url && <a href={r.report_url} target="_blank" rel="noopener noreferrer" title={r.report_url}>Analytics</a>}
                  {!r.document_id && !r.report_url && <span className="dim">—</span>}
                </td>
                <td className="row-actions">
                  <button className="btn small ghost" onClick={() => setEditing(r)}>Edit</button>
                  {can('manager') && <button className="btn small ghost" onClick={() => remove(r)}>Delete</button>}
                </td>
              </tr>
            ))}
            {reports && reports.length === 0 && (
              <tr><td colSpan={9}>
                <EmptyState>
                  {!ga?.configured ? 'No reports yet. Add last month’s figures from Google Analytics — each month after that shows how it compares.'
                    : ga.mode === 'script' ? 'No months yet — the Google script fills this in each morning. To run it now: script.google.com → the project → setUp → Run.'
                      : 'Nothing pulled yet — the first run fills this in, or press Sync now above.'}
                </EmptyState>
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        // Closing reloads too: the figures may have saved before a file failed to upload.
        <ReportForm initial={editing} onClose={() => { closeForm(); reload(); }} onSaved={() => { closeForm(); reload(); }} />
      )}
    </>
  );
}
