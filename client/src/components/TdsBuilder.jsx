// Building a technical data sheet.
//
// The form is generated from tds-format.ts — the same definition the renderer
// and the website resources library read — so the fields on this screen and the
// rows on the sheet cannot drift apart. Adding an analyte means editing that
// file, and the form, the PDF and the website all follow.
//
// Nothing here supplies a figure. A data sheet is a lab claim (spec §7), so
// every value is typed in by whoever holds the result, and anything left empty
// prints as "Not established" rather than as a blank a reader fills in.
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Modal, Field, SelectInput, StatusBadge, Badge } from './ui.jsx';
import { fmtDate, todayISO, personName } from '../format.js';
import { renderToPreviewUrl, renderToBase64 } from '../documents/render.js';
import TDS from '../documents/templates/TDS.tsx';
import {
  TDS_ANALYSIS, TDS_PHYSICAL, TDS_SIEVES, TDS_FORMAT_VERSION, COMPLIANCE_LABELS,
} from '../documents/tds-format.ts';

const COMPLIANCE_STATES = Object.entries(COMPLIANCE_LABELS).map(([value, label]) => ({ value, label }));

function ValueRows({ rows, values, onChange, disabled }) {
  return (
    <table className="line-items-table">
      <thead>
        <tr><th style={{ width: '46%' }}>Property</th><th>Typical value</th><th>Unit</th><th>Method</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{r.label}</td>
            <td>
              <input
                className="input" value={values[r.key] ?? '' } disabled={disabled}
                placeholder="Not established"
                onChange={(e) => onChange(r.key, e.target.value)}
              />
            </td>
            <td className="dim">{r.unit || '—'}</td>
            <td className="dim">{r.method || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function TdsBuilder({ documentId, onClose, onIssued }) {
  const { user } = useAuth();
  const [form, setForm] = useState({
    mineral_id: '', productName: '', gradeCode: '', origin: 'Ocean Cay, The Bahamas',
    chemicalName: 'Calcium carbonate (aragonite polymorph)', casNumber: '471-34-1', synonyms: '',
    description: '', handling: '', packaging: '', applications: '',
    revision: 'A', revisionDate: todayISO(), supersedes: '',
  });
  const [analysis, setAnalysis] = useState({});
  const [physical, setPhysical] = useState({});
  const [gradation, setGradation] = useState({});
  const [compliance, setCompliance] = useState([{ label: '', state: 'not_established', detail: '' }]);

  const [doc, setDoc] = useState(null);
  const [stored, setStored] = useState(null);
  const [brand, setBrand] = useState(null);
  const [minerals, setMinerals] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [reason, setReason] = useState('');

  const canReview = user.role === 'manager' || user.role === 'admin';
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api('/minerals');
        if (!cancelled) setMinerals(list);
        if (documentId) {
          const d = await api(`/documents/${documentId}`);
          if (cancelled) return;
          setDoc(d);
          setStored(d.payload);
          setBrand(await api(`/documents/brand?version=${d.brand_version}`));
        } else {
          setBrand(await api('/documents/brand'));
        }
      } catch (e) {
        if (!cancelled) setError(e.message);
      }
    })();
    return () => { cancelled = true; };
  }, [documentId]);

  const payload = useMemo(() => {
    // A registered sheet is fixed — the document is the record.
    if (stored) return { ...stored, docNumber: doc?.doc_number || stored.docNumber };
    return {
      formatVersion: TDS_FORMAT_VERSION,
      docNumber: doc?.doc_number || 'TDS-OA-###',
      productName: form.productName || 'Product',
      gradeCode: form.gradeCode,
      origin: form.origin || undefined,
      chemicalName: form.chemicalName || undefined,
      casNumber: form.casNumber || undefined,
      synonyms: form.synonyms || undefined,
      description: form.description || undefined,
      analysis, physical, gradation,
      applications: form.applications.split('\n').map((x) => x.trim()).filter(Boolean),
      handling: form.handling || undefined,
      packaging: form.packaging || undefined,
      compliance: compliance.filter((c) => c.label.trim())
        .map((c) => ({ label: c.label.trim(), state: c.state, detail: c.detail.trim() || undefined })),
      revision: {
        revision: form.revision || 'A',
        date: form.revisionDate,
        supersedes: form.supersedes || undefined,
        preparedBy: user.full_name,
        department: 'AragoCor Technical', // what the sheet prints; the person stays on the record
      },
    };
  }, [form, analysis, physical, gradation, compliance, doc, stored, user]);

  const ready = !!brand && !!(stored || form.productName.trim());

  const element = useMemo(
    () => (ready ? <TDS data={payload} brand={brand} /> : null),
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
        doc_type: 'tds',
        title: `${payload.productName} — technical data sheet`,
        site_code: null,
        payload,
      },
    });
    setBrand(await api(`/documents/brand?version=${created.brand_version}`));
    return created;
  });

  const submit = () => act('submit', () => api(`/documents/${doc.id}/submit`, { method: 'POST' }));
  const approve = () => act('approve', () => api(`/documents/${doc.id}/approve`, { method: 'POST', body: {} }));
  const reject = () => act('reject', () => api(`/documents/${doc.id}/reject`, { method: 'POST', body: { comment: reason } }));
  // The number first, then the file: the sheet that goes out has to carry its
  // real number, not the draft placeholder.
  const issue = () => act('issue', async () => {
    const numbered = await api(`/documents/${doc.id}/number`, { method: 'POST' });
    const { base64 } = await renderToBase64(
      <TDS data={{ ...payload, docNumber: numbered.doc_number }} brand={brand} />
    );
    return api(`/documents/${doc.id}/issue`, { method: 'POST', body: { file_base64: base64, file_format: 'pdf' } });
  });

  const isCreator = doc && user.id === doc.created_by;
  const awaitingMyReview = doc?.status === 'pending_approval' && canReview && !isCreator
    && !doc.approvals.some((a) => a.approver === user.full_name);

  const primaryAction =
    !doc ? (
      <button className="btn primary" disabled={!ready || busy} onClick={createDraft}>
        {busy === 'draft' ? 'Saving…' : 'Save data sheet'}
      </button>
    ) : doc.status === 'draft' && doc.requirement?.count > 0 ? (
      <button className="btn primary" disabled={busy} onClick={submit}>
        {busy === 'submit' ? 'Submitting…' : 'Submit for technical review'}
      </button>
    ) : (doc.status === 'draft' && doc.requirement?.count === 0)
      || (doc.status === 'pending_approval' && doc.satisfied) ? (
      canReview ? (
        <button className="btn primary" disabled={busy} onClick={issue}>
          {busy === 'issue' ? 'Issuing…' : 'Issue data sheet'}
        </button>
      ) : <span className="muted small">Reviewed — a manager issues it.</span>
    ) : null;

  const composing = !doc && !documentId;

  return (
    <Modal
      title={doc?.doc_number ? `${doc.doc_number} — ${payload.productName}` : doc ? 'Data sheet — not yet issued' : 'New technical data sheet'}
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

      {!doc && documentId ? (
        <p className="muted" style={{ padding: 12 }}>Loading the data sheet…</p>
      ) : composing ? (
        <>
          <p className="muted small">
            Every figure below is a lab result. Leave one blank and the sheet prints
            “Not established” — it will not guess, and neither should the sheet.
          </p>

          <div className="form-grid">
            <Field label="Grade" hint="Fills the product name and code">
              <SelectInput
                value={form.mineral_id}
                onChange={(v) => {
                  const m = (minerals || []).find((x) => String(x.id) === String(v));
                  setForm((f) => ({
                    ...f, mineral_id: v,
                    productName: m ? m.name : f.productName,
                    gradeCode: m ? m.code : f.gradeCode,
                    description: m && !f.description ? (m.description || '') : f.description,
                  }));
                }}
                placeholder="Select a grade…"
                options={(minerals || []).map((m) => ({ value: m.id, label: `${m.code} — ${m.name}` }))}
              />
            </Field>
            <Field label="Product name"><input className="input" value={form.productName} onChange={(e) => set('productName', e.target.value)} /></Field>
            <Field label="Grade code"><input className="input" value={form.gradeCode} onChange={(e) => set('gradeCode', e.target.value)} /></Field>
            <Field label="Origin"><input className="input" value={form.origin} onChange={(e) => set('origin', e.target.value)} /></Field>
            <Field label="Chemical name"><input className="input" value={form.chemicalName} onChange={(e) => set('chemicalName', e.target.value)} /></Field>
            <Field label="CAS number"><input className="input" value={form.casNumber} onChange={(e) => set('casNumber', e.target.value)} /></Field>
            <Field label="Also known as" hint="Optional"><input className="input" value={form.synonyms} onChange={(e) => set('synonyms', e.target.value)} /></Field>
            <Field label="Revision"><input className="input" value={form.revision} onChange={(e) => set('revision', e.target.value)} /></Field>
            <Field label="Revision date"><input className="input" type="date" value={form.revisionDate} onChange={(e) => set('revisionDate', e.target.value)} /></Field>
            <Field label="Supersedes" hint="Optional"><input className="input" value={form.supersedes} onChange={(e) => set('supersedes', e.target.value)} /></Field>
          </div>

          <Field label="Description"><input className="input" value={form.description} onChange={(e) => set('description', e.target.value)} /></Field>

          <div className="section-label">Typical chemical analysis</div>
          <ValueRows rows={TDS_ANALYSIS} values={analysis} onChange={(k, v) => setAnalysis((a) => ({ ...a, [k]: v }))} />

          <div className="section-label">Physical properties</div>
          <ValueRows rows={TDS_PHYSICAL} values={physical} onChange={(k, v) => setPhysical((a) => ({ ...a, [k]: v }))} />

          <div className="section-label">Typical gradation</div>
          <ValueRows rows={TDS_SIEVES} values={gradation} onChange={(k, v) => setGradation((a) => ({ ...a, [k]: v }))} />

          <div className="section-label">Applications</div>
          <Field label="One per line">
            <textarea className="input" rows={4} value={form.applications} onChange={(e) => set('applications', e.target.value)} />
          </Field>

          <Field label="Handling and storage"><input className="input" value={form.handling} onChange={(e) => set('handling', e.target.value)} /></Field>
          <Field label="Packaging"><input className="input" value={form.packaging} onChange={(e) => set('packaging', e.target.value)} /></Field>

          <div className="section-label">Regulatory and compliance</div>
          <p className="muted small">
            State where each position actually stands. An application that has been filed must not
            read as one that has been granted.
          </p>
          <table className="line-items-table">
            <thead><tr><th style={{ width: '38%' }}>Position</th><th>Status</th><th>Detail</th><th /></tr></thead>
            <tbody>
              {compliance.map((c, i) => (
                <tr key={i}>
                  <td><input className="input" value={c.label} placeholder="OMRI listing"
                    onChange={(e) => setCompliance((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></td>
                  <td><SelectInput value={c.state} options={COMPLIANCE_STATES}
                    onChange={(v) => setCompliance((l) => l.map((x, j) => (j === i ? { ...x, state: v } : x)))} /></td>
                  <td><input className="input" value={c.detail}
                    onChange={(e) => setCompliance((l) => l.map((x, j) => (j === i ? { ...x, detail: e.target.value } : x)))} /></td>
                  <td className="row-actions">
                    {compliance.length > 1 && (
                      <button className="btn small" onClick={() => setCompliance((l) => l.filter((_, j) => j !== i))}>Remove</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn small" onClick={() => setCompliance((l) => [...l, { label: '', state: 'not_established', detail: '' }])}>
            Add position
          </button>
        </>
      ) : (
        <div className="doc-meta">
          <div><span className="muted">Sheet</span><strong>{doc.doc_number || '— (allocated at issue)'}</strong></div>
          <div><span className="muted">Product</span><strong>{payload.productName}</strong></div>
          <div><span className="muted">Grade</span><strong>{payload.gradeCode}</strong></div>
          <div><span className="muted">Revision</span><strong>{payload.revision?.revision} · {payload.revision?.date}</strong></div>
          <div><span className="muted">Status</span><StatusBadge status={doc.status} /></div>
          <div><span className="muted">Format</span><strong>v{payload.formatVersion}</strong></div>
        </div>
      )}

      <div className="section-label">Preview</div>
      {previewUrl
        ? <iframe title="Data sheet preview" src={previewUrl} className="doc-preview" />
        : <div className="muted" style={{ padding: 24 }}>
            {ready ? 'Rendering the preview…' : 'Pick a grade to see the data sheet.'}
          </div>}

      {doc && (
        <>
          <div className="section-label">Technical review</div>
          <p className="muted small">
            A data sheet carries lab claims, so it needs a technical review before
            issue. {doc.approvedCount} of {doc.requirement?.count || 0} recorded.
          </p>
          {doc.approvals?.length > 0 && (
            <table className="table">
              <thead><tr><th>Reviewer</th><th>Decision</th><th>Comment</th><th>When</th></tr></thead>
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
          {awaitingMyReview && (
            <>
              <Field label="Comment (required to reject)">
                <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <div className="doc-actions">
                <button className="btn primary" disabled={busy} onClick={approve}>Approve</button>
                <button className="btn danger" disabled={busy || !reason.trim()} onClick={reject}>Reject</button>
              </div>
            </>
          )}
          {doc.status === 'issued' && (
            <p className="muted small" style={{ marginTop: 12 }}>
              Issued as {doc.doc_number}. A sheet is revised, not renumbered — reissue it from the
              Documents to publish a new revision under the same number.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
