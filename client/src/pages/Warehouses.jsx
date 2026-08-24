import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, EmptyState, num } from '../components/ui.jsx';
import { fmtNum } from '../format.js';

function WarehouseForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', location: initial.location || '', capacity: initial.capacity ?? '', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/warehouses' : `/warehouses/${initial.id}`, {
        method: isNew ? 'POST' : 'PUT',
        body: { ...form, capacity: form.capacity === '' ? null : num(form.capacity) },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add warehouse' : `Edit ${initial.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
        <Field label="Location"><input className="input" value={form.location} onChange={(e) => set('location', e.target.value)} /></Field>
        <Field label="Capacity (t)"><input className="input" type="number" step="any" min="0" value={form.capacity} onChange={(e) => set('capacity', e.target.value)} /></Field>
        <Field label="Notes"><textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Warehouses() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/warehouses'));
  const [editing, setEditing] = useState(null);
  const [banner, setBanner] = useState(null);

  const remove = async (w) => {
    if (!window.confirm(`Delete ${w.name}?`)) return;
    setBanner(null);
    try {
      await api(`/warehouses/${w.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Warehouses"
        sub="Storage locations used by stock, orders and shipments"
        actions={can('manager') && <button className="btn primary" onClick={() => setEditing({})}>Add warehouse</button>}
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Location</th><th className="num">Capacity (t)</th><th>Notes</th>{can('manager') && <th />}</tr>
          </thead>
          <tbody>
            {(data || []).map((w) => (
              <tr key={w.id}>
                <td className="strong">{w.name}</td>
                <td className="dim">{w.location || '—'}</td>
                <td className="num">{w.capacity ? fmtNum(w.capacity) : '—'}</td>
                <td className="dim">{w.notes || '—'}</td>
                {can('manager') && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setEditing(w)}>Edit</button>
                    <button className="btn small ghost" onClick={() => remove(w)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={5}><EmptyState>No warehouses yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <WarehouseForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}
