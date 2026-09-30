import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, EmptyState } from '../components/ui.jsx';

function SiteForm({ initial, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', code: initial.code || '', location: initial.location || '', status: initial.status || 'active',
    manager_name: initial.manager_name || '', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/sites' : `/sites/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body: { ...form, code: form.code || null } });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add site' : `Edit ${initial.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Name"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
          <Field label="Site code" hint="e.g. CA-STK-01 — required for a site that spends money; used on every expense, budget and export">
            <input className="input" value={form.code} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="CA-STK-01" />
          </Field>
          <Field label="Status">
            <SelectInput value={form.status} onChange={(v) => set('status', v)} options={[
              { value: 'active', label: 'Active' },
              { value: 'paused', label: 'Paused / planned' },
              { value: 'closed', label: 'Closed' },
            ]} />
          </Field>
          <Field label="Location"><input className="input" value={form.location} onChange={(e) => set('location', e.target.value)} /></Field>
          <Field label="Site lead"><input className="input" value={form.manager_name} onChange={(e) => set('manager_name', e.target.value)} /></Field>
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

// Admin action for opening a site under the transferable site model: one form
// creates the site record plus blank site inputs (all "Needs a number"), an
// empty markets table and an empty equipment schedule. It starts with no
// budgets: a manager sets them under Expenses & Budgets. Expenses can be submitted against the new
// site code immediately.
function NewSiteModal({ onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', code: '', location: '', manager_name: '', notes: '' });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/sites/bootstrap', { method: 'POST', body: form });
      onSaved(form.code.toUpperCase());
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title="New site (full setup)" onClose={onClose}>
      <p className="dim" style={{ fontSize: 12.5, marginTop: 0 }}>
        Creates the site with everything the modules expect: blank site inputs (all “Needs a number”), an empty markets
        table and an empty equipment schedule. It starts with no budgets: a manager sets them under Expenses &amp; Budgets
        (Set budgets). The site code is required, unique, and goes on every expense, budget, plan row and export.
      </p>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Name"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus placeholder="Houston Processing Facility" /></Field>
          <Field label="Site code"><input className="input" value={form.code} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="TX-HOU-01" /></Field>
          <Field label="Location"><input className="input" value={form.location} onChange={(e) => set('location', e.target.value)} /></Field>
          <Field label="Site lead"><input className="input" value={form.manager_name} onChange={(e) => set('manager_name', e.target.value)} /></Field>
          <Field label="Notes"><textarea className="input full" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Create site</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Sites() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/sites'));
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [banner, setBanner] = useState(null);

  const remove = async (s) => {
    if (!window.confirm(`Delete ${s.name}?`)) return;
    setBanner(null);
    try {
      await api(`/sites/${s.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Sites"
        sub="Processing facilities and material sources — the transferable site model"
        actions={
          <>
            {can('admin') && <button className="btn primary" onClick={() => setCreating(true)}>New site (full setup)</button>}
            {can('manager') && <button className="btn" onClick={() => setEditing({})}>Add site record only</button>}
          </>
        }
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Code</th><th>Location</th><th>Status</th><th>Site lead</th><th>Notes</th>{can('manager') && <th />}</tr>
          </thead>
          <tbody>
            {(data || []).map((s) => (
              <tr key={s.id}>
                <td className="strong">{s.name}</td>
                <td className="dim">{s.code || '—'}</td>
                <td className="dim">{s.location || '—'}</td>
                <td><StatusBadge status={s.status} /></td>
                <td>{s.manager_name || '—'}</td>
                <td className="dim" style={{ maxWidth: 300 }}>{s.notes || '—'}</td>
                {can('manager') && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setEditing(s)}>Edit</button>
                    <button className="btn small ghost" onClick={() => remove(s)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={7}><EmptyState>No sites yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <SiteForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {creating && (
        <NewSiteModal onClose={() => setCreating(false)}
          onSaved={(code) => {
            setCreating(false);
            setBanner(null);
            reload();
            window.alert(`Site ${code} is ready: submit expenses against it, set its budgets under Expenses & Budgets, and fill its plan under Plan.`);
          }} />
      )}
    </>
  );
}
