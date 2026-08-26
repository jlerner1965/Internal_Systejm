import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SearchBox, Badge, EmptyState } from '../components/ui.jsx';

// Advanced automatically by the samples program (request → sampling,
// spec approved → spec_approved, trial order → customer). Blank = unknown.
const STAGE_LABELS = { prospect: 'Prospect', sampling: 'Sampling', spec_approved: 'Spec approved', customer: 'Customer' };
const STAGE_KIND = { prospect: 'muted', sampling: 'accent', spec_approved: 'info', customer: 'ok' };

function CustomerForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', contact_name: initial.contact_name || '', email: initial.email || '',
    phone: initial.phone || '', address: initial.address || '', country: initial.country || '', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/customers' : `/customers/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body: form });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add customer' : `Edit ${initial.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Company name"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
          <Field label="Contact person"><input className="input" value={form.contact_name} onChange={(e) => set('contact_name', e.target.value)} /></Field>
          <Field label="Email"><input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Phone"><input className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Address"><input className="input" value={form.address} onChange={(e) => set('address', e.target.value)} /></Field>
          <Field label="Country / state"><input className="input" value={form.country} onChange={(e) => set('country', e.target.value)} /></Field>
          <Field label="Notes"><textarea className="input full" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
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

export default function Customers() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/customers'));
  const [editing, setEditing] = useState(null);
  const [banner, setBanner] = useState(null);
  const [q, setQ] = useState('');

  const rows = useMemo(() => {
    const list = data || [];
    if (!q.trim()) return list;
    const needle = q.toLowerCase();
    return list.filter((c) => [c.name, c.contact_name, c.email, c.country].some((v) => v && v.toLowerCase().includes(needle)));
  }, [data, q]);

  const remove = async (c) => {
    if (!window.confirm(`Delete ${c.name}?`)) return;
    setBanner(null);
    try {
      await api(`/customers/${c.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Customers"
        sub="Buyers of bulk, super-sack and bagged product"
        actions={
          <>
            <SearchBox value={q} onChange={setQ} placeholder="Search customers…" />
            {can('manager') && <button className="btn primary" onClick={() => setEditing({})}>Add customer</button>}
          </>
        }
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Company</th><th>Pipeline</th><th>Contact</th><th>Email</th><th>Phone</th><th>Location</th><th>Notes</th>{can('manager') && <th />}</tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="strong">{c.name}</td>
                <td>{c.pipeline_stage ? <Badge kind={STAGE_KIND[c.pipeline_stage] || 'muted'}>{STAGE_LABELS[c.pipeline_stage] || c.pipeline_stage}</Badge> : <span className="dim">—</span>}</td>
                <td>{c.contact_name || '—'}</td>
                <td className="dim">{c.email || '—'}</td>
                <td className="dim">{c.phone || '—'}</td>
                <td className="dim">{c.country || '—'}</td>
                <td className="dim" style={{ maxWidth: 260 }}>{c.notes || '—'}</td>
                {can('manager') && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setEditing(c)}>Edit</button>
                    <button className="btn small ghost" onClick={() => remove(c)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
            {data && rows.length === 0 && <tr><td colSpan={8}><EmptyState>No customers found.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <CustomerForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}
