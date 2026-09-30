// "Generate invoice" — the document side of a Sales invoice.
//
// The flow the spec describes (§6): pick the record, pull the linked data and
// the active brand, preview in-app, route through approval where the tier
// needs it, then issue — which stores the PDF and writes the register row.
//
// The document carries the invoice's own number. Sales minted it when the
// invoice was raised and the customer has seen it; the register does not mint a
// second identifier for the same invoice.
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Modal, Field, Badge, StatusBadge } from './ui.jsx';
import { fmtMoney, fmtDate, personName } from '../format.js';
import { renderToPreviewUrl, renderToBase64 } from '../documents/render.js';
import Invoice, { paymentGaps } from '../documents/templates/Invoice.tsx';

const TIER_TEXT = (req) => {
  if (!req || req.count === 0) return '';
  const admins = req.minAdmin ? `, at least ${req.minAdmin} from an executive` : '';
  return `Needs ${req.count} approval${req.count === 1 ? '' : 's'}${admins}.`;
};

export default function InvoiceDocument({ invoice, onClose, onChanged }) {
  const { user } = useAuth();
  const [data, setData] = useState(null);      // InvoiceData for the template
  const [doc, setDoc] = useState(null);        // the register row, once created
  // The brand this document renders under: its pinned version once issued, the
  // active one while it is still a draft. A reissue must reproduce the
  // letterhead of its own date, not today's.
  const [brand, setBrand] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [busy, setBusy] = useState('loading');
  const [error, setError] = useState(null);
  const [reason, setReason] = useState('');

  const canApprove = user.role === 'manager' || user.role === 'admin';

  // Pull the Sales mapping and any document already registered for this invoice.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [mapped, existing] = await Promise.all([
          api(`/documents/invoice-data/${invoice.id}`),
          api(`/documents?linked_type=invoice&linked_id=${invoice.id}&type=invoice`),
        ]);
        if (cancelled) return;
        setData(mapped);
        // The newest generated invoice document that is not void. A file someone
        // filed against the invoice is never the invoice (WP-2).
        const live = existing.filter((d) => d.doc_type === 'invoice' && d.status !== 'void').sort((a, b) => b.id - a.id)[0];
        const full = live ? await api(`/documents/${live.id}`) : null;
        if (cancelled) return;
        if (full) setDoc(full);
        setBrand(await api(`/documents/brand${full ? `?version=${full.brand_version}` : ''}`));
        setBusy(null);
      } catch (err) {
        if (!cancelled) { setError(err.message); setBusy(null); }
      }
    })();
    return () => { cancelled = true; };
  }, [invoice.id]);

  const element = useMemo(
    () => (data && brand ? <Invoice data={data} brand={brand} /> : null),
    [data, brand]
  );

  // Build the preview once the data is in. The object URL is revoked on the way
  // out so a long session doesn't accumulate blobs.
  useEffect(() => {
    if (!element) return undefined;
    let url = null;
    let cancelled = false;
    (async () => {
      try {
        url = await renderToPreviewUrl(element);
        if (cancelled) { URL.revokeObjectURL(url); return; }
        setPreviewUrl(url);
      } catch (err) {
        if (!cancelled) setError(`Could not render the preview: ${err.message}`);
      }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [element]);

  const act = async (label, fn) => {
    setBusy(label);
    setError(null);
    try {
      const next = await fn();
      if (next) setDoc(next);
      onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const createDraft = () => act('draft', async () => {
    const created = await api('/documents', {
      method: 'POST',
      body: {
        doc_type: 'invoice',
        title: `Invoice ${data.docNumber} — ${data.customer.name}`,
        linked_type: 'invoice',
        linked_id: invoice.id,
        site_code: data.siteCode || null,
        amount: data.total,
      },
    });
    // The draft pinned a version; render against exactly that one from here on.
    setBrand(await api(`/documents/brand?version=${created.brand_version}`));
    return created;
  });

  const submit = () => act('submit', () => api(`/documents/${doc.id}/submit`, { method: 'POST' }));
  const approve = () => act('approve', () => api(`/documents/${doc.id}/approve`, { method: 'POST', body: {} }));
  const reject = () => act('reject', () => api(`/documents/${doc.id}/reject`, { method: 'POST', body: { comment: reason } }));

  // Issue renders the PDF fresh from the same element the user has been looking
  // at, so what is stored is what was previewed.
  const issue = () => act('issue', async () => {
    const { base64 } = await renderToBase64(element);
    return api(`/documents/${doc.id}/issue`, { method: 'POST', body: { file_base64: base64, file_format: 'pdf' } });
  });


  // "How to pay" prints from Settings → Brand; until the bank details are in,
  // the preview shows placeholders and the server refuses to issue.
  const gaps = data ? paymentGaps(data) : [];
  const req = doc?.requirement;
  const isCreator = doc && user.id === doc.created_by;
  const awaitingMyVote = doc?.status === 'pending_approval' && canApprove && !isCreator
    && !doc.approvals.some((a) => a.approver === user.full_name);

  return (
    <Modal
      title={`Invoice document — ${invoice.invoice_number}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          {doc?.status === 'issued' && (
            <a className="btn" href={`/api/documents/${doc.id}/file?download=1`} download>Download PDF</a>
          )}
          <button className="btn" onClick={onClose}>Close</button>
        </>
      }
    >
      {error && <div className="banner error">{error}</div>}
      {data && !['issued', 'void'].includes(doc?.status) && !(data.customer.address || []).length && (
        <div className="banner warn">
          “Bill to” will show only the company’s name, contact and location: it has no billing address. Add it on the company
          (Leads &amp; customers → the company → Edit…) before issuing — an issued invoice keeps what it was issued with.
        </div>
      )}
      {gaps.length > 0 && (
        <div className="banner error">
          This invoice cannot be issued yet: fill in the payment details on Settings → Brand (missing: {gaps.join(', ')}).
          The preview shows placeholders where they go.
        </div>
      )}

      <div className="doc-meta">
        <div>
          <span className="muted">Document number</span>
          <strong>{data?.docNumber || invoice.invoice_number}</strong>
          <span className="muted small"> — the invoice's own number, not a second one</span>
        </div>
        <div>
          <span className="muted">Total</span>
          <strong>{data ? fmtMoney(data.total) : '—'}</strong>
        </div>
        <div>
          <span className="muted">Status</span>
          {doc ? <StatusBadge status={doc.status} /> : <Badge kind="muted">Not generated</Badge>}
        </div>
        <div>
          <span className="muted">Brand version</span>
          <strong>v{doc ? doc.brand_version : (brand?.version ?? '—')}</strong>
        </div>
      </div>

      {/* Preview — what will be stored, rendered in this tab. */}
      <div className="section-label">Preview</div>
      {previewUrl
        ? <iframe title="Invoice preview" src={previewUrl} className="doc-preview" />
        : <div className="muted" style={{ padding: 24 }}>Rendering the preview…</div>}

      {/* Approval — only where the amount needs one */}
      {TIER_TEXT(req) && <div className="section-label">Approval</div>}
      {TIER_TEXT(req) && <p className="muted small">{TIER_TEXT(req)}</p>}

      {doc?.approvals?.length > 0 && (
        <table className="table">
          <thead><tr><th>Approver</th><th>Decision</th><th>Comment</th><th>When</th></tr></thead>
          <tbody>
            {doc.approvals.map((a, i) => (
              <tr key={i}>
                <td>{personName(a.approver)} <span className="muted small">({a.approver_role})</span></td>
                <td><StatusBadge status={a.decision} /></td>
                <td>{a.comment || <span className="muted">—</span>}</td>
                <td className="nowrap">{fmtDate(a.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {(doc?.status === 'pending_approval' || doc?.status === 'issued') && req?.count > 0 && (
        <p className="muted small">
          {doc.approvedCount} of {req?.count || 0} approvals recorded
          {req?.minAdmin ? ` · ${doc.adminApprovedCount} of ${req.minAdmin} executive` : ''}
        </p>
      )}

      {awaitingMyVote && (
        <Field label="Comment (required to reject)">
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}

      <div className="doc-actions">
        {!doc && (
          <button className="btn primary" disabled={!data || busy} onClick={createDraft}>
            {busy === 'draft' ? 'Generating…' : 'Generate document'}
          </button>
        )}
        {doc?.status === 'draft' && req?.count > 0 && (
          <button className="btn primary" disabled={busy} onClick={submit}>
            {busy === 'submit' ? 'Submitting…' : 'Submit for approval'}
          </button>
        )}
        {doc?.status === 'draft' && req?.count === 0 && canApprove && (
          <button className="btn primary" disabled={busy || gaps.length > 0} onClick={issue} title={gaps.length ? 'Fill in the payment details on Settings → Brand first' : undefined}>
            {busy === 'issue' ? 'Issuing…' : 'Issue invoice'}
          </button>
        )}
        {awaitingMyVote && (
          <>
            <button className="btn primary" disabled={busy} onClick={approve}>Approve</button>
            <button className="btn danger" disabled={busy || !reason.trim()} onClick={reject}>Reject</button>
          </>
        )}
        {doc?.status === 'pending_approval' && doc.satisfied && canApprove && (
          <button className="btn primary" disabled={busy || gaps.length > 0} onClick={issue} title={gaps.length ? 'Fill in the payment details on Settings → Brand first' : undefined}>
            {busy === 'issue' ? 'Issuing…' : 'Issue invoice'}
          </button>
        )}
        {!canApprove && ((doc?.status === 'draft' && req?.count === 0) || (doc?.status === 'pending_approval' && doc.satisfied)) && (
          <span className="muted small">Ready to issue — a manager issues it.</span>
        )}
        {doc?.status === 'issued' && (
          <span className="muted small">To withdraw this invoice, void it on Invoices; its document is voided with it.</span>
        )}
      </div>

      {doc?.status === 'void' && (
        <p className="muted small">
          Voided{doc.voided_by_name ? ` by ${personName(doc.voided_by_name)}` : ''} — {doc.void_reason}.
          Documents keeps it; documents are voided, never deleted.
        </p>
      )}
    </Modal>
  );
}
