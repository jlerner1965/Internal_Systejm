import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, EmptyState, num } from '../components/ui.jsx';
import { fmtMoney, fmtDate, todayISO } from '../format.js';

const TYPES = ['dryer', 'screen', 'loader', 'conveyor', 'bagging', 'haul-truck', 'road-truck', 'excavator', 'crusher', 'generator', 'skid-steer', 'other'];

function EquipmentForm({ initial, sites, onClose, onSaved }) {
  const isNew = !initial.id;
  const [form, setForm] = useState({
    name: initial.name || '', type: initial.type || 'other', plate_or_serial: initial.plate_or_serial || '',
    site_id: initial.site_id || '', status: initial.status || 'operational', notes: initial.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(isNew ? '/equipment' : `/equipment/${initial.id}`, {
        method: isNew ? 'POST' : 'PUT',
        body: { ...form, site_id: form.site_id === '' ? null : num(form.site_id) },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add equipment' : `Edit ${initial.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Name"><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus /></Field>
          <Field label="Type">
            <SelectInput value={form.type} onChange={(v) => set('type', v)} options={TYPES.map((t) => ({ value: t, label: t }))} />
          </Field>
          <Field label="Plate / serial"><input className="input" value={form.plate_or_serial} onChange={(e) => set('plate_or_serial', e.target.value)} /></Field>
          <Field label="Assigned site">
            <SelectInput value={form.site_id} onChange={(v) => set('site_id', v)} placeholder="Unassigned"
              options={sites.map((s) => ({ value: s.id, label: s.name }))} />
          </Field>
          <Field label="Status">
            <SelectInput value={form.status} onChange={(v) => set('status', v)} options={[
              { value: 'operational', label: 'Operational' },
              { value: 'maintenance', label: 'In maintenance' },
              { value: 'out_of_service', label: 'Out of service / on order' },
            ]} />
          </Field>
          <Field label="Notes" hint="e.g. lease terms, rental vendor, on-order status">
            <input className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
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

function MaintenanceModal({ equipment, onClose, onChanged }) {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api(`/equipment/${equipment.id}/maintenance`));
  const [form, setForm] = useState({ date: todayISO(), description: '', cost: '', performed_by: '' });
  const [formError, setFormError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setFormError(null);
    try {
      await api(`/equipment/${equipment.id}/maintenance`, {
        method: 'POST',
        body: { date: form.date, description: form.description, cost: form.cost === '' ? 0 : num(form.cost), performed_by: form.performed_by },
      });
      setForm({ date: todayISO(), description: '', cost: '', performed_by: '' });
      reload();
      onChanged();
    } catch (err) {
      setFormError(err.message);
    }
  };

  const removeLog = async (log) => {
    if (!window.confirm('Delete this maintenance entry?')) return;
    try {
      await api(`/equipment/${equipment.id}/maintenance/${log.id}`, { method: 'DELETE' });
      reload();
      onChanged();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <Modal title={`Maintenance — ${equipment.name}`} onClose={onClose} size="lg">
      {error && <div className="banner error">{error}</div>}
      <div className="table-wrap" style={{ marginBottom: 16 }}>
        <table className="table">
          <thead>
            <tr><th>Date</th><th>Description</th><th className="num">Cost</th><th>Performed by</th>{can('manager') && <th />}</tr>
          </thead>
          <tbody>
            {(data || []).map((log) => (
              <tr key={log.id}>
                <td className="dim nowrap">{fmtDate(log.date)}</td>
                <td>{log.description}</td>
                <td className="num">{fmtMoney(log.cost)}</td>
                <td className="dim">{log.performed_by || '—'}</td>
                {can('manager') && (
                  <td className="row-actions"><button className="btn small ghost" onClick={() => removeLog(log)}>Delete</button></td>
                )}
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={5}><EmptyState>No maintenance recorded yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      <div className="section-label">Log maintenance</div>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Date"><input className="input" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>
          <Field label="Cost (USD)"><input className="input" type="number" step="any" min="0" value={form.cost} onChange={(e) => set('cost', e.target.value)} /></Field>
          <Field label="Description"><input className="input" value={form.description} onChange={(e) => set('description', e.target.value)} /></Field>
          <Field label="Performed by"><input className="input" value={form.performed_by} onChange={(e) => set('performed_by', e.target.value)} /></Field>
        </div>
        {formError && <div className="form-error">{formError}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="submit" className="btn primary">Add entry</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Equipment() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/equipment'));
  const { data: sites } = useLoad(() => api('/sites'));
  const [editing, setEditing] = useState(null);
  const [maintFor, setMaintFor] = useState(null);
  const [banner, setBanner] = useState(null);

  const remove = async (eq) => {
    if (!window.confirm(`Delete ${eq.name}? Its maintenance history is removed too.`)) return;
    setBanner(null);
    try {
      await api(`/equipment/${eq.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Equipment"
        sub="Plant, mobile equipment and rentals, with maintenance history"
        actions={can('manager') && <button className="btn primary" onClick={() => setEditing({})}>Add equipment</button>}
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th><th>Type</th><th>Plate / serial</th><th>Site</th><th>Status</th>
              <th className="num">Maint. cost</th><th>Notes</th><th />
            </tr>
          </thead>
          <tbody>
            {(data || []).map((eq) => (
              <tr key={eq.id}>
                <td className="strong">{eq.name}</td>
                <td className="dim">{eq.type}</td>
                <td className="dim">{eq.plate_or_serial || '—'}</td>
                <td>{eq.site_name || '—'}</td>
                <td><StatusBadge status={eq.status} /></td>
                <td className="num">{eq.maintenance_count ? `${fmtMoney(eq.maintenance_cost)} (${eq.maintenance_count})` : '—'}</td>
                <td className="dim" style={{ maxWidth: 220 }}>{eq.notes || '—'}</td>
                <td className="row-actions">
                  <button className="btn small ghost" onClick={() => setMaintFor(eq)}>Maintenance</button>
                  {can('manager') && (
                    <>
                      <button className="btn small ghost" onClick={() => setEditing(eq)}>Edit</button>
                      <button className="btn small ghost" onClick={() => remove(eq)}>Delete</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={8}><EmptyState>No equipment yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editing && sites && (
        <EquipmentForm initial={editing} sites={sites} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
      {maintFor && <MaintenanceModal equipment={maintFor} onClose={() => setMaintFor(null)} onChanged={reload} />}
    </>
  );
}
