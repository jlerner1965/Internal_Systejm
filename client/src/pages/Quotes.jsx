// Quotes — every quotation with what the customer said. Anyone drafts one; a
// manager issues it (that is the sign-off); then it waits for an answer:
// accepted (an invoice is raised from it), declined with the reason, or
// expired when its validity runs out. The register (Documents) still lists
// each quote; this page is the sales view of them.
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SearchBox, Badge, EmptyState, useUrlSearch, useOpenParam } from '../components/ui.jsx';
import { DocumentDetail } from './Documents.jsx';
import EmailDocument from '../components/EmailDocument.jsx';
import { WinLoss } from '../components/SalesInsights.jsx';
import { fmtDate, fmtMoney, todayISO, personName } from '../format.js';
import { DeleteRecord } from '../components/DeleteRecord.jsx';

const QuoteBuilder = lazy(() => import('../components/QuoteBuilder.jsx'));

// One word for where a quote has got to.
export function quoteState(q, today = todayISO()) {
  if (q.status === 'void') return 'void';
  if (q.status !== 'issued') return 'draft';
  if (q.outcome) return q.outcome;
  if (q.converted_to_number) return 'accepted';
  const validUntil = payloadOf(q).validUntil;
  if (validUntil && validUntil < today) return 'expired';
  return 'waiting';
}
const payloadOf = (q) => {
  try { return JSON.parse(q.payload_json || '{}') || {}; } catch { return {}; }
};
const STATE_KIND = { draft: 'muted', waiting: 'info', accepted: 'ok', declined: 'danger', expired: 'warn', void: 'muted' };
const STATE_LABEL = { draft: 'draft', waiting: 'waiting on an answer', accepted: 'accepted', declined: 'declined', expired: 'expired', void: 'void' };

const TABS = [
  { key: 'all', label: 'All' }, { key: 'draft', label: 'Drafts' }, { key: 'waiting', label: 'Waiting' },
  { key: 'accepted', label: 'Accepted' }, { key: 'declined', label: 'Declined' }, { key: 'expired', label: 'Expired' },
];

function DeclineDialog({ quote, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const submit = async () => {
    setError(null);
    try {
      await api(`/documents/${quote.id}/outcome`, { method: 'POST', body: { outcome: 'declined', reason } });
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <Modal title={`${quote.doc_number} — declined`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn danger" onClick={submit} disabled={!reason.trim()}>Record it</button></>}>
      <Field label="Why they declined" hint="Spec, price, freight, timing, competitor — this is the market intelligence">
        <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Field>
      {error && <div className="form-error">{error}</div>}
    </Modal>
  );
}

function ConvertDialog({ quote, onClose, onDone }) {
  // The quote's terms ("Net 30 from invoice date") give the due date; the
  // server reads them the same way, and refuses without one.
  const payload = payloadOf(quote);
  const netDays = (String(payload.terms || '').match(/net\s*(\d+)/i) || [])[1];
  const fromTerms = (issue) => (netDays ? addDays(issue, Number(netDays)) : '');
  const [issueDate, setIssueDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(() => fromTerms(todayISO()));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const changeIssue = (v) => { setIssueDate(v); if (netDays) setDueDate(fromTerms(v)); };
  const freight = Number(payload.freight) > 0 ? Number(payload.freight) : 0;
  const submit = async () => {
    if (!dueDate) { setError('Set a due date'); return; }
    setBusy(true);
    setError(null);
    try {
      setResult(await api(`/documents/${quote.id}/convert`, { method: 'POST', body: { issue_date: issueDate, due_date: dueDate } }));
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`${quote.doc_number} — raise the invoice`} onClose={onClose}
      footer={result
        ? <button className="btn primary" onClick={onClose}>Done</button>
        : <><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn primary" onClick={submit} disabled={busy || !dueDate}>{busy ? 'Creating…' : 'Create invoice'}</button></>}>
      {error && <div className="banner error">{error}</div>}
      {result ? (
        <p>Invoice <strong>{result.invoice_number}</strong> raised for {fmtMoney(result.invoice_total)}, due {fmtDate(result.due_date)}, carrying the quoted lines{freight ? ' and the freight' : ''}. It is on <Link to="/invoices">Invoices</Link>, with its document to issue from there.</p>
      ) : (
        <>
          <p className="guide-summary">
            The customer said yes. This raises a real invoice with the quoted lines{freight ? `, freight of ${fmtMoney(freight)} as a line of its own` : ''}
            {payload.reference ? `, and their reference (${payload.reference}) as the customer PO` : ''}; the quote stays as it was sent.
          </p>
          <div className="form-grid">
            <Field label="Invoice date"><input className="input" type="date" value={issueDate} onChange={(e) => changeIssue(e.target.value)} /></Field>
            <Field label="Due date" hint={netDays ? `From the quote's terms: ${payload.terms}` : `The quote's terms (${payload.terms || 'none'}) do not say — set one`}>
              <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
            </Field>
          </div>
        </>
      )}
    </Modal>
  );
}

export default function Quotes() {
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, error, reload } = useLoad(() => api('/documents?type=quote'));
  const [tab, setTab] = useState(searchParams.get('state') || 'all');
  const [q, setQ] = useUrlSearch(searchParams);
  const [quoting, setQuoting] = useState(searchParams.get('new') === '1' ? true : false); // false | true | id
  const [declining, setDeclining] = useState(null);
  const [converting, setConverting] = useState(null);
  const [emailing, setEmailing] = useState(null);
  const [banner, setBanner] = useState(null);
  const [openId, setOpenId, closeOpen] = useOpenParam(searchParams, setSearchParams);

  const closeBuilder = () => {
    setQuoting(false);
    if (searchParams.has('new')) {
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
    reload();
  };

  const today = todayISO();
  const list = useMemo(() => (data || []).map((d) => ({ ...d, state: quoteState(d, today), validUntil: payloadOf(d).validUntil })), [data, today]);
  const counts = useMemo(() => {
    const c = { all: list.filter((x) => x.state !== 'void').length };
    for (const x of list) c[x.state] = (c[x.state] || 0) + 1;
    return c;
  }, [list]);
  const rows = useMemo(() => {
    let out = tab === 'all' ? list.filter((x) => x.state !== 'void') : list.filter((x) => x.state === tab);
    if (q.trim()) {
      const needle = q.toLowerCase();
      out = out.filter((x) => [x.doc_number, x.title, x.customer].some((v) => v && String(v).toLowerCase().includes(needle)));
    }
    return out;
  }, [list, tab, q]);

  const act = async (path, method = 'POST', body = {}) => {
    setBanner(null);
    try {
      await api(path, { method, body: method === 'DELETE' ? undefined : body });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  const waiting = list.filter((x) => x.state === 'waiting');
  const waitingTotal = waiting.reduce((s, x) => s + (x.amount || 0), 0);
  const won = list.filter((x) => x.state === 'accepted');

  return (
    <>
      <PageHeader
        title="Quotes"
        sub={`${waiting.length} waiting on an answer (${fmtMoney(waitingTotal)}) · ${won.length} accepted · anyone drafts, a manager issues`}
        actions={
          <>
            <SearchBox value={q} onChange={setQ} placeholder="Number, title or customer…" />
            <button className="btn primary" onClick={() => setQuoting(true)}>New quote</button>
          </>
        }
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}

      <WinLoss />

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>
            {t.label} <span className="count">{counts[t.key] || 0}</span>
          </button>
        ))}
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Quote</th><th>Customer</th><th className="num">Amount</th><th>Sent</th><th>Valid until</th><th>Where it stands</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((x) => {
              const soon = x.state === 'waiting' && x.validUntil && x.validUntil <= addDays(today, 7);
              return (
                <tr key={x.id} className={x.state === 'void' ? 'voided' : ''}>
                  <td>
                    <div className="strong">{x.doc_number ? <span className="id">{x.doc_number}</span> : <span className="dim">not yet issued</span>}</div>
                    <div className="cell-sub">{x.title}{x.created_by_name ? ` · ${personName(x.created_by_name)}` : ''}</div>
                  </td>
                  <td>{x.customer || <span className="dim">—</span>}</td>
                  <td className="num strong">{fmtMoney(x.amount)}</td>
                  <td className="dim nowrap">{x.issued_at ? fmtDate(x.issued_at) : '—'}</td>
                  <td className={`nowrap${soon ? ' late-text' : ' dim'}`}>{x.validUntil ? fmtDate(x.validUntil) : '—'}</td>
                  <td>
                    <Badge kind={STATE_KIND[x.state]} title={x.outcome_reason || undefined}>{STATE_LABEL[x.state]}</Badge>
                    {x.converted_to_number && <div className="cell-sub">invoice {x.converted_to_number}</div>}
                    {x.outcome_reason && <div className="cell-sub">{x.outcome_reason}</div>}
                    {x.state === 'waiting' && x.issued_at && daysSince(x.issued_at, today) >= 7 && <div className="cell-sub late-text">no answer for {daysSince(x.issued_at, today)} days</div>}
                  </td>
                  <td className="row-actions">
                    {x.state === 'draft' && <button className="btn small" onClick={() => setQuoting(x.id)}>Open</button>}
                    {x.state !== 'draft' && <button className="btn small ghost" onClick={() => setOpenId(x.id)} title="The quote, its conversation and tasks">Open</button>}
                    {x.file_key && <a className="btn small ghost" href={`/api/documents/${x.id}/file?download=1`} download>PDF</a>}
                    {can('manager') && x.file_key && x.state !== 'draft' && x.state !== 'void' && (
                      <button className="btn small ghost" onClick={() => setEmailing(x)} title="Send it to the customer, from you, with the PDF attached">Email</button>
                    )}
                    {(x.state === 'waiting' || x.state === 'expired') && (
                      <>
                        <button className="btn small" onClick={() => act(`/documents/${x.id}/outcome`, 'POST', { outcome: 'accepted' })}>Accepted</button>
                        <button className="btn small ghost" onClick={() => setDeclining(x)}>Declined…</button>
                      </>
                    )}
                    {can('manager') && x.state === 'accepted' && !x.converted_to_number && (
                      <button className="btn small primary" onClick={() => setConverting(x)}>Raise invoice</button>
                    )}
                    {can('manager') && x.outcome && (x.state === 'accepted' || x.state === 'declined') && !x.converted_to_number && (
                      <button className="btn small ghost" title="Take the answer back" onClick={() => act(`/documents/${x.id}/outcome`, 'DELETE')}>Undo</button>
                    )}
                    {can('admin') && (
                      <DeleteRecord
                        small path={`/documents/${x.id}`} label={x.doc_number || 'this draft quote'}
                        what={`The quote, whatever its state, with the customer’s answer and its emails.${x.converted_to_number ? ` Invoice ${x.converted_to_number} raised from it stays.` : ''}`}
                        onDeleted={reload}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
            {data && rows.length === 0 && (
              <tr><td colSpan={7}><EmptyState>{tab === 'all' ? 'No quotes yet — New quote starts one.' : 'Nothing here.'}</EmptyState></td></tr>
            )}
          </tbody>
        </table>
      </div>

      {openId && <DocumentDetail id={openId} onClose={closeOpen} onChanged={reload} />}
      {declining && <DeclineDialog quote={declining} onClose={() => setDeclining(null)} onDone={() => { setDeclining(null); reload(); }} />}
      {converting && <ConvertDialog quote={converting} onClose={() => { setConverting(null); reload(); }} onDone={reload} />}
      {emailing && <EmailDocument doc={emailing} onClose={() => setEmailing(null)} onSent={reload} />}
      {quoting && (
        <Suspense fallback={null}>
          <QuoteBuilder documentId={quoting === true ? undefined : quoting} onClose={closeBuilder} onIssued={reload} />
        </Suspense>
      )}
    </>
  );
}

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function daysSince(when, today) {
  return Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${String(when).slice(0, 10)}T00:00:00Z`)) / 86400000);
}
