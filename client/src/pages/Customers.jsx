// Leads & customers — every company the sales work runs through, from first
// contact to customer, on one list. A lead is a company at its first stage
// with what makes it qualified: where it came from, what it asked for, who
// owns it and what happens next. The stage moves by itself (a sample request,
// a spec approval, a trial order); "not a fit" closes it with a reason. Each
// company has a timeline: calls, emails, meetings, notes, website forms and
// the system's own moves.
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, SearchBox, Badge, StatusBadge, EmptyState, Icon, num, useUrlSearch } from '../components/ui.jsx';
import { MentionInput, MentionText, RecordTasks } from '../components/hub.jsx';
import { WhatConverts } from '../components/SalesInsights.jsx';
import ImportDialog from '../components/ImportDialog.jsx';
import { fmtDate, fmtMoney, localDate, todayISO, personName } from '../format.js';

// Advanced automatically by the samples program (request → sampling,
// spec approved → spec_approved, trial order → customer). Blank = lead.
const STAGE_LABELS = { prospect: 'Lead', sampling: 'Sampling', spec_approved: 'Spec approved', customer: 'Customer' };
const STAGE_KIND = { prospect: 'accent', sampling: 'info', spec_approved: 'info', customer: 'ok' };
const STAGES = ['prospect', 'sampling', 'spec_approved', 'customer'];
const KIND_LABELS = { call: 'Call', email: 'Email', meeting: 'Meeting', note: 'Note', form: 'Website form', system: 'System' };
const KIND_ICON = { call: 'users', email: 'invoice', meeting: 'users', note: 'folder', form: 'globe', system: 'check' };

const stageOf = (c) => (c.closed_reason ? 'not_a_fit' : c.pipeline_stage || 'prospect');
// Still being won: not a customer yet, and not closed as not a fit.
const isOpenLead = (c) => !c.closed_reason && (c.pipeline_stage || 'prospect') !== 'customer';
const BAND_WORDS = { hot: 'Hot', warm: 'Warm', cool: 'Cool' };
const daysQuiet = (c, today) => {
  const from = c.last_touch_at || (c.created_at ? localDate(c.created_at) : '');
  if (!from) return null;
  return Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5));
};

// How close a lead is to buying (server/src/leads.js leadScore): the number,
// and hot / warm / cool. Customers and closed companies carry none.
function ScoreChip({ c }) {
  if (!isOpenLead(c) || c.score == null) return null;
  return (
    <span className={`score-chip ${c.score_band}`} title={`Lead score ${c.score} of 100 — open the company to see why`}>
      {c.score} · {BAND_WORDS[c.score_band]}
    </span>
  );
}

function StageBadge({ company }) {
  const s = stageOf(company);
  if (s === 'not_a_fit') return <Badge kind="muted" title={company.closed_reason}>Not a fit</Badge>;
  return <Badge kind={STAGE_KIND[s] || 'muted'}>{STAGE_LABELS[s] || s}</Badge>;
}

function CompanyForm({ initial, sources, owners, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', contact_name: initial.contact_name || '', email: initial.email || '',
    phone: initial.phone || '', address: initial.address || '', country: initial.country || '', notes: initial.notes || '',
    source: initial.source || (isNew ? 'outreach' : ''), segment: initial.segment || '', owner_id: initial.owner_id || '',
    ask: initial.ask || '', website: initial.website || '', next_step: initial.next_step || '', next_step_at: initial.next_step_at || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const body = { ...form, owner_id: form.owner_id ? num(form.owner_id) : null };
      await api(isNew ? '/customers' : `/customers/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add a company' : `Edit ${initial.name}`} onClose={onClose} size="lg">
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Company"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
          <Field label="Website"><input className="input" value={form.website} onChange={(e) => set('website', e.target.value)} placeholder="example.com" /></Field>
          <Field label="Contact person"><input className="input" value={form.contact_name} onChange={(e) => set('contact_name', e.target.value)} /></Field>
          <Field label="Email"><input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Phone"><input className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Location"><input className="input" value={form.country} onChange={(e) => set('country', e.target.value)} placeholder="City, state or country" /></Field>
          <div className="full">
            <Field label="Billing address" hint="The whole address, country included, one address line per line (up to 8). It prints under “Prepared for” on quotes and “Bill to” on invoices, in place of the location.">
              <textarea className="input" rows={3} maxLength={400} value={form.address} onChange={(e) => set('address', e.target.value)} placeholder={'1200 Harbor Way, Suite 4\nTampa, FL 33602\nUSA'} />
            </Field>
          </div>
        </div>
        <div className="section-label">The lead</div>
        <div className="form-grid">
          <Field label="Where they came from">
            <SelectInput value={form.source} onChange={(v) => set('source', v)} placeholder="—" options={sources} />
          </Field>
          <Field label="Owner" hint="Who follows it up">
            <SelectInput value={form.owner_id} onChange={(v) => set('owner_id', v)} placeholder="Nobody yet" options={owners.map((u) => ({ value: u.id, label: personName(u.full_name) }))} />
          </Field>
          <Field label="Segment"><input className="input" value={form.segment} onChange={(e) => set('segment', e.target.value)} placeholder="Aquaculture, ag & poultry, water treatment…" /></Field>
          <div className="full">
            <Field label="What they asked for"><textarea className="input" value={form.ask} onChange={(e) => set('ask', e.target.value)} /></Field>
          </div>
          <Field label="Next step"><input className="input" value={form.next_step} onChange={(e) => set('next_step', e.target.value)} placeholder="Send pricing, call back, ship a sample…" /></Field>
          <Field label="By"><input className="input" type="date" value={form.next_step_at} onChange={(e) => set('next_step_at', e.target.value)} /></Field>
          <div className="full">
            <Field label="Notes"><textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
          </div>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

// One company: everything about it and everything that happened with it.
// Where the lead came from: the ad click and the first visit's campaign tags.
function Attribution({ a }) {
  const clicked = a.gclid || a.gbraid || a.wbraid;
  const from = clicked ? 'Google Ads' : a.utm_source ? `${a.utm_source}${a.utm_medium ? ` / ${a.utm_medium}` : ''}` : 'the website';
  return (
    <>
      {clicked ? <Badge kind="info" title={`Ad click ${fmtDate(a.click_at)} — reported back to Google Ads when this becomes business`}>{from}</Badge> : from}
      {a.utm_campaign && <> · campaign <strong>{a.utm_campaign}</strong></>}
      {a.utm_term && <> · searched “{a.utm_term}”</>}
      {a.landing_page && <> · landed on <code>{a.landing_page}</code></>}
      {clicked && a.click_at && <span className="dim"> · clicked {fmtDate(a.click_at)}</span>}
    </>
  );
}

// What Google Ads has been told about a company that came from an ad click
// (server/src/ads.js): each step once, sent with the next daily run of the
// script in the Google Ads account.
const MILESTONE_WORDS = { qualified: 'Qualified lead', sample_shipped: 'Sample shipped', quote_accepted: 'Quote accepted', customer_paid: 'Customer paid' };
function AdsReported({ id, rows, onChanged }) {
  const [err, setErr] = useState(null);
  const qualify = async () => {
    setErr(null);
    try {
      await api(`/ads/qualify/${id}`, { method: 'POST' });
      onChanged();
    } catch (e) {
      setErr(e.message);
    }
  };
  return (
    <>
      {rows.map((r) => (
        <Badge key={r.milestone} kind={r.status === 'sent' ? 'ok' : r.status === 'skipped' ? 'muted' : 'info'}
          title={r.status === 'sent' ? `Sent to Google Ads ${fmtDate(r.sent_at)}` : r.note || 'Goes to Google Ads with the next daily run'}>
          {MILESTONE_WORDS[r.milestone]}{r.value ? ` · ${fmtMoney(r.value)}` : ''}{r.status === 'skipped' ? ' · not sent' : ''}
        </Badge>
      ))}
      {!rows.length && <span className="dim">nothing yet — Google hears when they qualify, get a sample, accept a quote and pay. </span>}
      {!rows.some((r) => r.milestone === 'qualified') && (
        <button className="link-btn" onClick={qualify} title="A good call, a real spec, a buyer with budget: tell Google Ads this click was worth paying for">
          Mark qualified
        </button>
      )}
      {err && <div className="form-error">{err}</div>}
    </>
  );
}

function CompanyView({ id, sources, owners, onClose, onChanged }) {
  const { user, can } = useAuth();
  const { data: c, error, reload } = useLoad(() => api(`/customers/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState({ kind: 'call', summary: '', happened_at: todayISO(), next_step: '', next_step_at: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const setN = (k, v) => setNote((n) => ({ ...n, [k]: v }));

  const changed = () => { reload(); onChanged(); };

  const addNote = async (e) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api(`/customers/${id}/activities`, { method: 'POST', body: { ...note, next_step: note.next_step || undefined } });
      setNote({ kind: 'call', summary: '', happened_at: todayISO(), next_step: '', next_step_at: '' });
      changed();
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  };

  const close = async () => {
    setErr(null);
    try {
      await api(`/customers/${id}/close`, { method: 'POST', body: { reason } });
      setClosing(false);
      setReason('');
      changed();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  const reopen = async () => {
    setErr(null);
    try {
      await api(`/customers/${id}/reopen`, { method: 'POST', body: {} });
      changed();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  const removeActivity = async (a) => {
    if (!window.confirm('Remove this entry from the timeline?')) return;
    await api(`/customers/${id}/activities/${a.id}`, { method: 'DELETE' });
    changed();
  };

  if (error) return <Modal title="Company" onClose={onClose}><div className="banner error">{error}</div></Modal>;
  if (!c) return <Modal title="Company" onClose={onClose}><p className="dim">Loading…</p></Modal>;

  const sourceLabel = (sources.find((s) => s.value === c.source) || {}).label;
  const late = c.next_step_at && c.next_step_at < todayISO();

  return (
    <Modal size="lg" title={c.name} onClose={onClose}>
      <div className="company-head">
        <StageBadge company={c} />
        <ScoreChip c={c} />
        {sourceLabel && <span className="dim">from {sourceLabel}</span>}
        {c.owner_name && <span className="dim">· owned by {personName(c.owner_name)}</span>}
        {c.segment && <span className="dim">· {c.segment}</span>}
        {c.website && <a href={/^https?:/.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noopener noreferrer">{c.website}</a>}
      </div>
      {c.closed_reason && <div className="banner warn">Not a fit — {c.closed_reason} <span className="dim">({fmtDate(c.closed_at)})</span></div>}
      {isOpenLead(c) && c.score_reasons?.length > 0 && (
        <details className="policy-note score-why">
          <summary>Why it scores {c.score}</summary>
          <ul>
            {c.score_reasons.map((r) => (
              <li key={r.text}><span className={`score-points${r.points < 0 ? ' minus' : ''}`}>{r.points > 0 ? `+${r.points}` : r.points}</span>{r.text}</li>
            ))}
          </ul>
        </details>
      )}
      <dl className="kv">
        {c.ask && <><dt>Asked for</dt><dd style={{ fontWeight: 400 }}>{c.ask}</dd></>}
        {c.attribution && <><dt>Came from</dt><dd style={{ fontWeight: 400 }}><Attribution a={c.attribution} /></dd></>}
        {c.attribution?.click_at && (
          <><dt>Told Google Ads</dt><dd style={{ fontWeight: 400 }}><AdsReported id={c.id} rows={c.ads_reported || []} onChanged={changed} /></dd></>
        )}
        <dt>Next step</dt>
        <dd style={{ fontWeight: 400 }}>
          {c.next_step
            ? <>{c.next_step}{c.next_step_at && <Badge kind={late ? 'danger' : 'info'} title={late ? 'past due' : undefined}>{fmtDate(c.next_step_at)}</Badge>}</>
            : <span className="dim">none set — add one with a note below</span>}
        </dd>
        <dt>Contact</dt>
        <dd style={{ fontWeight: 400 }}>
          {[c.contact_name, c.email, c.phone].filter(Boolean).join(' · ') || <span className="dim">—</span>}
          {c.contacts.length > 0 && (
            <div className="dim" style={{ marginTop: 3 }}>
              {c.contacts.map((p) => `${p.name}${p.title ? ` (${p.title})` : ''}${p.email ? ` ${p.email}` : ''}`).join(' · ')}
            </div>
          )}
        </dd>
        {c.country && <><dt>Location</dt><dd style={{ fontWeight: 400 }}>{c.country}</dd></>}
        <dt>Billing address</dt>
        <dd style={{ fontWeight: 400, whiteSpace: 'pre-line' }}>
          {c.address
            ? c.address.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
            : <span className="dim">none yet — quotes and invoices show only the name, contact and location; add it with Edit…</span>}
        </dd>
        {c.notes && <><dt>Notes</dt><dd style={{ fontWeight: 400 }}>{c.notes}</dd></>}
      </dl>

      <div className="company-links">
        <span><strong>{c.samples.length}</strong> {c.samples.length === 1 ? 'sample' : 'samples'}{c.samples.length > 0 && <> · <Link to="/samples">open</Link></>}</span>
        <span><strong>{c.quotes.length}</strong> {c.quotes.length === 1 ? 'quote' : 'quotes'}{c.quotes.length > 0 && <> · <Link to="/quotes">open</Link></>}</span>
        <span><strong>{c.invoices.length}</strong> {c.invoices.length === 1 ? 'invoice' : 'invoices'}{c.invoices.length > 0 && <> · <Link to="/invoices">open</Link></>}</span>
        <Link className="btn small" to="/samples?new=1">Request a sample</Link>
        <Link className="btn small" to="/quotes?new=1">New quote</Link>
      </div>

      {(c.samples.length > 0 || c.quotes.length > 0 || c.invoices.length > 0) && (
        <ul className="mini-list" style={{ marginBottom: 12 }}>
          {c.samples.slice(0, 5).map((s) => (
            <li key={`s${s.id}`}>
              <div className="who"><div className="t"><span className="id">{s.sample_no}</span> · {s.quantity_lb} lb {s.mineral_name}</div><div className="s">requested {fmtDate(s.created_at)}{s.outcome ? ` · ${s.outcome.replace(/_/g, ' ')}` : ''}</div></div>
              <StatusBadge status={s.status} />
            </li>
          ))}
          {c.quotes.slice(0, 5).map((q) => (
            <li key={`q${q.id}`}>
              <div className="who"><div className="t">{q.doc_number ? <span className="id">{q.doc_number}</span> : 'Quote (draft)'} · {fmtMoney(q.amount)}</div><div className="s">{q.title}{q.converted_to_number ? ` · became ${q.converted_to_number}` : ''}</div></div>
              <StatusBadge status={q.converted_to_number ? 'accepted' : q.status === 'issued' ? 'sent' : q.status} />
            </li>
          ))}
          {c.invoices.slice(0, 5).map((i) => (
            <li key={`i${i.id}`}>
              <div className="who"><div className="t"><span className="id">{i.invoice_number}</span> · {fmtMoney(i.total)}</div><div className="s">issued {fmtDate(i.issue_date)}{i.due_date ? ` · due ${fmtDate(i.due_date)}` : ''}</div></div>
              <StatusBadge status={i.status} />
            </li>
          ))}
        </ul>
      )}

      <RecordTasks entityType="customer" entityId={c.id} />

      <div className="section-label">What happened</div>
      {!c.closed_reason && (
        <form onSubmit={addNote} className="note-form">
          <div className="field-row">
            <SelectInput value={note.kind} onChange={(v) => setN('kind', v)} style={{ width: 'auto' }}
              options={['call', 'email', 'meeting', 'note'].map((k) => ({ value: k, label: KIND_LABELS[k] }))} />
            <input className="input" type="date" value={note.happened_at} onChange={(e) => setN('happened_at', e.target.value)} style={{ width: 'auto' }} />
            <MentionInput single className="grow" value={note.summary} onChange={(v) => setN('summary', v)} placeholder="What was said, what they need… @name brings a teammate in" />
          </div>
          <div className="field-row" style={{ marginTop: 6 }}>
            <input className="input" value={note.next_step} onChange={(e) => setN('next_step', e.target.value)} placeholder="Next step (optional)" style={{ flex: '1 1 200px' }} />
            <input className="input" type="date" value={note.next_step_at} onChange={(e) => setN('next_step_at', e.target.value)} style={{ width: 'auto' }} disabled={!note.next_step} />
            <button className="btn primary small" type="submit" disabled={busy || !note.summary.trim()}>Add</button>
          </div>
        </form>
      )}
      {err && <div className="form-error">{err}</div>}
      {c.activities.length === 0 ? <p className="dim">Nothing logged yet.</p> : (
        <ul className="timeline">
          {c.activities.map((a) => (
            <li key={a.id} className={a.kind}>
              <span className="tl-icon"><Icon name={KIND_ICON[a.kind] || 'folder'} size={13} /></span>
              <div className="tl-body">
                <div className="tl-head">
                  <span className="tl-kind">{KIND_LABELS[a.kind] || a.kind}</span>
                  <span className="dim">{fmtDate(a.happened_at)}{a.created_by_name ? ` · ${personName(a.created_by_name)}` : ''}</span>
                  {(a.kind !== 'system' && (can('manager') || a.created_by === user.id)) && (
                    <button className="btn small ghost tl-remove" onClick={() => removeActivity(a)} title="Remove">×</button>
                  )}
                </div>
                <div className="tl-text"><MentionText text={a.summary} /></div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {closing ? (
        <div style={{ paddingBottom: 14 }}>
          <Field label="Why they are not a fit" hint="Spec, price, freight, timing, competitor — this is the market intelligence">
            <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          </Field>
          <div className="modal-foot" style={{ padding: 0, borderTop: 'none' }}>
            <button className="btn" onClick={() => setClosing(false)}>Back</button>
            <button className="btn danger" onClick={close} disabled={!reason.trim()}>Mark not a fit</button>
          </div>
        </div>
      ) : (
        <div className="modal-foot" style={{ padding: '10px 0 14px', borderTop: 'none' }}>
          {c.closed_reason
            ? <button className="btn" onClick={reopen}>Reopen</button>
            : <button className="btn ghost" onClick={() => setClosing(true)}>Not a fit…</button>}
          <button className="btn" onClick={() => setEditing(true)}>Edit…</button>
        </div>
      )}
      {editing && <CompanyForm initial={c} sources={sources} owners={owners} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); changed(); }} />}
    </Modal>
  );
}

/* ------------------------------------------------------------- the board */

function BoardCard({ c, today, onOpen }) {
  const late = c.next_step_at && c.next_step_at < today;
  const quiet = daysQuiet(c, today);
  return (
    <button type="button" className="board-card" onClick={() => onOpen(c.id)}>
      <span className="board-card-top"><strong>{c.name}</strong><ScoreChip c={c} /></span>
      {c.next_step
        ? <span className={`board-line${late ? ' late-text' : ''}`}>{c.next_step}{c.next_step_at ? ` · ${late ? 'was due' : 'by'} ${fmtDate(c.next_step_at)}` : ''}</span>
        : <span className="board-line dim">{isOpenLead(c) ? 'No next step' : c.segment || ''}</span>}
      <span className="board-meta">
        <span>{personName(c.owner_name) || 'nobody owns it'}</span>
        {isOpenLead(c) && quiet != null && <span className={quiet > 21 ? 'late-text' : ''}>{quiet === 0 ? 'touched today' : `quiet ${quiet}d`}</span>}
        {c.open_quote_value > 0 && <span>{fmtMoney(c.open_quote_value)} quoted</span>}
      </span>
    </button>
  );
}

// The pipeline at a glance: a column per stage, the hottest leads on top.
// Stages move by themselves (a sample request, a spec approval, an order), so
// the board is for seeing and acting, not for dragging.
const BOARD_SHOWN = 40;
function Board({ rows, today, onOpen }) {
  return (
    <div className="board">
      {STAGES.map((stage) => {
        const items = rows.filter((c) => !c.closed_reason && (c.pipeline_stage || 'prospect') === stage);
        const quoted = items.reduce((t, c) => t + (c.open_quote_value || 0), 0);
        const sorted = [...items].sort(stage === 'customer'
          ? (a, b) => String(b.last_activity_at || '').localeCompare(String(a.last_activity_at || ''))
          : (a, b) => (b.score - a.score) || a.name.localeCompare(b.name));
        return (
          <section key={stage} className="board-col" aria-label={STAGE_LABELS[stage]}>
            <header>
              <span className="board-title">{STAGE_LABELS[stage]}</span>
              <span className="count">{items.length}</span>
              {quoted > 0 && <span className="board-value" title="Quotes waiting on an answer">{fmtMoney(quoted)} quoted</span>}
            </header>
            <div className="board-cards">
              {sorted.slice(0, BOARD_SHOWN).map((c) => <BoardCard key={c.id} c={c} today={today} onOpen={onOpen} />)}
              {sorted.length > BOARD_SHOWN && <div className="board-empty">and {sorted.length - BOARD_SHOWN} more — the list shows them all</div>}
              {!items.length && <div className="board-empty">Nobody at this stage</div>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const WHOSE = [
  { value: 'all', label: 'Everyone’s' },
  { value: 'mine', label: 'Mine' },
  { value: 'none', label: 'Nobody’s yet' },
];
const ORDERS = [
  { value: 'next', label: 'Next step due first' },
  { value: 'score', label: 'Hottest first' },
  { value: 'quiet', label: 'Quietest first' },
  { value: 'name', label: 'By name' },
];
// Which view and order a person last chose — a convenience kept in this
// browser only; the page works the same without it.
const remembered = (key, fallback) => {
  try { return window.localStorage.getItem(`leads.${key}`) || fallback; } catch { return fallback; }
};
const remember = (key, value) => {
  try { window.localStorage.setItem(`leads.${key}`, value); } catch { /* private window */ }
};

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'prospect', label: 'Leads' },
  { key: 'sampling', label: 'Sampling' },
  { key: 'spec_approved', label: 'Spec approved' },
  { key: 'customer', label: 'Customers' },
  { key: 'not_a_fit', label: 'Not a fit' },
];

export default function Customers() {
  const { user, can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, error, reload } = useLoad(() => api('/customers'));
  const { data: sources } = useLoad(() => api('/customers/sources'));
  const { data: owners } = useLoad(() => api('/customers/owners'));
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [openId, setOpenId] = useState(() => (searchParams.get('open') ? Number(searchParams.get('open')) : null));
  const [tab, setTab] = useState(searchParams.get('stage') || 'all');
  const [banner, setBanner] = useState(null);
  const [q, setQ] = useUrlSearch(searchParams);
  const [view, setViewState] = useState(() => remembered('view', 'list'));
  const [whose, setWhose] = useState(searchParams.get('whose') || 'all');
  const [order, setOrderState] = useState(() => remembered('order', 'next'));
  const setView = (v) => { setViewState(v); remember('view', v); };
  const setOrder = (v) => { setOrderState(v); remember('order', v); };

  // A link with ?open=<id> (a notification's) lands on that company.
  useEffect(() => {
    const id = searchParams.get('open');
    if (id) setOpenId(Number(id));
  }, [searchParams]);
  const closeView = () => {
    setOpenId(null);
    if (searchParams.has('open')) {
      const next = new URLSearchParams(searchParams);
      next.delete('open');
      setSearchParams(next, { replace: true });
    }
  };

  const today = todayISO();
  const all = data || [];
  const list = useMemo(() => (whose === 'mine' ? all.filter((c) => c.owner_id === user.id)
    : whose === 'none' ? all.filter((c) => !c.owner_id) : all), [all, whose, user.id]);
  const counts = useMemo(() => {
    const c = { all: list.length };
    for (const row of list) c[stageOf(row)] = (c[stageOf(row)] || 0) + 1;
    return c;
  }, [list]);

  const searched = useMemo(() => {
    if (!q.trim()) return list;
    const needle = q.toLowerCase();
    return list.filter((c) => [c.name, c.contact_name, c.email, c.country, c.segment, c.ask, c.owner_name].some((v) => v && String(v).toLowerCase().includes(needle)));
  }, [list, q]);

  const rows = useMemo(() => {
    let out = searched;
    if (tab === 'not_a_fit') out = out.filter((c) => c.closed_reason);
    else if (tab !== 'all') out = out.filter((c) => !c.closed_reason && (c.pipeline_stage || 'prospect') === tab);
    else out = out.filter((c) => !c.closed_reason);
    const byName = (a, b) => a.name.localeCompare(b.name);
    if (order === 'name') return [...out].sort(byName);
    // Open leads by their score; customers and closed ones after, by name.
    if (order === 'score') return [...out].sort((a, b) => (Number(isOpenLead(b)) - Number(isOpenLead(a))) || (b.score - a.score) || byName(a, b));
    if (order === 'quiet') return [...out].sort((a, b) => (Number(isOpenLead(b)) - Number(isOpenLead(a))) || ((daysQuiet(b, today) ?? 0) - (daysQuiet(a, today) ?? 0)) || byName(a, b));
    // Next steps due soonest first, then the rest by name.
    return [...out].sort((a, b) => {
      if (a.next_step_at && b.next_step_at) return a.next_step_at < b.next_step_at ? -1 : 1;
      if (a.next_step_at) return -1;
      if (b.next_step_at) return 1;
      return byName(a, b);
    });
  }, [searched, tab, order, today]);

  const remove = async (c) => {
    if (!window.confirm(`Delete ${c.name}? Use this for mistakes — a company that was not a fit is marked so instead.`)) return;
    setBanner(null);
    try {
      await api(`/customers/${c.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  const sourceLabel = (key) => (sources || []).find((s) => s.value === key)?.label;

  return (
    <>
      <PageHeader
        title="Leads & customers"
        sub="Every company, from first contact to customer — where each came from, who owns it, and what happens next"
        actions={
          <>
            <SearchBox value={q} onChange={setQ} placeholder="Search companies…" />
            <button className="btn" onClick={() => setImporting(true)} title="Add companies from an Excel or CSV file">Import</button>
            <button className="btn primary" onClick={() => setAdding(true)}>Add a company</button>
          </>
        }
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}

      <div className="list-tools">
        <div className="seg" role="group" aria-label="View">
          <button type="button" className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
          <button type="button" className={view === 'board' ? 'active' : ''} aria-pressed={view === 'board'} onClick={() => setView('board')}>Board</button>
          <button type="button" className={view === 'insights' ? 'active' : ''} aria-pressed={view === 'insights'} onClick={() => setView('insights')}>Insights</button>
        </div>
        {view !== 'insights' && <SelectInput value={whose} onChange={setWhose} options={WHOSE} aria-label="Whose" style={{ width: 'auto' }} />}
        {view === 'list' && <SelectInput value={order} onChange={setOrder} options={ORDERS} aria-label="Order" style={{ width: 'auto' }} />}
      </div>

      {view === 'board' && data && <Board rows={searched} today={today} onOpen={setOpenId} />}
      {view === 'insights' && <WhatConverts />}

      {view === 'list' && (
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>
            {t.label} <span className="count">{counts[t.key] || 0}</span>
          </button>
        ))}
      </div>
      )}

      {view === 'list' && (
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Company</th><th>Stage</th><th>From</th><th>Owner</th><th>Next step</th><th>Last activity</th><th>Contact</th>{can('manager') && <th />}</tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const late = c.next_step_at && c.next_step_at < today && !c.closed_reason;
              return (
                <tr key={c.id} className="clickable" onClick={() => setOpenId(c.id)}>
                  <td>
                    <div className="strong">{c.name}</div>
                    <div className="cell-sub">{[c.segment, c.ask].filter(Boolean).join(' · ') || c.notes || ''}</div>
                  </td>
                  <td><StageBadge company={c} /> <ScoreChip c={c} /></td>
                  <td className="dim">{sourceLabel(c.source) || '—'}</td>
                  <td className="dim">{personName(c.owner_name) || '—'}</td>
                  <td style={{ maxWidth: 240 }}>
                    {c.next_step
                      ? <><div>{c.next_step}</div>{c.next_step_at && <div className={`cell-sub${late ? ' late-text' : ''}`}>{late ? 'was due ' : 'by '}{fmtDate(c.next_step_at)}</div>}</>
                      : <span className="dim">—</span>}
                  </td>
                  <td className="dim nowrap">{c.last_activity_at ? fmtDate(c.last_activity_at) : '—'}
                    <div className="cell-sub">{[c.sample_count && `${c.sample_count} sample${c.sample_count === 1 ? '' : 's'}`, c.quote_count && `${c.quote_count} quote${c.quote_count === 1 ? '' : 's'}`, c.invoice_count && `${c.invoice_count} invoice${c.invoice_count === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="dim">{c.contact_name || '—'}<div className="cell-sub">{c.email || c.phone || ''}</div></td>
                  {can('manager') && (
                    <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <button className="btn small ghost" onClick={() => remove(c)}>Delete</button>
                    </td>
                  )}
                </tr>
              );
            })}
            {data && rows.length === 0 && (
              <tr><td colSpan={8}><EmptyState>
                {q ? 'No companies match.' : whose === 'mine' ? 'Nothing of yours here.' : tab === 'prospect' ? 'No leads waiting. A website form, a sample request or Add a company starts one.' : 'Nothing here yet.'}
              </EmptyState></td></tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {adding && <CompanyForm initial={{}} sources={sources || []} owners={owners || []} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {importing && <ImportDialog kind="customers" onClose={() => setImporting(false)} onDone={(added) => { setImporting(false); if (added) reload(); }} />}
      {openId && <CompanyView id={openId} sources={sources || []} owners={owners || []} onClose={closeView} onChanged={reload} />}
    </>
  );
}
