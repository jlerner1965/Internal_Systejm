// Marketing → Website analytics — the site's month, copied from Google
// Analytics, with the exported report filed in Documents so the original can
// be opened again. One report per month; the newest leads, set against the
// month before it.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, PageTabs, MARKETING_TABS, Modal, Field, EmptyState, Delta, num } from '../components/ui.jsx';
import { toBase64 } from '../components/Attachments.jsx';
import { fmtCount, fmtCountShort, fmtDate, fmtMonth, monthLabel, prevMonth, todayISO } from '../format.js';

// What the vault takes for an exported report, by file extension.
const FORMATS = { pdf: 'pdf', csv: 'csv', xlsx: 'xlsx', png: 'png', jpg: 'jpg', jpeg: 'jpg', webp: 'webp' };
const MAX_BYTES = 25 * 1024 * 1024; // the vault's limit

const lastChanged = (row) =>
  row.updated_by_name ? `Last changed ${fmtDate(row.updated_at)} by ${row.updated_by_name}` : undefined;

function WhereToFind({ open }) {
  return (
    <details className="policy-note" open={open}>
      <summary>Where these numbers are in Google Analytics</summary>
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

  return (
    <>
      <PageHeader
        title="Marketing"
        sub="Each month from Google Analytics — who visited, how they found us, and the enquiries the site brought in"
        actions={<button className="btn primary" onClick={() => setEditing({})}>Add a month</button>}
      />
      <PageTabs label="Marketing" tabs={MARKETING_TABS} />
      {(error || banner) && <div className="banner error">{error || banner}</div>}

      {latest && (
        <>
          <div className="locker-head"><h2>{fmtMonth(latest.month)}</h2></div>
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

      <WhereToFind open={reports?.length === 0} />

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
                  No reports yet. Add last month’s figures from Google Analytics — each month after that shows how it compares.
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
