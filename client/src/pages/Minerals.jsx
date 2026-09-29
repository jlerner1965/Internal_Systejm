import { useState } from 'react';
import { api } from '../api.js';
import { useSalesUnit } from '../units.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, EmptyState, num } from '../components/ui.jsx';
import { fmtMoney, fmtNum } from '../format.js';

function MineralForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', code: initial.code || '', grade: initial.grade || '',
    unit: initial.unit || 't', price_per_unit: initial.price_per_unit ?? '', min_stock: initial.min_stock ?? '',
    description: initial.description || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const su = useSalesUnit(); // what "t" means here is a brand setting

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const body = { ...form, price_per_unit: num(form.price_per_unit), min_stock: num(form.min_stock) };
      await api(isNew ? '/minerals' : `/minerals/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add product / mineral' : `Edit ${initial.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Name"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
          <Field label="Code" hint="Short unique code, e.g. ARG-B"><input className="input" value={form.code} onChange={(e) => set('code', e.target.value)} /></Field>
          <Field label="Grade / spec"><input className="input" value={form.grade} onChange={(e) => set('grade', e.target.value)} /></Field>
          <Field label="Unit" hint={`e.g. t (${su.name}), bag, sack`}>
            <input className="input" value={form.unit} onChange={(e) => set('unit', e.target.value)} />
          </Field>
          <Field label="Price per unit (USD)">
            <input className="input" type="number" step="any" min="0" value={form.price_per_unit} onChange={(e) => set('price_per_unit', e.target.value)} />
          </Field>
          <Field label="Minimum stock level" hint="0 disables the low-stock alert">
            <input className="input" type="number" step="any" min="0" value={form.min_stock} onChange={(e) => set('min_stock', e.target.value)} />
          </Field>
          <Field label="Description"><textarea className="input full" value={form.description} onChange={(e) => set('description', e.target.value)} /></Field>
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

export default function Minerals() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/minerals'));
  const [editing, setEditing] = useState(null);
  const [banner, setBanner] = useState(null);

  const remove = async (m) => {
    if (!window.confirm(`Delete ${m.name}?`)) return;
    setBanner(null);
    try {
      await api(`/minerals/${m.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Products & prices"
        sub="The product catalog: each grade and pack size, its price, and the stock level that counts as low"
        actions={can('manager') && <button className="btn primary" onClick={() => setEditing({})}>Add product</button>}
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Code</th><th>Name</th><th>Grade / spec</th><th>Unit</th>
              <th className="num">Price / unit</th><th className="num">Min stock</th><th>Description</th>
              {can('manager') && <th />}
            </tr>
          </thead>
          <tbody>
            {(data || []).map((m) => (
              <tr key={m.id}>
                <td className="strong nowrap">{m.code}</td>
                <td className="strong">{m.name}</td>
                <td className="dim">{m.grade || '—'}</td>
                <td>{m.unit}</td>
                <td className="num">{fmtMoney(m.price_per_unit)}</td>
                <td className="num dim">{m.min_stock ? fmtNum(m.min_stock) : '—'}</td>
                <td className="dim" style={{ maxWidth: 300 }}>{m.description || '—'}</td>
                {can('manager') && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setEditing(m)}>Edit</button>
                    <button className="btn small ghost" onClick={() => remove(m)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={8}><EmptyState>No products yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <MineralForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}
