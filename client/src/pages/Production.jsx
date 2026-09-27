import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, EmptyState, num } from '../components/ui.jsx';
import { fmtNum, fmtDate, todayISO } from '../format.js';

function ProductionForm({ sites, minerals, warehouses, onClose, onSaved }) {
  const [form, setForm] = useState({
    site_id: '', mineral_id: '', warehouse_id: '', date: todayISO(), quantity: '', grade_note: '', notes: '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/production', {
        method: 'POST',
        body: {
          site_id: num(form.site_id), mineral_id: num(form.mineral_id), warehouse_id: num(form.warehouse_id),
          date: form.date, quantity: num(form.quantity), grade_note: form.grade_note, notes: form.notes,
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title="Record production" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Site">
            <SelectInput value={form.site_id} onChange={(v) => set('site_id', v)} placeholder="Select site…"
              options={sites.map((s) => ({ value: s.id, label: s.name }))} />
          </Field>
          <Field label="Date"><input className="input" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>
          <Field label="Product">
            <SelectInput value={form.mineral_id} onChange={(v) => set('mineral_id', v)} placeholder="Select product…"
              options={minerals.map((m) => ({ value: m.id, label: `${m.name} (${m.code})` }))} />
          </Field>
          <Field label="Into warehouse" hint="The produced quantity is added to this warehouse's stock">
            <SelectInput value={form.warehouse_id} onChange={(v) => set('warehouse_id', v)} placeholder="Select warehouse…"
              options={warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          </Field>
          <Field label="Quantity">
            <input className="input" type="number" step="any" min="0" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
          </Field>
          <Field label="Grade / QC note"><input className="input" value={form.grade_note} onChange={(e) => set('grade_note', e.target.value)} /></Field>
          <Field label="Notes"><input className="input full" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save record</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Production() {
  const { can } = useAuth();
  const [siteId, setSiteId] = useState('');
  const [mineralId, setMineralId] = useState('');
  const [adding, setAdding] = useState(false);
  const [banner, setBanner] = useState(null);

  const { data: sites } = useLoad(() => api('/sites'));
  const { data: minerals } = useLoad(() => api('/minerals'));
  const { data: warehouses } = useLoad(() => api('/warehouses'));

  const query = new URLSearchParams();
  if (siteId) query.set('site_id', siteId);
  if (mineralId) query.set('mineral_id', mineralId);
  const { data, error, reload } = useLoad(() => api(`/production?${query.toString()}`), [siteId, mineralId]);

  const remove = async (r) => {
    if (!window.confirm(`Delete production record of ${fmtNum(r.quantity)} ${r.mineral}? The stock entry is removed too.`)) return;
    setBanner(null);
    try {
      await api(`/production/${r.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Production"
        sub="Processing output per site — every record adds the quantity into warehouse stock"
        actions={<button className="btn primary" onClick={() => setAdding(true)}>Record production</button>}
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}
      <div className="filters-row">
        <SelectInput value={siteId} onChange={setSiteId} placeholder="All sites"
          options={(sites || []).map((s) => ({ value: s.id, label: s.name }))} />
        <SelectInput value={mineralId} onChange={setMineralId} placeholder="All products"
          options={(minerals || []).map((m) => ({ value: m.id, label: m.name }))} />
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th><th>Site</th><th>Product</th><th className="num">Quantity</th>
              <th>Into warehouse</th><th>Grade / QC</th><th>By</th>
              {can('manager') && <th />}
            </tr>
          </thead>
          <tbody>
            {(data || []).map((r) => (
              <tr key={r.id}>
                <td className="dim nowrap">{fmtDate(r.date)}</td>
                <td>{r.site}</td>
                <td className="strong">{r.mineral}</td>
                <td className="num">{fmtNum(r.quantity)}</td>
                <td>{r.warehouse}</td>
                <td className="dim">{r.grade_note || '—'}</td>
                <td className="dim">{r.created_by_name || '—'}</td>
                {can('manager') && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => remove(r)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={8}><EmptyState>No production records match.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {adding && sites && minerals && warehouses && (
        <ProductionForm sites={sites} minerals={minerals} warehouses={warehouses}
          onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />
      )}
    </>
  );
}
