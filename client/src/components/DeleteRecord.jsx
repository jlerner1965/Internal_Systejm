// Delete, whatever the record's status: an admin's (James, 30 Sep 2026), and
// a manager's for the few things a manager could always delete (a draft or
// cancelled order, a scheduled or cancelled shipment). Always asked twice,
// with room for why. The server keeps a copy of the record and everything
// that went with it (Users & Access → Deleted records), so a mistake can be
// put back by hand; its number is never given again.
//
// Inside another window (a sample, an order, an invoice) the question opens
// in place rather than as a second window on top.
import { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field } from './ui.jsx';

function Ask({ label, what, reason, setReason, error, busy }) {
  return (
    <>
      <p className="delete-what">{what}</p>
      <p className="form-note">
        A copy is kept under <strong>Users &amp; Access → Deleted records</strong>, so it can be put back by hand if this was a mistake.
        {' '}{label} is not used again.
      </p>
      <Field label="Why" hint="Optional — kept with the copy">
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} placeholder="Entered twice" />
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

  const go = async () => {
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

  if (!open) {
    return <button type="button" className={`btn ${small ? 'small ' : ''}danger`} onClick={() => setOpen(true)}>Delete</button>;
  }
  if (inline) {
    return (
      <div className="delete-inline" role="group" aria-label={`Delete ${label}?`}>
        <strong>Delete {label}?</strong>
        <Ask label={label} what={what} reason={reason} setReason={setReason} error={error} busy={busy} />
        <div className="delete-inline-foot">{buttons}</div>
      </div>
    );
  }
  return (
    <Modal title={`Delete ${label}?`} onClose={close} footer={buttons}>
      <Ask label={label} what={what} reason={reason} setReason={setReason} error={error} busy={busy} />
    </Modal>
  );
}
