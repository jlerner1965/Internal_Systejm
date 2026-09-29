// Send an issued document to the customer from here (worker/src/documents.js
// emailDocument; managers only): the file as it was issued, from your name,
// replies to your company address (or to the company's own address when your
// profile email is elsewhere), and a line on the company's timeline so
// everyone sees what went out.
// Without mail connected it says so, and offers the file and your own email
// app instead.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, Modal, Field } from './ui.jsx';
import { fmtDate, personName } from '../format.js';

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const plainName = (u) => String(u?.full_name || u?.username || '').replace(/\s*\([^)]*\)/g, '').trim();
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const addresses = (text) => String(text || '').split(/[,;\s]+/).map((a) => a.trim()).filter(Boolean);

// The words a first send usually needs, ready to change.
function draftFor(doc, to, user) {
  const hello = to?.name ? `Hello ${firstName(to.name)},` : 'Hello,';
  const sign = `Kind regards,\n${plainName(user)}\nAragoCor Minerals`;
  const number = doc.doc_number || doc.title;
  if (doc.doc_type === 'quote') {
    const valid = doc.payload?.validUntil || doc.validUntil;
    return {
      subject: `Quotation ${number} from AragoCor Minerals`,
      message: `${hello}\n\nPlease find attached our quotation ${number}${valid ? `, valid until ${fmtDate(valid)}` : ''}.\n\nIf anything needs changing — quantity, grade or delivery — just reply to this email and I will update it.\n\n${sign}`,
    };
  }
  if (doc.doc_type === 'invoice') {
    return {
      subject: `Invoice ${number} from AragoCor Minerals`,
      message: `${hello}\n\nPlease find attached invoice ${number}.\n\nThank you for your business — any questions, just reply to this email.\n\n${sign}`,
    };
  }
  return { subject: `${doc.title} — AragoCor Minerals`, message: `${hello}\n\nPlease find attached ${doc.title}.\n\n${sign}` };
}

export default function EmailDocument({ doc, onClose, onSent }) {
  const { user } = useAuth();
  const ctx = useLoad(() => api(`/documents/${doc.id}/email`), [doc.id]);
  const [picked, setPicked] = useState(null);
  const [other, setOther] = useState('');
  const [ccMe, setCcMe] = useState(true);
  const [draft, setDraft] = useState({ subject: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);

  // Once the company's people arrive: the first one ticked, the words written for them.
  useEffect(() => {
    if (!ctx.data || picked !== null) return;
    const first = ctx.data.recipients[0];
    setPicked(first ? [first.email] : []);
    setDraft(draftFor(doc, first, user));
  }, [ctx.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const c = ctx.data;
  const to = [...(picked || []), ...addresses(other)];
  const toggle = (email) => setPicked((p) => (p.includes(email) ? p.filter((e) => e !== email) : [...p, email]));
  const mailto = `mailto:${to.join(',')}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.message)}`;

  const send = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setSent(await api(`/documents/${doc.id}/email`, { method: 'POST', body: { to, cc_me: ccMe, subject: draft.subject, message: draft.message } }));
      onSent?.();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  const title = `Email ${doc.doc_number || doc.title}${doc.customer ? ` to ${doc.customer}` : ''}`;
  if (sent) {
    return (
      <Modal title={title} onClose={onClose}>
        <div className="banner ok">
          Sent to {sent.to_emails.join(', ')}{sent.cc_emails?.length ? `, with a copy to you` : ''}.
          {doc.customer_id || doc.customer ? ' It is on the company’s timeline.' : ''}
        </div>
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button className="btn primary" onClick={onClose}>Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={title} onClose={onClose} size="lg">
      {ctx.error && <div className="banner error">{ctx.error}</div>}
      {!c && !ctx.error && <p className="dim">Loading…</p>}
      {c && (
        <form onSubmit={send}>
          {!c.mail_ready && (
            <div className="banner warn">
              Mail is not connected yet — a manager adds the Resend key on Settings → Notifications. Until then, download the file and
              send it from your own email: the button below opens it with the words filled in.
              <div className="field-row" style={{ marginTop: 8 }}>
                <a className="btn small" href={`/api/documents/${doc.id}/file?download=1`} download>Download {c.file?.filename || 'the file'}</a>
                <a className="btn small" href={mailto}>Open in my email app</a>
              </div>
            </div>
          )}
          <Field label="To" hint={c.recipients.length ? 'The company’s people with an email address' : 'No email on file for this company — type it below'}>
            <div>
              {c.recipients.map((r) => (
                <label key={r.email} className="check">
                  <input type="checkbox" checked={(picked || []).includes(r.email)} onChange={() => toggle(r.email)} />
                  <span>{r.name || r.company}{r.title ? ` (${r.title})` : ''}{!r.name && r.company ? ' (the company’s address)' : ''} — {r.email}</span>
                </label>
              ))}
              <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Other addresses, separated by commas"
                inputMode="email" style={{ marginTop: 6 }} />
            </div>
          </Field>
          <Field label="Subject">
            <input className="input" value={draft.subject} maxLength={200} onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))} />
          </Field>
          <Field label="Message" hint="Plain text. The file goes with it as an attachment.">
            <textarea className="input" rows={10} value={draft.message} onChange={(e) => setDraft((d) => ({ ...d, message: e.target.value }))} />
          </Field>
          {c.sender.replyToIsOwn
            ? (
              <label className="check">
                <input type="checkbox" checked={ccMe} onChange={(e) => setCcMe(e.target.checked)} />
                <span>Send me a copy ({c.sender.replyTo})</span>
              </label>
            )
            : c.sender.email ? null : <p className="form-note">Replies will go to the company’s address{c.sender.replyTo ? ` (${c.sender.replyTo})` : ''}. Add your company email on your profile (your name, bottom of the menu) and they come to you.</p>}
          {c.sender.email && !c.sender.replyToIsOwn && (
            <p className="form-note">Your profile email ({c.sender.email}) is not on the company’s domain, so replies go to the company’s address{c.sender.replyTo ? ` (${c.sender.replyTo})` : ''}.</p>
          )}
          <p className="form-note">
            From <strong>{c.sender.name}</strong>{c.sender.replyTo ? `, replies to ${c.sender.replyTo}` : ''}
            {c.file ? <> · attached: <strong>{c.file.filename}</strong> ({kb(c.file.size)})</> : ' · no file to attach'}
          </p>
          {c.history.length > 0 && (
            <details className="policy-note">
              <summary>Sent before ({c.history.length})</summary>
              <ul>
                {c.history.map((h) => (
                  <li key={h.id}>
                    {fmtDate(h.sent_at)} · {personName(h.sent_by_name) || 'someone'} to {h.to_emails.join(', ')} — “{h.subject}”
                    {h.status === 'failed' && <span className="late-text"> — did not go: {h.error}</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {error && <div className="form-error">{error}</div>}
          <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy || !c.mail_ready || !to.length || !c.file}>
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
