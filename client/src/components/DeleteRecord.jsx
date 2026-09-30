// Delete, whatever the record's status: an admin's (James, 30 Sep 2026), and
// a manager's for the few things a manager could always delete (a draft or
// cancelled order, a scheduled or cancelled shipment). Always asked twice,
// with room for why. The server keeps a copy of the record and everything
// that went with it (Users & Access → Deleted records), so a mistake can be
// put back by hand; no number is ever given out twice.
//
// Inside another window (a sample, an order, an invoice) the question opens
// in place rather than as a second window on top; from a list row, as a
// window drawn over the page (not inside the row, which would give it the
// row's styles).
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { Modal, Field } from './ui.jsx';

function Ask({ what, reason, setReason, error, busy, inputRef, onEnter }) {
  return (
    <>
      <p className="delete-what">{what}</p>
      <p className="form-note">
        A copy is kept under <strong>Users &amp; Access → Deleted records</strong>, so it can be put back by hand if this was a mistake.
        No number is ever given out twice.
      </p>
      <Field label="Why" hint="Optional — kept with the copy">
        <input ref={inputRef} className="input" value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy}
          placeholder="e.g. entered twice" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }} />
      </Field>
      {error && <div className="form-error">{error}</div>}
    </>
  );
}

export function DeleteRecord({ path, label, what, onDeleted, small = false, inline = false }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    inputRef.current?.focus();
    if (!inline) return undefined; // the window has its own Escape
    const onKey = (e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, inline, busy]);

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(path, { method: 'DELETE', body: { reason: reason.trim() } });
      setOpen(false);
      onDeleted?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => { if (!busy) { setOpen(false); setError(null); } };
  const buttons = (
    <>
      <button type="button" className="btn" onClick={close} disabled={busy}>Keep it</button>
      <button type="button" className="btn danger" onClick={go} disabled={busy}>{busy ? 'Deleting…' : `Delete ${label}`}</button>
    </>
  );
  const ask = <Ask what={what} reason={reason} setReason={setReason} error={error} busy={busy} inputRef={inputRef} onEnter={go} />;

  if (!open) {
    return <button type="button" className={`btn ${small ? 'small ' : ''}danger`} onClick={() => setOpen(true)}>Delete</button>;
  }
  if (inline) {
    return (
      <div className="delete-inline" role="group" aria-label={`Delete ${label}?`}>
        <strong>Delete {label}?</strong>
        {ask}
        <div className="delete-inline-foot">{buttons}</div>
      </div>
    );
  }
  return (
    <>
      <button type="button" className={`btn ${small ? 'small ' : ''}danger`} disabled>Delete</button>
      {createPortal(<Modal title={`Delete ${label}?`} onClose={close} footer={buttons}>{ask}</Modal>, document.body)}
    </>
  );
}
