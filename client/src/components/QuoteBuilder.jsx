// Building and issuing a quote.
//
// A quote has no Sales record behind it — it commits to nothing and bills
// nobody — so the lines are composed here and stored on the document itself.
// That is what makes "convert to invoice" possible later: the line items are
// read back from the document, not scraped out of a PDF.
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Modal, Field, SelectInput, StatusBadge, Badge, num } from './ui.jsx';
import { fmtMoney, fmtDate, todayISO, personName } from '../format.js';
import { renderToPreviewUrl, renderToBase64 } from '../documents/render.js';
import { unitsOf } from '../units.js';
import Quote from '../documents/templates/Quote.tsx';

const emptyLine = () => ({ description: '', mineral_id: '', quantity: '', unit_price: '' });

const plusDays = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Composes a new quotation, or reopens one already registered.
 *
 * Reopening matters: a quote that has been saved and approved still has to be
 * issued, and issuing means rendering the PDF — which happens here, from the
 * payload stored on the document. Without this the only way to issue would be
 * the modal whoever drafted it happened to still have open.
 */
export default function QuoteBuilder({ documentId, onClose, onIssued }) {
  const { user } = useAuth();
  const [form, setForm] = useState({
    customer_id: '', issueDate: todayISO(), validityDays: '30',
    terms: 'Net 30 from invoice date', leadTime: '', incoterms: '', reference: '',
    freight: '', notes: '', site_code: 'CA-STK-01',
  });
  const [lines, setLines] = useState([emptyLine()]);
  const [doc, setDoc] = useState(null);
  const [stored, setStored] = useState(null); // the payload of a reopened quote
  const [brand, setBrand] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [reason, setReason] = useState('');

  const { customers, minerals } = useLoadLists(setError);
  const canApprove = user.role === 'manager' || user.role === 'admin';

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setLine = (i, k, v) => setLines((l) => l.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (documentId) {
          const d = await api(`/documents/${documentId}`);
          if (cancelled) return;
          setDoc(d);
          setStored(d.payload);
          // Render against the version it was generated under, not today's.
          setBrand(await api(`/documents/brand?version=${d.brand_version}`));
        } else {
          const b = await api('/documents/brand');
          if (cancelled) return;
          setBrand(b);
          // The default payment terms are a brand setting (Settings → Brand).
          if (b.payment?.terms) setForm((f) => ({ ...f, terms: b.payment.terms }));
        }
      } catch (e) {
        if (!cancelled) setError(e.message);
      }
    })();
    return () => { cancelled = true; };
  }, [documentId]);

  const customer = (customers || []).find((c) => String(c.id) === String(form.customer_id));

  // The payload is the document's content — the same shape the template reads
  // and the same shape conversion reads back.
  const payload = useMemo(() => {
    // A registered quote is fixed: its content is the record, so it renders
    // from what was stored rather than from the form behind it.
    if (stored) return { ...stored, docNumber: doc?.doc_number || stored.docNumber };
    const unit = unitsOf(brand); // bulk product is priced per ton; which ton is a brand setting
    const priced = lines
      .filter((l) => l.description.trim() && Number(l.quantity) > 0)
      .map((l) => {
        const m = (minerals || []).find((x) => String(x.id) === String(l.mineral_id));
        const quantity = Number(l.quantity);
        const unitPrice = Number(l.unit_price) || 0;
        return {
          description: l.description.trim(),
          grade: m?.code,
          mineralId: m ? m.id : null,
          quantity,
          unit: m?.unit === 't' ? unit.label : (m?.unit || 'units'),
          unitPrice,
          amount: Math.round(quantity * unitPrice * 100) / 100,
        };
      });
    const subtotal = Math.round(priced.reduce((a, l) => a + l.amount, 0) * 100) / 100;
    const billTo = String(customer?.address || '').split('\n').map((x) => x.trim()).filter(Boolean);
    const freight = form.freight === '' ? undefined : Number(form.freight);
    const total = Math.round((subtotal + (freight || 0)) * 100) / 100;
    return {
      customerId: customer ? customer.id : null,
      docNumber: doc?.doc_number || `QTE-${form.issueDate.slice(0, 4)}-DRAFT`,
      issueDate: form.issueDate,
      validUntil: plusDays(form.issueDate, Number(form.validityDays) || 30),
      terms: form.terms,
      leadTime: form.leadTime || undefined,
      incoterms: form.incoterms || undefined,
      reference: form.reference || undefined,
      siteCode: form.site_code || undefined,
      // The billing address is the whole block, country included (WP-10);
      // the company's free-text location prints only when there is none.
      customer: {
        name: customer?.name || 'Customer',
        attention: customer?.contact_name || undefined,
        address: billTo,
        country: billTo.length ? undefined : customer?.country || undefined,
      },
      lines: priced,
      subtotal,
      freight,
      total,
      currency: 'USD',
      unitNote: priced.some((l) => l.unit === unit.label) ? unit.note : undefined,
      notes: form.notes || undefined,
    };
  }, [form, lines, customer, minerals, doc, stored, brand]);

  // A new quote is ready once a customer and a priced line are in the form; a
  // reopened one is ready as soon as its stored content and brand have loaded.
  const ready = !!brand && payload.lines.length > 0 && (!!stored || !!customer);

  // Preview updates as the quote is composed; it is the document, not a mockup.
  const element = useMemo(
    () => (ready ? <Quote data={payload} brand={brand} /> : null),
    [ready, payload, brand]
  );
  useEffect(() => {
    if (!element) return undefined;
    let url = null, cancelled = false;
    (async () => {
      try {
        url = await renderToPreviewUrl(element);
        if (cancelled) { URL.revokeObjectURL(url); return; }
        setPreviewUrl(url);
      } catch (err) { if (!cancelled) setError(`Could not render the preview: ${err.message}`); }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [element]);

  const act = async (label, fn) => {
    setBusy(label); setError(null);
    try { const next = await fn(); if (next) setDoc(next); onIssued?.(); }
    catch (err) { setError(err.message); }
    finally { setBusy(null); }
  };

  const createDraft = () => act('draft', async () => {
    const created = await api('/documents', {
      method: 'POST',
      body: {
        doc_type: 'quote',
        title: `Quotation — ${customer.name}`,
        linked_type: 'customer', linked_id: customer.id,
        site_code: form.site_code || null,
        amount: payload.total,
        payload,
      },
    });
    setBrand(await api(`/documents/brand?version=${created.brand_version}`));
    return created;
  });

  const submit = () => act('submit', () => api(`/documents/${doc.id}/submit`, { method: 'POST' }));
  const approve = () => act('approve', () => api(`/documents/${doc.id}/approve`, { method: 'POST', body: {} }));
  const reject = () => act('reject', () => api(`/documents/${doc.id}/reject`, { method: 'POST', body: { comment: reason } }));
  // The number first, then the file: the quotation that goes out has to carry
  // its real number, not the draft placeholder.
  const issue = () => act('issue', async () => {
    const numbered = await api(`/documents/${doc.id}/number`, { method: 'POST' });
    const { base64 } = await renderToBase64(<Quote data={{ ...payload, docNumber: numbered.doc_number }} brand={brand} />);
    return api(`/documents/${doc.id}/issue`, { method: 'POST', body: { file_base64: base64, file_format: 'pdf' } });
  });

  const req = doc?.requirement;
  const isCreator = doc && user.id === doc.created_by;
  const awaitingMyVote = doc?.status === 'pending_approval' && canApprove && !isCreator
    && !doc.approvals.some((a) => a.approver === user.full_name);

  // Exactly one thing to do next, wherever the quote has got to.
  const primaryAction =
    !doc ? (
      <button className="btn primary" disabled={!ready || busy} onClick={createDraft}>
        {busy === 'draft' ? 'Saving…' : 'Save quotation'}
      </button>
    ) : doc.status === 'draft' && doc.requirement?.count > 0 ? (
      <button className="btn primary" disabled={busy} onClick={submit}>
        {busy === 'submit' ? 'Submitting…' : 'Submit for approval'}
      </button>
    ) : (doc.status === 'draft' && doc.requirement?.count === 0)
      || (doc.status === 'pending_approval' && doc.satisfied) ? (
      canApprove ? (
        <button className="btn primary" disabled={busy} onClick={issue}>
          {busy === 'issue' ? 'Issuing…' : 'Issue quotation'}
        </button>
      ) : <span className="muted small">Ready to issue — a manager issues it.</span>
    ) : null;

  return (
    <Modal
      title={
        doc?.doc_number ? `Quotation ${doc.doc_number}`
          : doc ? 'Quotation — not yet issued'
          : 'New quotation'
      }
      onClose={onClose}
      size="lg"
      footer={
        <>
          {doc?.status === 'issued' && (
            <a className="btn" href={`/api/documents/${doc.id}/file?download=1`} download>Download PDF</a>
          )}
          <button className="btn" onClick={onClose}>Close</button>
          {primaryAction}
        </>
      }
    >
      {error && <div className="banner error">{error}</div>}

      {/* Once it is registered the content is fixed — the document is the record. */}
      {!doc && documentId ? (
        <p className="muted" style={{ padding: 12 }}>Loading the quotation…</p>
      ) : !doc ? (
        <>
          {customer && !String(customer.address || '').trim() && (
            <div className="banner warn">
              “Prepared for” will show only the company’s name, contact and location: it has no billing address. Add it on the
              company first (Leads &amp; customers → the company → Edit…) — a saved quote keeps what it was saved with.
            </div>
          )}
          <div className="form-grid">
            <Field label="Customer">
              <SelectInput value={form.customer_id} onChange={(v) => set('customer_id', v)} placeholder="Select customer…"
                options={(customers || []).map((c) => ({ value: c.id, label: c.name }))} />
            </Field>
            <Field label="Issue date">
              <input className="input" type="date" value={form.issueDate} onChange={(e) => set('issueDate', e.target.value)} />
            </Field>
            <Field label="Valid for (days)" hint={`Expires ${payload.validUntil}`}>
              <input className="input" type="number" min="1" value={form.validityDays} onChange={(e) => set('validityDays', e.target.value)} />
            </Field>
            <Field label="Payment terms"><input className="input" value={form.terms} onChange={(e) => set('terms', e.target.value)} /></Field>
            <Field label="Lead time" hint="Optional"><input className="input" value={form.leadTime} onChange={(e) => set('leadTime', e.target.value)} placeholder="6–8 weeks from acceptance" /></Field>
            <Field label="Delivery terms" hint="Optional"><input className="input" value={form.incoterms} onChange={(e) => set('incoterms', e.target.value)} placeholder="FOB Freeport, Bahamas" /></Field>
            <Field label="Their reference" hint="Optional"><input className="input" value={form.reference} onChange={(e) => set('reference', e.target.value)} /></Field>
            <Field label="Freight" hint="Optional"><input className="input" type="number" step="any" min="0" value={form.freight} onChange={(e) => set('freight', e.target.value)} /></Field>
          </div>

          <div className="section-label">Line items</div>
          <table className="line-items-table">
            <thead><tr><th style={{ width: '38%' }}>Description</th><th>Grade</th><th>Quantity</th><th>Unit price</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const amount = (Number(l.quantity) || 0) * (Number(l.unit_price) || 0);
                return (
                  <tr key={i}>
                    <td><input className="input" value={l.description} onChange={(e) => setLine(i, 'description', e.target.value)} /></td>
                    <td>
                      <SelectInput value={l.mineral_id} onChange={(v) => {
                        setLine(i, 'mineral_id', v);
                        const m = (minerals || []).find((x) => String(x.id) === String(v));
                        if (m && !l.description.trim()) setLine(i, 'description', m.name);
                        if (m && !l.unit_price) setLine(i, 'unit_price', String(m.price_per_unit));
                      }} placeholder="—" options={(minerals || []).map((m) => ({ value: m.id, label: m.code }))} />
                    </td>
                    <td><input className="input" type="number" step="any" min="0" value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} /></td>
                    <td><input className="input" type="number" step="any" min="0" value={l.unit_price} onChange={(e) => setLine(i, 'unit_price', e.target.value)} /></td>
                    <td className="num">{fmtMoney(amount)}</td>
                    <td className="row-actions">
                      {lines.length > 1 && (
                        <button className="btn small" onClick={() => setLines((ls) => ls.filter((_, x) => x !== i))}>Remove</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button className="btn small" onClick={() => setLines((l) => [...l, emptyLine()])}>Add line</button>

          <Field label="Notes" hint="Optional — appears as a callout on the quote">
            <input className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </>
      ) : (
        <>
        {!['issued', 'void'].includes(doc.status) && !(stored?.customer?.address || []).length && (
          <div className="banner warn">
            This quote was saved without the company’s billing address, so “Prepared for” shows only its name, contact and
            location. A saved quote keeps what it was saved with: to include the address, add it on the company and draft a new quote.
          </div>
        )}
        <div className="doc-meta">
          <div><span className="muted">Number</span><strong>{doc.doc_number || '— (allocated at issue)'}</strong></div>
          <div><span className="muted">Customer</span><strong>{payload.customer.name}</strong></div>
          <div><span className="muted">Valid until</span><strong>{payload.validUntil}</strong></div>
          <div><span className="muted">Total</span><strong>{fmtMoney(payload.total)}</strong></div>
          <div><span className="muted">Status</span><StatusBadge status={doc.status} /></div>
          <div><span className="muted">Brand version</span><strong>v{doc.brand_version}</strong></div>
        </div>
        </>
      )}

      <div className="section-label">Preview</div>
      {previewUrl
        ? <iframe title="Quotation preview" src={previewUrl} className="doc-preview" />
        : <div className="muted" style={{ padding: 24 }}>
            {ready ? 'Rendering the preview…' : 'Pick a customer and add a priced line to see the quotation.'}
          </div>}

      {doc && req?.count > 0 && (
        <>
          <div className="section-label">Approval</div>
          <p className="muted small">
            {`Needs ${req?.count} approval${req?.count === 1 ? '' : 's'}${req?.minAdmin ? `, at least ${req.minAdmin} from an executive` : ''}. ${doc.approvedCount} recorded.`}
          </p>
          {doc.approvals?.length > 0 && (
            <table className="table">
              <thead><tr><th>Approver</th><th>Decision</th><th>Comment</th><th>When</th></tr></thead>
              <tbody>
                {doc.approvals.map((a, i) => (
                  <tr key={i}>
                    <td>{personName(a.approver)} <span className="muted small">({a.approver_role})</span></td>
                    <td><StatusBadge status={a.decision} /></td>
                    <td>{a.comment || <span className="muted">—</span>}</td>
                    <td className="dim nowrap">{fmtDate(a.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {awaitingMyVote && (
            <Field label="Comment (required to reject)">
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
        </>
      )}

      {awaitingMyVote && (
        <div className="doc-actions">
          <button className="btn primary" disabled={busy} onClick={approve}>Approve</button>
          <button className="btn danger" disabled={busy || !reason.trim()} onClick={reject}>Reject</button>
        </div>
      )}
      {doc?.status === 'issued' && (
        <p className="muted small" style={{ marginTop: 12 }}>
          Issued. Convert it to an invoice from Documents when the customer accepts.
        </p>
      )}
    </Modal>
  );
}

// Customers and the mineral catalogue, loaded once for the builder.
function useLoadLists(setError) {
  const [customers, setCustomers] = useState(null);
  const [minerals, setMinerals] = useState(null);
  useEffect(() => {
    Promise.all([api('/customers'), api('/minerals')])
      .then(([c, m]) => { setCustomers(c); setMinerals(m); })
      .catch((e) => setError(e.message));
  }, []);
  return { customers, minerals };
}
