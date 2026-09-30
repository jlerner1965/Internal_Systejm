// The document register — and the assets vault.
//
// Every AragoCor document in one place: the ones this system generated, and the
// ones it did not (lab COAs, the OMRI listing, signed contracts) filed
// alongside them, so there is one place to look rather than two.
//
// Documents are voided, never deleted. There is no delete action here because
// there is no delete route: the register is the audit trail.
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, Modal, Field, SelectInput, SearchBox,
  StatusBadge, Badge, EmptyState, Icon,
 useUrlSearch, useOpenParam,
} from '../components/ui.jsx';
import { Collaboration } from '../components/hub.jsx';
import EmailDocument from '../components/EmailDocument.jsx';
import { fmtDate, todayISO, personName } from '../format.js';
import { prepareFile, toBase64 } from '../components/Attachments.jsx';
import { DeleteRecord } from '../components/DeleteRecord.jsx';

// The builder pulls in @react-pdf/renderer; keep it out of the main bundle.
const QuoteBuilder = lazy(() => import('../components/QuoteBuilder.jsx'));
const TdsBuilder = lazy(() => import('../components/TdsBuilder.jsx'));

const TYPE_LABELS = {
  invoice: 'Invoice',
  quote: 'Quote',
  purchase_order: 'Purchase order',
  sample_dispatch: 'Sample dispatch',
  tds: 'Technical data sheet',
  presentation: 'Presentation',
  letter: 'Letter / memo',
  uploaded: 'Uploaded file',
};
const STATUS_OPTIONS = [
  { value: 'draft', label: 'Draft' },
  { value: 'pending_approval', label: 'Awaiting approval' },
  { value: 'issued', label: 'Issued' },
  { value: 'void', label: 'Void' },
];

const fmtKB = (n) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : '—');

/* -------------------------------------------------------------- the vault */

function UploadFile({ customers, onClose, onSaved }) {
  const [title, setTitle] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!file) return setError('Choose a file');
    setBusy(true);
    setError(null);
    try {
      // Same preparation the attachments use: PDFs pass through, photos are
      // downscaled in the browser to fit the server cap.
      const prepared = await prepareFile(file);
      const ext = prepared.mime === 'application/pdf' ? 'pdf'
        : prepared.mime === 'image/png' ? 'png'
        : prepared.mime === 'image/webp' ? 'webp' : 'jpg';
      await api('/documents/upload', {
        method: 'POST',
        body: {
          title: title.trim() || prepared.filename,
          file_base64: await toBase64(prepared.blob),
          file_format: ext,
          ...(customerId ? { linked_type: 'customer', linked_id: Number(customerId) } : {}),
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add a file to Documents"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={busy || !file}>
            {busy ? 'Uploading…' : 'Add to Documents'}
          </button>
        </>
      }
    >
      {error && <div className="banner error">{error}</div>}
      <p className="muted small">
        For documents this system did not generate — a lab COA, the OMRI listing, a signed
        contract. It is filed in Documents like any other document, but carries no document
        number, because the numbering belongs to documents AragoCor produced.
      </p>
      <Field label="Title" hint="How someone will look for it later">
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)}
          placeholder={file ? file.name : 'OMRI listing 2026'} autoFocus />
      </Field>
      <Field label="Customer" hint="Optional — files it under that account as well">
        <SelectInput value={customerId} onChange={setCustomerId} placeholder="Not customer-specific"
          options={(customers || []).map((c) => ({ value: c.id, label: c.name }))} />
      </Field>
      <Field label="File" hint="PDF, or a photo/scan (downscaled in the browser)">
        <input className="input" type="file" accept="application/pdf,image/*"
          onChange={(e) => setFile(e.target.files?.[0] || null)} />
      </Field>
    </Modal>
  );
}

/* ------------------------------------------------------------- row actions */

function VoidDialog({ doc, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/documents/${doc.id}/void`, { method: 'POST', body: { reason } });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Void ${doc.doc_number || doc.title}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn danger" onClick={submit} disabled={busy || !reason.trim()}>
            {busy ? 'Voiding…' : 'Void document'}
          </button>
        </>
      }
    >
      {error && <div className="banner error">{error}</div>}
      <p className="muted small">
        The document stays in Documents and keeps its number — voiding marks it withdrawn, it
        does not remove it. The reason is part of the audit trail.
      </p>
      <Field label="Reason" hint="Required">
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
          placeholder="Superseded by a corrected invoice" />
      </Field>
    </Modal>
  );
}

function ConvertDialog({ doc, onClose, onDone }) {
  const [issueDate, setIssueDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api(`/documents/${doc.id}/convert`, {
        method: 'POST', body: { issue_date: issueDate, due_date: dueDate || null },
      }));
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Convert ${doc.doc_number || 'quotation'} to an invoice`}
      onClose={onClose}
      footer={
        result
          ? <button className="btn primary" onClick={onClose}>Done</button>
          : <>
              <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="btn primary" onClick={submit} disabled={busy}>
                {busy ? 'Converting…' : 'Create invoice'}
              </button>
            </>
      }
    >
      {error && <div className="banner error">{error}</div>}
      {result ? (
        <>
          <p>
            Invoice <strong>{result.invoice_number}</strong> raised, carrying the quoted lines.
          </p>
          <p className="muted small">
            Its document is drafted and goes through the ordinary approval path — it takes the
            invoice number when issued. The quotation stays in Documents, linked to it.
          </p>
        </>
      ) : (
        <>
          <p className="muted small">
            This raises a real invoice with its own number from the Sales module and carries the
            quoted line items across. The quotation is left as it is — it was sent to a customer,
            and Documents is the audit trail.
          </p>
          <div className="form-grid">
            <Field label="Invoice date">
              <input className="input" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </Field>
            <Field label="Due date" hint="Optional">
              <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          </div>
        </>
      )}
    </Modal>
  );
}

export function DocumentDetail({ id, onClose, onChanged }) {
  const { user, can } = useAuth();
  const { data, error, reload } = useLoad(() => api(`/documents/${id}`), [id]);
  // The vault's history: every version held, newest first.
  const { data: files } = useLoad(() => api(`/documents/${id}/files`), [id]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [emailing, setEmailing] = useState(false);

  if (error) return <Modal title="Document" onClose={onClose}><div className="banner error">{error}</div></Modal>;
  if (!data) return <Modal title="Document" onClose={onClose}><p className="muted">Loading…</p></Modal>;
  // In place of the detail, not over it: one window, one Escape.
  if (emailing) return <EmailDocument doc={data} onClose={() => setEmailing(false)} onSent={() => onChanged?.()} />;

  // An approver has to be able to act from the register — it is where they will
  // find the document, not in the modal whoever drafted it happened to have open.
  const awaitingMyVote = data.status === 'pending_approval'
    && can('manager')
    && user.id !== data.created_by
    && !data.approvals.some((a) => a.approver === user.full_name);

  const decide = async (decision) => {
    setBusy(decision);
    setActionError(null);
    try {
      await api(`/documents/${data.id}/${decision}`, {
        method: 'POST',
        body: decision === 'reject' ? { comment } : {},
      });
      reload();
      onChanged?.();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      title={data.doc_number || data.title}
      onClose={onClose}
      size="lg"
      footer={
        <>
          {can('manager') && data.status === 'issued' && data.file_key && ['quote', 'invoice', 'tds'].includes(data.doc_type) && (
            <button className="btn" onClick={() => setEmailing(true)} title="Send it to the customer, from you, with the file attached">Email to customer</button>
          )}
          {data.file_key && (
            <a className="btn" href={`/api/documents/${data.id}/file?download=1`} download>Download</a>
          )}
          <button className="btn" onClick={onClose}>Close</button>
        </>
      }
    >
      <div className="doc-meta">
        <div><span className="muted">Type</span><strong>{TYPE_LABELS[data.doc_type] || data.doc_type}</strong></div>
        <div><span className="muted">Status</span><StatusBadge status={data.status} /></div>
        <div><span className="muted">Brand version</span><strong>v{data.brand_version}</strong></div>
        <div><span className="muted">Created by</span><strong>{personName(data.created_by_name)}</strong></div>
        <div><span className="muted">Size</span><strong>{fmtKB(data.file_size)}</strong></div>
      </div>

      <p className="muted small" style={{ marginTop: 10 }}>{data.title}</p>

      {(data.source_document_number || data.converted_to_number) && (
        <p className="muted small">
          {data.source_document_number && <>Converted from quotation <strong>{data.source_document_number}</strong>. </>}
          {data.converted_to_number && <>Accepted and invoiced as <strong>{data.converted_to_number}</strong>.</>}
        </p>
      )}

      {data.status === 'void' && (
        <div className="banner error" style={{ marginTop: 10 }}>
          Voided{data.voided_by_name ? ` by ${personName(data.voided_by_name)}` : ''} — {data.void_reason}
        </div>
      )}

      {(data.approvals?.length > 0 || data.status === 'pending_approval') && (
        <>
          <div className="section-label">Approvals</div>
          {actionError && <div className="banner error">{actionError}</div>}
          {data.requirement?.count > 0 && (
            <p className="muted small">
              {`Needs ${data.requirement?.count} approval${data.requirement?.count === 1 ? '' : 's'}`
                + `${data.requirement?.minAdmin ? `, at least ${data.requirement.minAdmin} from an executive` : ''}`
                + `. ${data.approvedCount} recorded.`}
            </p>
          )}
          {data.approvals.length > 0 && (
          <table className="table">
            <thead><tr><th>Approver</th><th>Decision</th><th>Comment</th><th>When</th></tr></thead>
            <tbody>
              {data.approvals.map((a, i) => (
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
            <>
              <Field label="Comment (required to reject)">
                <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
              </Field>
              <div className="doc-actions">
                <button className="btn primary" disabled={busy} onClick={() => decide('approve')}>
                  {busy === 'approve' ? 'Approving…' : 'Approve'}
                </button>
                <button className="btn danger" disabled={busy || !comment.trim()} onClick={() => decide('reject')}>
                  Reject
                </button>
              </div>
            </>
          )}
        </>
      )}

      {files?.length > 0 && (
        <>
          <div className="section-label">Versions</div>
          <p className="muted small">
            Every version is kept. A reissue keeps the document number — the number a customer
            already has does not change — and the superseded file stays downloadable.
          </p>
          <table className="table">
            <thead>
              <tr><th>Version</th><th>File</th><th className="num">Size</th><th>Note</th><th>By</th><th>When</th><th /></tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.id}>
                  <td className="strong">
                    v{f.version}{f.version === files[0].version && <> <Badge kind="ok">current</Badge></>}
                  </td>
                  <td className="dim">{f.filename}</td>
                  <td className="num dim">{fmtKB(f.size)}</td>
                  <td>{f.note || <span className="muted">—</span>}</td>
                  <td>{personName(f.uploaded_by_name) || <span className="muted">—</span>}</td>
                  <td className="dim nowrap">{fmtDate(f.uploaded_at)}</td>
                  <td className="row-actions">
                    <a className="btn small" href={`/api/documents/${data.id}/file?version=${f.version}&download=1`} download
                      title={`Download version ${f.version}`}>
                      <Icon name="download" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {data.file_key && (
        <>
          <div className="section-label">Document</div>
          <iframe title="Document" src={`/api/documents/${data.id}/file`} className="doc-preview" />
        </>
      )}
      <Collaboration entityType="document" entityId={data.id} />
    </Modal>
  );
}

/* ---------------------------------------------------------------- the page */

export default function Documents() {
  const { can } = useAuth();
  // The dashboard links here filtered (?status=pending_approval), and its
  // "File a document" opens the upload straight away (?new=file).
  const [searchParams, setSearchParams] = useSearchParams();
  const [filters, setFilters] = useState({
    type: '', status: searchParams.get('status') || '', customer_id: '', from: '', to: '',
  });
  const [q, setQ] = useUrlSearch(searchParams);
  const [openId, setOpenId, closeOpen] = useOpenParam(searchParams, setSearchParams);
  const [voiding, setVoiding] = useState(null);
  const [uploading, setUploading] = useState(searchParams.get('new') === 'file');

  const closeUpload = () => {
    setUploading(false);
    if (searchParams.has('new')) {
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  };
  const [quoting, setQuoting] = useState(false);   // false | true (new) | id (reopen)
  const [converting, setConverting] = useState(null);
  const [sheeting, setSheeting] = useState(false); // false | true (new) | id (reopen)

  const query = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    if (q.trim()) p.set('q', q.trim());
    const s = p.toString();
    return s ? `?${s}` : '';
  }, [filters, q]);

  const { data, error, reload } = useLoad(() => api(`/documents${query}`), [query]);
  const { data: customers } = useLoad(() => api('/customers'), []);
  const set = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  const anyFilter = Object.values(filters).some(Boolean) || q.trim();

  return (
    <>
      <PageHeader
        title="Documents"
        sub={<>The company’s numbered business papers (quotes, invoices, purchase orders, data sheets, sample dispatch notes and filed papers such as COAs), each with the record it came from. Reusable files like logos, brochures and the website’s files are in <Link to="/assets">Assets</Link>.</>}
        actions={
          <>
            <button className="btn" onClick={() => setUploading(true)} disabled={!customers}>Add a file</button>
            {can('manager') && <button className="btn primary" onClick={() => setSheeting(true)}>New data sheet</button>}
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}

      <div className="card pad filters">
        <SearchBox value={q} onChange={setQ} placeholder="Number, title or customer…" />
        <SelectInput value={filters.type} onChange={(v) => set('type', v)} placeholder="All types"
          options={Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }))} />
        <SelectInput value={filters.status} onChange={(v) => set('status', v)} placeholder="All statuses"
          options={STATUS_OPTIONS} />
        <SelectInput value={filters.customer_id} onChange={(v) => set('customer_id', v)} placeholder="All customers"
          options={(customers || []).map((c) => ({ value: c.id, label: c.name }))} />
        <input className="input" type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} title="Issued from" />
        <input className="input" type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} title="Issued to" />
        {anyFilter && (
          <button className="btn" onClick={() => {
            setFilters({ type: '', status: '', customer_id: '', from: '', to: '' });
            setQ('');
            setSearchParams({}, { replace: true });
          }}>
            Clear
          </button>
        )}
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Number</th><th>Type</th><th>Title</th><th>Customer</th><th>Source</th>
              <th>Issued</th><th className="num">Size</th><th>Status</th><th />
            </tr>
          </thead>
          <tbody>
            {(data || []).map((d) => (
              <tr key={d.id} className={`clickable${d.status === 'void' ? ' voided' : ''}`} onClick={() => setOpenId(d.id)}>
                <td className="strong nowrap">
                  {d.doc_number ? <span className="id">{d.doc_number}</span> : <span className="muted">—</span>}
                  {d.revision_count > 0 && <> <Badge kind="muted">rev {d.revision_count + 1}</Badge></>}
                  {d.converted_to_number && <> <Badge kind="ok">invoiced</Badge></>}
                </td>
                <td className="dim">{TYPE_LABELS[d.doc_type] || d.doc_type}</td>
                <td>{d.title}</td>
                <td>{d.customer || <span className="muted">—</span>}</td>
                <td className="dim">{d.source || <span className="muted">—</span>}</td>
                <td className="dim nowrap">{d.issued_at ? fmtDate(d.issued_at) : <span className="muted">—</span>}</td>
                <td className="num dim">{fmtKB(d.file_size)}</td>
                <td><StatusBadge status={d.status} /></td>
                <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                  {d.file_key && (
                    <a className="btn small" href={`/api/documents/${d.id}/file?download=1`} download title="Download">
                      <Icon name="download" />
                    </a>
                  )}
                  {d.doc_type === 'tds' && d.status !== 'void' && (
                    <button className="btn small" onClick={() => setSheeting(d.id)} title="Open the data sheet">
                      Open
                    </button>
                  )}
                  {d.doc_type === 'quote' && d.status !== 'issued' && d.status !== 'void' && (
                    <button className="btn small" onClick={() => setQuoting(d.id)} title="Open the quotation to preview and issue it">
                      Open
                    </button>
                  )}

                  {can('manager') && d.status === 'issued' && !(d.doc_type === 'invoice' && d.linked_type === 'invoice') && (
                    <button className="btn small danger" onClick={() => setVoiding(d)} title="Void — reason required">Void</button>
                  )}
                  {can('admin') && (
                    <DeleteRecord
                      small path={`/documents/${d.id}`} label={d.doc_number || `“${d.title}”`}
                      what={`The document, whatever its status (${d.status.replace('_', ' ')}), from the register, with its approvals and emails. Its files stay in storage; a copy of where they are is kept.${d.doc_type === 'invoice' ? ' The invoice itself stays on Invoices.' : ''}`}
                      onDeleted={reload}
                    />
                  )}
                </td>
              </tr>
            ))}
            {data && data.length === 0 && (
              <tr><td colSpan={9}>
                <EmptyState>
                  {anyFilter ? 'No documents match those filters.' : 'No documents yet — generate one from an invoice, or add a file.'}
                </EmptyState>
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {openId && <DocumentDetail id={openId} onClose={closeOpen} onChanged={reload} />}
      {voiding && <VoidDialog doc={voiding} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); reload(); }} />}
      {uploading && (
        <UploadFile customers={customers} onClose={closeUpload}
          onSaved={() => { closeUpload(); reload(); }} />
      )}
      {converting && (
        <ConvertDialog doc={converting} onClose={() => { setConverting(null); reload(); }} onDone={reload} />
      )}
      {sheeting && (
        <Suspense fallback={null}>
          <TdsBuilder
            documentId={sheeting === true ? undefined : sheeting}
            onClose={() => { setSheeting(false); reload(); }}
            onIssued={reload}
          />
        </Suspense>
      )}
      {quoting && (
        <Suspense fallback={null}>
          <QuoteBuilder
            documentId={quoting === true ? undefined : quoting}
            onClose={() => { setQuoting(false); reload(); }}
            onIssued={reload}
          />
        </Suspense>
      )}
    </>
  );
}
