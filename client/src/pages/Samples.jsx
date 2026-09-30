import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, SearchBox, StatusBadge, Badge, EmptyState, num, useUrlSearch, useOpenParam } from '../components/ui.jsx';
import { Collaboration } from '../components/hub.jsx';
import { prepareFile, toBase64 } from '../components/Attachments.jsx';
import { fmtMoney, fmtDate, todayISO, personName } from '../format.js';
import { useSalesUnit, lbToUnit, lbToQty } from '../units.js';
import { DeleteRecord } from '../components/DeleteRecord.jsx';

// Samples program: request → approve → pull → ship → follow up → close.
// The API enforces every rule; this screen only mirrors them in hints.

const STAGES = ['requested', 'approved', 'pulled', 'shipped', 'closed'];
const DOC_LABELS = { coa: 'COA', spec_sheet: 'Spec sheet', sds: 'SDS', other: 'Other' };
const OUTCOME_LABELS = {
  spec_approved: 'Spec approved', trial_order: 'Trial order',
  rejected: 'Rejected by customer', no_response: 'No response',
};
const REJECTION_LABELS = {
  spec: 'Spec / quality', price: 'Price', freight: 'Freight cost',
  timing: 'Timing', competitor: 'Competitor', other: 'Other',
};
const SEGMENT_LABELS = {
  aquaculture: 'Aquaculture / reef', ag_poultry: 'Ag & poultry', oilfield: 'Oilfield',
  water_treatment: 'Water treatment', filler: 'Fillers / industrial', cement: 'Cement', other: 'Other',
};
const STAGE_LABELS = { prospect: 'Lead', sampling: 'Sampling', spec_approved: 'Spec approved', customer: 'Customer' };


const plusDays = (ymd, days) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

function isoDaysAhead(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function Stepper({ sample }) {
  if (sample.status === 'rejected') {
    return (
      <div className="stepper">
        <div className="step done"><i /><span>requested</span></div>
        <div className="step rejected"><i /><span>rejected</span></div>
      </div>
    );
  }
  const at = STAGES.indexOf(sample.status);
  return (
    <div className="stepper">
      {STAGES.map((stage, i) => (
        <div key={stage} className={`step ${i < at ? 'done' : i === at ? 'current' : ''}`}>
          <i />
          <span>{stage}</span>
        </div>
      ))}
    </div>
  );
}

function OverdueBadges({ sample }) {
  return (
    <>
      {sample.overdue && <Badge kind="danger">{sample.overdueReason}</Badge>}
      {sample.stale && <Badge kind="danger">shipped 30+ days, no outcome</Badge>}
    </>
  );
}

// ---- new sample -------------------------------------------------------------
function SampleForm({ customers, minerals, meta, onClose, onSaved }) {
  const [form, setForm] = useState({
    customer_id: '', contact_id: '', new_contact_name: '', segment: '',
    mineral_id: '', quantity_lb: '', purpose: '', ship_to: '', site_code: 'CA-STK-01', notes: '',
  });
  const [newAccount, setNewAccount] = useState(null); // null = existing account mode
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setAcc = (k, v) => setNewAccount((a) => ({ ...a, [k]: v }));

  const { data: contacts } = useLoad(
    () => (form.customer_id ? api(`/customers/${form.customer_id}/contacts`) : Promise.resolve([])),
    [form.customer_id]
  );

  const mineral = minerals.find((m) => m.id === num(form.mineral_id));
  const qty = num(form.quantity_lb) || 0;
  const maxLb = meta?.auto_approve_max_lb ?? 50;
  const approvalHint = !mineral || qty <= 0 ? ''
    : mineral.standard_grade !== 1 ? 'Specialty grade — needs manager approval regardless of size'
    : qty <= maxLb ? `Auto-approves (≤ ${maxLb} lb of a standard grade)`
    : `Over ${maxLb} lb — needs manager approval`;

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body = {
        mineral_id: num(form.mineral_id),
        segment: form.segment || undefined,
        quantity_lb: num(form.quantity_lb),
        purpose: form.purpose,
        ship_to: form.ship_to,
        site_code: form.site_code,
        notes: form.notes,
      };
      if (newAccount) {
        body.new_account = newAccount;
        if (form.new_contact_name.trim()) body.new_contact = { name: form.new_contact_name };
      } else {
        body.customer_id = num(form.customer_id);
        if (form.contact_id) body.contact_id = num(form.contact_id);
        else if (form.new_contact_name.trim()) body.new_contact = { name: form.new_contact_name };
      }
      const saved = await api('/samples', { method: 'POST', body });
      onSaved(saved);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="New sample request" onClose={onClose}>
      <form onSubmit={submit}>
        {!newAccount ? (
          <Field label="Account" hint="The prospect or customer receiving the sample">
            <div style={{ display: 'flex', gap: 8 }}>
              <SelectInput value={form.customer_id} onChange={(v) => set('customer_id', v)} placeholder="Pick an account…"
                options={customers.map((c) => ({ value: c.id, label: c.name }))} style={{ flex: 1 }} />
              <button type="button" className="btn" onClick={() => setNewAccount({ name: '' })}>+ New account</button>
            </div>
          </Field>
        ) : (
          <>
            <div className="section-label">
              New account{' '}
              <button type="button" className="btn ghost small" onClick={() => setNewAccount(null)}>use an existing account instead</button>
            </div>
            <div className="form-grid">
              <Field label="Account name"><input className="input" value={newAccount.name || ''} onChange={(e) => setAcc('name', e.target.value)} autoFocus /></Field>
              <Field label="Country / region"><input className="input" value={newAccount.country || ''} onChange={(e) => setAcc('country', e.target.value)} placeholder="USA — CA" /></Field>
              <Field label="Email"><input className="input" value={newAccount.email || ''} onChange={(e) => setAcc('email', e.target.value)} /></Field>
              <Field label="Phone"><input className="input" value={newAccount.phone || ''} onChange={(e) => setAcc('phone', e.target.value)} /></Field>
              <div className="full">
                <Field label="Billing address" hint="Optional — the whole address, country included, one address line per line, for quotes and invoices later">
                  <textarea className="input" rows={2} maxLength={400} value={newAccount.address || ''} onChange={(e) => setAcc('address', e.target.value)} />
                </Field>
              </div>
            </div>
          </>
        )}
        <div className="form-grid">
          {!newAccount && (contacts || []).length > 0 && (
            <Field label="Contact">
              <SelectInput value={form.contact_id} onChange={(v) => set('contact_id', v)} placeholder="No specific contact"
                options={(contacts || []).map((ct) => ({ value: ct.id, label: ct.title ? `${ct.name} — ${ct.title}` : ct.name }))} />
            </Field>
          )}
          {!form.contact_id && (
            <Field label={(contacts || []).length ? 'Or add a contact' : 'Contact (added to the account)'}>
              <input className="input" value={form.new_contact_name} onChange={(e) => set('new_contact_name', e.target.value)} placeholder="Name" />
            </Field>
          )}
          <Field label="Product">
            <SelectInput value={form.mineral_id} onChange={(v) => set('mineral_id', v)} placeholder="Pick a product…"
              options={minerals.map((m) => ({ value: m.id, label: m.standard_grade === 1 ? m.name : `${m.name} (specialty)` }))} />
          </Field>
          <Field label="Quantity (lb)" hint={approvalHint}>
            <input className="input" type="number" step="any" min="0" value={form.quantity_lb} onChange={(e) => set('quantity_lb', e.target.value)} />
          </Field>
          <Field label="Market segment" hint="Drives the conversion funnel by market">
            <SelectInput value={form.segment} onChange={(v) => set('segment', v)} placeholder="Pick a segment…"
              options={Object.entries(SEGMENT_LABELS).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Ship to" hint="Lab, DC or plant it will ship to (editable at ship time)">
            <input className="input" value={form.ship_to} onChange={(e) => set('ship_to', e.target.value)} />
          </Field>
          <Field label="Site code"><input className="input" value={form.site_code} onChange={(e) => set('site_code', e.target.value)} /></Field>
          <Field label="What will they evaluate?">
            <textarea className="input full" value={form.purpose} onChange={(e) => set('purpose', e.target.value)}
              placeholder="e.g. Reef substrate grain size and color match against their current supplier" />
          </Field>
          <Field label="Notes"><input className="input full" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---- detail -----------------------------------------------------------------
function SampleDetail({ id, meta, warehouses, orders, onClose, onChanged }) {
  const su = useSalesUnit(); // metric or short ton, per Settings → Brand
  const { user, can } = useAuth();
  const { data: sample, reload } = useLoad(() => api(`/samples/${id}`), [id]);
  const [error, setError] = useState(null);
  const [pane, setPane] = useState(null); // 'reject' | 'pull' | 'ship' | 'close' | 'followup' | 'delivery'
  const [form, setForm] = useState({});
  const [docType, setDocType] = useState('coa');
  const [uploading, setUploading] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  if (!sample) return null;

  const uploadDocs = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    setError(null);
    setUploading(true);
    for (const file of picked) {
      try {
        const prepared = await prepareFile(file);
        await api(`/samples/${sample.id}/documents`, {
          method: 'POST',
          body: { doc_type: docType, filename: prepared.filename, mime: prepared.mime, data_base64: await toBase64(prepared.blob) },
        });
      } catch (err) {
        setError(err.message);
        break;
      }
    }
    setUploading(false);
    reload();
    onChanged();
  };

  const removeDoc = async (docId) => {
    setError(null);
    try {
      await api(`/samples/${sample.id}/documents/${docId}`, { method: 'DELETE' });
      reload();
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  const act = async (path, body, closePane = true) => {
    setError(null);
    try {
      await api(`/samples/${sample.id}${path}`, { method: 'POST', body });
      if (closePane) setPane(null);
      setForm({});
      reload();
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  const openPane = (name, initial = {}) => {
    setError(null);
    setForm(initial);
    setPane(name);
  };

  const isManager = can('manager');
  const active = ['approved', 'pulled', 'shipped'].includes(sample.status);
  const canDecide = isManager && sample.status === 'requested' && sample.created_by !== user.id;
  const customerOrders = (orders || []).filter((o) => o.customer_id === sample.customer_id);
  const hasCoa = (sample.documents || []).some((d) => d.doc_type === 'coa');

  const paneFoot = (label, onGo, danger = false) => (
    <div className="modal-foot" style={{ padding: '2px 0 12px', borderTop: 'none' }}>
      <button className="btn" onClick={() => setPane(null)}>Back</button>
      <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onGo}>{label}</button>
    </div>
  );

  return (
    <Modal size="lg" title={`${sample.sample_no} — ${sample.customer_name}`} onClose={onClose}>
      <Stepper sample={sample} />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <StatusBadge status={sample.status} />
        {!!sample.auto_approved && <Badge kind="muted">auto-approved</Badge>}
        <OverdueBadges sample={sample} />
      </div>

      <dl className="kv">
        <dt>Product</dt>
        <dd>{sample.mineral_name} <span className="dim">({sample.mineral_code}{sample.standard_grade !== 1 ? ' · specialty grade' : ''})</span></dd>
        <dt>Segment</dt>
        <dd>
          {SEGMENT_LABELS[sample.segment] || sample.segment}{' '}
          {sample.account_stage && <Badge kind={sample.account_stage === 'customer' ? 'ok' : 'accent'}>account: {STAGE_LABELS[sample.account_stage] || sample.account_stage}</Badge>}
        </dd>
        <dt>Quantity</dt>
        <dd>{sample.quantity_lb} lb <span className="dim">≈ {lbToUnit(sample.mineral_unit, sample.quantity_lb, su)}</span></dd>
        <dt>Contact</dt>
        <dd>{sample.contact_name ? `${sample.contact_name}${sample.contact_email ? ` · ${sample.contact_email}` : ''}` : '—'}</dd>
        <dt>Site</dt><dd>{sample.site_code}</dd>
        <dt>Requested</dt><dd>{fmtDate(sample.created_at)} by {personName(sample.created_by_name) || '—'}</dd>
        {sample.approved_at && <><dt>Approved</dt><dd>{fmtDate(sample.approved_at)} by {personName(sample.approved_by_name) || 'auto-approval'}</dd></>}
        <dt>Evaluating</dt><dd style={{ fontWeight: 400 }}>{sample.purpose || '—'}</dd>
        {sample.notes && <><dt>Notes</dt><dd style={{ fontWeight: 400 }}>{sample.notes}</dd></>}
      </dl>

      {sample.ship_to && sample.status !== 'shipped' && sample.status !== 'closed' && (
        <dl className="kv"><dt>Ship to</dt><dd style={{ fontWeight: 400 }}>{sample.ship_to}</dd></dl>
      )}

      {sample.status === 'rejected' && (
        <div className="banner error">Request declined{sample.approved_by_name ? ` by ${personName(sample.approved_by_name)}` : ''}: {sample.decline_reason}</div>
      )}

      {error && <div className="form-error">{error}</div>}

      {canDecide && pane !== 'reject' && (
        <div className="modal-foot" style={{ padding: '2px 0 12px', borderTop: 'none' }}>
          <button className="btn danger" onClick={() => openPane('reject')}>Reject…</button>
          <button className="btn primary" onClick={() => act('/approve', {})}>Approve</button>
        </div>
      )}
      {pane === 'reject' && (
        <>
          <Field label="Rejection reason (required, returned to the requester)">
            <textarea className="input" value={form.reason || ''} onChange={(e) => set('reason', e.target.value)} autoFocus />
          </Field>
          {paneFoot('Confirm rejection', () => act('/reject', { reason: form.reason }), true)}
        </>
      )}

      {/* ---- lot & COA ---- */}
      <div className="section-label">Lot &amp; COA</div>
      {sample.status === 'requested' && <div className="dim" style={{ fontSize: 12.5, marginBottom: 10 }}>Waiting for approval — the lot is recorded when the material is pulled.</div>}
      {sample.lot_no && (
        <dl className="kv">
          <dt>Lot</dt><dd>{sample.lot_no}</dd>
          <dt>Pulled</dt><dd>{fmtDate(sample.pulled_at)} by {personName(sample.pulled_by_name)}{sample.warehouse_name ? ` · from ${sample.warehouse_name}` : ''}</dd>
          <dt>Material value</dt>
          <dd>{fmtMoney((sample.unit_value || 0) * lbToQty(sample.mineral_unit, sample.quantity_lb, su))}
            <span className="dim"> at {fmtMoney(sample.unit_value)}/{sample.mineral_unit}</span></dd>
        </dl>
      )}
      {(sample.documents || []).length > 0 ? (
        <ul className="mini-list" style={{ marginBottom: 10 }}>
          {sample.documents.map((d) => (
            <li key={d.id}>
              <div className="who">
                <div className="t"><a href={`/api/samples/${sample.id}/documents/${d.id}`} target="_blank" rel="noreferrer">{d.filename}</a></div>
                <div className="s">{Math.max(1, Math.round(d.size / 1024))} KB · {personName(d.uploaded_by_name)}</div>
              </div>
              <span>
                <Badge kind={d.doc_type === 'coa' ? 'ok' : 'muted'}>{DOC_LABELS[d.doc_type] || d.doc_type}</Badge>{' '}
                {can('admin') && !['shipped', 'closed'].includes(sample.status) && (
                  <button className="icon-btn" title="Remove document" onClick={() => removeDoc(d.id)}>✕</button>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        sample.status !== 'requested' && (
          <div className="dim" style={{ fontSize: 12.5, marginBottom: 10 }}>
            No documents yet. A COA must be attached before this sample can ship.
          </div>
        )
      )}
      {['approved', 'pulled', 'shipped'].includes(sample.status) && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
          <SelectInput value={docType} onChange={setDocType} style={{ width: 'auto' }}
            options={Object.entries(DOC_LABELS).map(([value, label]) => ({ value, label }))} />
          <label className="btn small" style={{ cursor: 'pointer' }}>
            {uploading ? 'Uploading…' : '+ Attach photo / PDF'}
            <input type="file" multiple accept="image/*,application/pdf" style={{ display: 'none' }}
              onChange={uploadDocs} disabled={uploading} />
          </label>
          {sample.status === 'pulled' && !hasCoa && <span className="dim" style={{ fontSize: 12 }}>the COA unlocks shipping</span>}
        </div>
      )}

      {isManager && sample.status === 'approved' && pane !== 'pull' && (
        <button className="btn" style={{ marginBottom: 12 }} onClick={() => openPane('pull', { date: todayISO() })}>Record the pull…</button>
      )}
      {pane === 'pull' && (
        <>
          <div className="form-grid">
            <Field label="Lot number" hint="Goes on the COA">
              <input className="input" value={form.lot_no || ''} onChange={(e) => set('lot_no', e.target.value)} placeholder="e.g. STK-2026-08-B4" autoFocus />
            </Field>
            <Field label="Date"><input className="input" type="date" value={form.date || ''} onChange={(e) => set('date', e.target.value)} /></Field>
            <Field label="Material" hint="Valued at today’s list price as marketing spend — stock is not adjusted">
              <div style={{ paddingTop: 8 }}>{lbToUnit(sample.mineral_unit, sample.quantity_lb, su)}</div>
            </Field>
          </div>
          {paneFoot('Record pull', () => act('/pull', { lot_no: form.lot_no, date: form.date }))}
        </>
      )}

      {isManager && sample.status === 'pulled' && pane !== 'ship' && (
        <button className="btn" style={{ marginBottom: 12 }} onClick={() => openPane('ship', { date: todayISO(), ship_to: sample.ship_to || '' })} title={hasCoa ? undefined : 'A COA must be attached first'}>
          Mark shipped…
        </button>
      )}
      {pane === 'ship' && (
        <>
          {!hasCoa && <div className="banner warn">No COA attached yet — shipping will be refused until one is uploaded.</div>}
          <div className="form-grid">
            <Field label="Ship to"><input className="input" value={form.ship_to ?? ''} onChange={(e) => set('ship_to', e.target.value)} placeholder="Lab, DC or plant address" /></Field>
            <Field label="Carrier"><input className="input" value={form.carrier || ''} onChange={(e) => set('carrier', e.target.value)} placeholder="e.g. UPS Ground" /></Field>
            <Field label="Tracking number"><input className="input" value={form.tracking_number || ''} onChange={(e) => set('tracking_number', e.target.value)} /></Field>
            <Field label="Ship date" hint="First follow-up is scheduled 7 days out"><input className="input" type="date" value={form.date || ''} onChange={(e) => set('date', e.target.value)} /></Field>
          </div>
          {paneFoot('Mark shipped', () => act('/ship', { ship_to: form.ship_to, carrier: form.carrier, tracking_number: form.tracking_number, date: form.date }))}
        </>
      )}

      {(sample.status === 'shipped' || sample.status === 'closed') && (
        <dl className="kv">
          <dt>Shipped</dt><dd>{fmtDate(sample.shipped_at)} by {personName(sample.shipped_by_name)} {sample.carrier ? `· ${sample.carrier}` : ''}</dd>
          {sample.ship_to && <><dt>Ship to</dt><dd style={{ fontWeight: 400 }}>{sample.ship_to}</dd></>}
          <dt>Tracking</dt><dd style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>{sample.tracking_number}</dd>
          {sample.status === 'shipped' && <><dt>Next follow-up</dt><dd>{sample.next_followup_at ? fmtDate(sample.next_followup_at) : 'none scheduled'}</dd></>}
          {(sample.status === 'shipped' || sample.delivered_at) && <><dt>Delivered</dt>
          <dd>{sample.delivered_at ? fmtDate(sample.delivered_at) : <span className="dim">not recorded</span>}</dd></>}
          {(sample.status === 'shipped' || sample.feedback_due_at) && <><dt>Feedback expected by</dt>
          <dd>
            {sample.feedback_due_at ? fmtDate(sample.feedback_due_at) : <span className="dim">—</span>}
            {sample.status === 'shipped' && sample.feedback_due_at && sample.feedback_due_at < todayISO() && <> <Badge kind="danger">late</Badge></>}
            {sample.status === 'shipped' && pane !== 'delivery' && (
              <> · <button className="link-btn" onClick={() => openPane('delivery', { delivered_at: sample.delivered_at || todayISO(), feedback_due_at: sample.feedback_due_at || '' })}>
                {sample.delivered_at ? 'Change the dates' : 'Record delivery'}
              </button></>
            )}
          </dd></>}
        </dl>
      )}
      {pane === 'delivery' && (
        <>
          <div className="form-grid">
            <Field label="Delivered on" hint="From the carrier’s tracking">
              <input className="input" type="date" max={todayISO()} value={form.delivered_at || ''}
                onChange={(e) => {
                  // A feedback date that was only the default follows the new delivery date.
                  const days = meta?.feedback_days ?? 14;
                  const byDefault = form.delivered_at && form.feedback_due_at === plusDays(form.delivered_at, days);
                  setForm((f) => ({ ...f, delivered_at: e.target.value, ...(byDefault ? { feedback_due_at: '' } : {}) }));
                }} />
            </Field>
            <Field label="Feedback expected by" hint={`Left empty: ${meta?.feedback_days ?? 14} days after delivery. You are reminded if it passes with the sample still open.`}>
              <input className="input" type="date" value={form.feedback_due_at || ''} onChange={(e) => set('feedback_due_at', e.target.value)} />
            </Field>
          </div>
          {paneFoot('Save the dates', () => act('/delivery', { delivered_at: form.delivered_at || null, feedback_due_at: form.feedback_due_at || null }))}
        </>
      )}

      {/* ---- follow-ups ---- */}
      {(sample.status === 'shipped' || (sample.followups || []).length > 0) && (
        <>
          <div className="section-label">
            Follow-ups
            {sample.status === 'shipped' && pane !== 'followup' && (
              <button className="btn small" style={{ marginLeft: 8 }}
                onClick={() => {
                  // Cadence is +7/+14/+30 days after ship; suggest the next
                  // rung for the follow-up being logged now.
                  const ladder = meta?.followup_ladder_days ?? [7, 14, 30];
                  const rung = ladder[Math.min((sample.followups || []).length + 1, ladder.length - 1)];
                  const fromShip = new Date(`${sample.shipped_at}T00:00:00Z`);
                  fromShip.setUTCDate(fromShip.getUTCDate() + rung);
                  const suggested = (sample.followups || []).length + 1 >= ladder.length ? '' : fromShip.toISOString().slice(0, 10);
                  openPane('followup', { date: todayISO(), method: 'call', next_followup_at: suggested });
                }}>
                + Log follow-up
              </button>
            )}
          </div>
          {pane === 'followup' && (
            <>
              <div className="form-grid">
                <Field label="Date"><input className="input" type="date" value={form.date || ''} onChange={(e) => set('date', e.target.value)} /></Field>
                <Field label="Method">
                  <SelectInput value={form.method || 'call'} onChange={(v) => set('method', v)}
                    options={(meta?.followup_methods || ['call', 'email', 'visit', 'other']).map((m) => ({ value: m, label: m }))} />
                </Field>
                <Field label="What was said?">
                  <textarea className="input full" value={form.summary || ''} onChange={(e) => set('summary', e.target.value)} autoFocus />
                </Field>
                <Field label="Next follow-up" hint="Leave empty if no further follow-up is needed">
                  <input className="input" type="date" value={form.next_followup_at || ''} onChange={(e) => set('next_followup_at', e.target.value)} />
                </Field>
              </div>
              {paneFoot('Log follow-up', () => act('/followups', { date: form.date, method: form.method, summary: form.summary, next_followup_at: form.next_followup_at || '' }))}
            </>
          )}
          {(sample.followups || []).length ? (
            <ul className="mini-list" style={{ marginBottom: 12 }}>
              {sample.followups.map((f) => (
                <li key={f.id}>
                  <div className="who">
                    <div className="t">{fmtDate(f.date)} · {personName(f.created_by_name) || '—'}</div>
                    <div className="s">{f.summary}</div>
                  </div>
                  <Badge kind="muted">{f.method}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            pane !== 'followup' && <div className="dim" style={{ fontSize: 12.5, marginBottom: 10 }}>No follow-ups logged yet.</div>
          )}
        </>
      )}

      {/* ---- outcome / close ---- */}
      {sample.status === 'closed' && (
        <>
          <div className="section-label">Outcome</div>
          <dl className="kv">
            <dt>Outcome</dt>
            <dd>
              <Badge kind={sample.outcome === 'trial_order' || sample.outcome === 'spec_approved' ? 'ok' : sample.outcome === 'rejected' ? 'danger' : 'muted'}>
                {OUTCOME_LABELS[sample.outcome] || sample.outcome}
              </Badge>{' '}
              {sample.outcome === 'rejected' && sample.rejection_reason && <Badge kind="muted">{REJECTION_LABELS[sample.rejection_reason] || sample.rejection_reason}</Badge>}{' '}
              {sample.order_number && <span className="dim">order {sample.order_number}</span>}
            </dd>
            <dt>Closed</dt><dd>{fmtDate(sample.closed_at)} by {personName(sample.closed_by_name)}</dd>
            {sample.outcome_notes && <><dt>Notes</dt><dd style={{ fontWeight: 400 }}>{sample.outcome_notes}</dd></>}
          </dl>
        </>
      )}
      {active && pane !== 'close' && (
        <div className="modal-foot" style={{ padding: '2px 0 14px', borderTop: 'none' }}>
          <button className="btn" onClick={() => openPane('close', { date: todayISO(), outcome: '' })}>Close with outcome…</button>
        </div>
      )}
      {pane === 'close' && (
        <>
          <div className="section-label">Close sample</div>
          <div className="form-grid">
            <Field label="Outcome">
              <SelectInput value={form.outcome || ''} onChange={(v) => set('outcome', v)} placeholder="Pick an outcome…"
                options={(meta?.outcomes || []).map((o) => ({ value: o, label: OUTCOME_LABELS[o] || o }))} />
            </Field>
            {form.outcome === 'trial_order' && (
              <Field label="Resulting order" hint="Optional — link it when the order exists">
                <SelectInput value={form.order_id || ''} onChange={(v) => set('order_id', v)} placeholder="No order yet"
                  options={customerOrders.map((o) => ({ value: o.id, label: `${o.order_number}` }))} />
              </Field>
            )}
            {form.outcome === 'rejected' && (
              <Field label="Why did they pass?" hint="Coded — this is the market intel the program collects">
                <SelectInput value={form.rejection_reason || ''} onChange={(v) => set('rejection_reason', v)} placeholder="Pick a reason…"
                  options={(meta?.rejection_reasons || Object.keys(REJECTION_LABELS)).map((r) => ({ value: r, label: REJECTION_LABELS[r] || r }))} />
              </Field>
            )}
            <Field label="Date"><input className="input" type="date" value={form.date || ''} onChange={(e) => set('date', e.target.value)} /></Field>
            <Field label="Notes">
              <textarea className="input full" value={form.outcome_notes || ''} onChange={(e) => set('outcome_notes', e.target.value)} />
            </Field>
          </div>
          {paneFoot('Close sample', () => act('/close', {
            outcome: form.outcome, rejection_reason: form.rejection_reason || null,
            outcome_notes: form.outcome_notes,
            order_id: form.order_id ? num(form.order_id) : null, date: form.date,
          }))}
        </>
      )}
      <Collaboration entityType="sample" entityId={id} />
      {can('admin') && (
        <div className="delete-row">
          <DeleteRecord
            inline path={`/samples/${sample.id}`} label={sample.sample_no}
            what={`The sample request, whatever its status (${sample.status}), with its documents, follow-ups and discussion. Tasks about it stay.`}
            onDeleted={() => { onChanged(); onClose(); }}
          />
        </div>
      )}
    </Modal>
  );
}

// ---- page -------------------------------------------------------------------
export default function Samples() {
  // Dashboard cards deep-link here (?status=shipped, ?overdue=1), and its
  // "Request a sample" opens the form straight away (?new=1).
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState(searchParams.get('status') || '');
  const [mineralId, setMineralId] = useState('');
  const [segment, setSegment] = useState(searchParams.get('segment') || '');
  const [owner, setOwner] = useState('');
  const [q, setQ] = useUrlSearch(searchParams);
  const [overdueOnly, setOverdueOnly] = useState(searchParams.get('overdue') === '1');
  const [creating, setCreating] = useState(searchParams.get('new') === '1');
  const [openId, setOpenId, closeOpen] = useOpenParam(searchParams, setSearchParams);

  const closeCreate = () => {
    setCreating(false);
    if (searchParams.has('new')) {
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  };
  const [notice, setNotice] = useState(null);

  const query = new URLSearchParams();
  if (status) query.set('status', status);
  if (mineralId) query.set('mineral_id', mineralId);
  if (segment) query.set('segment', segment);
  if (owner) query.set('owner', owner);
  if (q.trim()) query.set('q', q.trim());
  if (overdueOnly) query.set('overdue', '1');
  const { data: samples, error, reload } = useLoad(() => api(`/samples?${query.toString()}`), [status, mineralId, segment, owner, q, overdueOnly]);
  const { data: meta } = useLoad(() => api('/samples/meta'));
  const { data: customers } = useLoad(() => api('/customers'));
  const { data: minerals } = useLoad(() => api('/minerals'));
  const { data: warehouses } = useLoad(() => api('/warehouses'));
  const { data: orders } = useLoad(() => api('/orders'));

  const overdueCount = (samples || []).filter((s) => s.overdue).length;
  const owners = [...new Map((samples || []).filter((s) => s.created_by).map((s) => [s.created_by, personName(s.created_by_name)])).entries()];

  return (
    <>
      <PageHeader
        title="Samples"
        sub="Sample program — trial quantities to prospects; ≤ 50 lb standard grades auto-approve"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)} disabled={!customers || !minerals}>
            New sample
          </button>
        }
      />
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner" style={{ background: 'var(--ok-bg)', color: 'var(--ok-ink)', border: '1px solid #bfe3cf' }}>{notice}</div>}

      <div className="filters-row">
        <SelectInput value={status} onChange={setStatus} placeholder="All statuses"
          options={['requested', 'approved', 'pulled', 'shipped', 'closed', 'rejected'].map((s) => ({ value: s, label: s }))} />
        <SelectInput value={mineralId} onChange={setMineralId} placeholder="All products"
          options={(minerals || []).map((m) => ({ value: m.id, label: m.name }))} />
        <SelectInput value={segment} onChange={setSegment} placeholder="All segments"
          options={Object.entries(SEGMENT_LABELS).map(([value, label]) => ({ value, label }))} />
        <SelectInput value={owner} onChange={setOwner} placeholder="All owners"
          options={owners.map(([value, label]) => ({ value, label }))} />
        <button className={`btn ${overdueOnly ? 'primary' : ''}`} onClick={() => setOverdueOnly((v) => !v)}>
          Overdue{!overdueOnly && overdueCount > 0 ? ` (${overdueCount})` : ''}
        </button>
        <SearchBox value={q} onChange={setQ} placeholder="Sample # or account…" />
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Sample #</th><th>Requested</th><th>Account</th><th>Product</th><th>Segment</th>
              <th className="num">Qty (lb)</th><th>Owner</th><th>Next follow-up</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(samples || []).map((s) => (
              <tr key={s.id} className={`clickable ${s.overdue || s.stale ? 'row-overdue' : ''}`} onClick={() => setOpenId(s.id)}>
                <td className="strong nowrap"><span className="id">{s.sample_no}</span></td>
                <td className="dim nowrap">{fmtDate(s.created_at)}</td>
                <td>{s.customer_name}</td>
                <td className="dim">{s.mineral_name}</td>
                <td className="dim">{SEGMENT_LABELS[s.segment] || s.segment}</td>
                <td className="num strong">{s.quantity_lb}</td>
                <td className="dim">{personName(s.created_by_name) || '—'}</td>
                <td className="dim nowrap">{s.status === 'shipped' && s.next_followup_at ? fmtDate(s.next_followup_at) : '—'}</td>
                <td>
                  <StatusBadge status={s.status} /> <OverdueBadges sample={s} />
                </td>
              </tr>
            ))}
            {samples && samples.length === 0 && (
              <tr><td colSpan={9}><EmptyState>No samples{overdueOnly ? ' overdue' : ''} — the program starts with a request.</EmptyState></td></tr>
            )}
          </tbody>
        </table>
      </div>

      {creating && customers && minerals && (
        <SampleForm
          customers={customers} minerals={minerals} meta={meta}
          onClose={closeCreate}
          onSaved={(saved) => {
            closeCreate();
            setNotice(saved.status === 'approved'
              ? `${saved.sample_no} auto-approved (≤ ${meta?.auto_approve_max_lb ?? 50} lb, standard grade) — ready to pull.`
              : `${saved.sample_no} submitted — waiting for a manager's approval.`);
            reload();
          }}
        />
      )}
      {openId && (
        <SampleDetail id={openId} meta={meta} warehouses={warehouses} orders={orders}
          onClose={closeOpen} onChanged={reload} />
      )}
    </>
  );
}
