import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, EmptyState, num } from '../components/ui.jsx';
import { fmtNum, fmtDate, todayISO } from '../format.js';

function ShipmentForm({ initial, orders, customers, warehouses, equipment, onClose, onSaved }) {
  const isNew = !initial?.id;
  const [form, setForm] = useState({
    order_id: initial?.order_id || '', customer_id: initial?.customer_id || '',
    origin_warehouse_id: initial?.origin_warehouse_id || '', equipment_id: initial?.equipment_id || '',
    destination: initial?.destination || '', carrier: initial?.carrier || '',
    scheduled_date: initial?.scheduled_date || todayISO(), tonnage: initial?.tonnage ?? '', notes: initial?.notes || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const body = {
        order_id: form.order_id === '' ? null : num(form.order_id),
        customer_id: form.customer_id === '' ? null : num(form.customer_id),
        origin_warehouse_id: form.origin_warehouse_id === '' ? null : num(form.origin_warehouse_id),
        equipment_id: form.equipment_id === '' ? null : num(form.equipment_id),
        destination: form.destination, carrier: form.carrier, scheduled_date: form.scheduled_date,
        tonnage: form.tonnage === '' ? null : num(form.tonnage), notes: form.notes,
      };
      await api(isNew ? '/shipments' : `/shipments/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'New shipment' : `Edit ${initial.shipment_number}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Linked order" hint="Customer & origin default from the order">
            <SelectInput value={form.order_id} onChange={(v) => set('order_id', v)} placeholder="None (standalone)"
              options={orders.map((o) => ({ value: o.id, label: `${o.order_number} — ${o.customer}` }))} />
          </Field>
          <Field label="Customer">
            <SelectInput value={form.customer_id} onChange={(v) => set('customer_id', v)} placeholder="From order / none"
              options={customers.map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
          <Field label="Origin warehouse">
            <SelectInput value={form.origin_warehouse_id} onChange={(v) => set('origin_warehouse_id', v)} placeholder="From order / none"
              options={warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          </Field>
          <Field label="Vehicle / equipment">
            <SelectInput value={form.equipment_id} onChange={(v) => set('equipment_id', v)} placeholder="None"
              options={equipment.map((eq) => ({ value: eq.id, label: eq.name }))} />
          </Field>
          <Field label="Destination"><input className="input" value={form.destination} onChange={(e) => set('destination', e.target.value)} /></Field>
          <Field label="Carrier"><input className="input" value={form.carrier} onChange={(e) => set('carrier', e.target.value)} /></Field>
          <Field label="Scheduled date"><input className="input" type="date" value={form.scheduled_date} onChange={(e) => set('scheduled_date', e.target.value)} /></Field>
          <Field label="Tonnage"><input className="input" type="number" step="any" min="0" value={form.tonnage} onChange={(e) => set('tonnage', e.target.value)} /></Field>
          <Field label="Notes"><input className="input full" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Create shipment' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Shipments() {
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const { data, error, reload } = useLoad(() => api(`/shipments${status ? `?status=${status}` : ''}`), [status]);
  const { data: orders } = useLoad(() => api('/orders'));
  const { data: customers } = useLoad(() => api('/customers'));
  const { data: warehouses } = useLoad(() => api('/warehouses'));
  const { data: equipment } = useLoad(() => api('/equipment'));
  const [editing, setEditing] = useState(null);
  const [banner, setBanner] = useState(null);

  const refsReady = orders && customers && warehouses && equipment;

  const setShipmentStatus = async (s, newStatus) => {
    const question = newStatus === 'delivered'
      ? `Mark ${s.shipment_number} delivered? This cannot be undone.`
      : newStatus === 'cancelled' ? `Cancel ${s.shipment_number}? This cannot be undone.` : null;
    if (question && !window.confirm(question)) return;
    setBanner(null);
    try {
      await api(`/shipments/${s.id}/status`, { method: 'POST', body: { status: newStatus } });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  const remove = async (s) => {
    if (!window.confirm(`Delete ${s.shipment_number}?`)) return;
    setBanner(null);
    try {
      await api(`/shipments/${s.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setBanner(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Shipments"
        sub="Outbound deliveries — scheduled → in transit → delivered"
        actions={<button className="btn primary" onClick={() => setEditing({})} disabled={!refsReady}>New shipment</button>}
      />
      {(error || banner) && <div className="banner error">{error || banner}</div>}
      <div className="filters-row">
        <SelectInput value={status} onChange={setStatus} placeholder="All statuses"
          options={['scheduled', 'in_transit', 'delivered', 'cancelled'].map((s) => ({ value: s, label: s.replace('_', ' ') }))} />
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Shipment #</th><th>Order</th><th>Customer</th><th>Destination</th><th>Carrier</th>
              <th>Scheduled</th><th className="num">Tonnage</th><th>Status</th><th />
            </tr>
          </thead>
          <tbody>
            {(data || []).map((s) => (
              <tr key={s.id}>
                <td className="strong nowrap">{s.shipment_number}</td>
                <td className="dim nowrap">{s.order_number || '—'}</td>
                <td>{s.customer || '—'}</td>
                <td style={{ maxWidth: 220 }}>{s.destination}</td>
                <td className="dim">{s.carrier || '—'}</td>
                <td className="dim nowrap">{fmtDate(s.scheduled_date)}</td>
                <td className="num">{s.tonnage ? fmtNum(s.tonnage) : '—'}</td>
                <td><StatusBadge status={s.status} /></td>
                <td className="row-actions">
                  {s.status === 'scheduled' && (
                    <>
                      <button className="btn small" onClick={() => setShipmentStatus(s, 'in_transit')}>Dispatch</button>
                      <button className="btn small ghost" onClick={() => setEditing(s)}>Edit</button>
                    </>
                  )}
                  {(s.status === 'scheduled' || s.status === 'in_transit') && (
                    <>
                      <button className="btn small" onClick={() => setShipmentStatus(s, 'delivered')}>Deliver</button>
                      <button className="btn small ghost" onClick={() => setShipmentStatus(s, 'cancelled')}>Cancel</button>
                    </>
                  )}
                  {can('manager') && (s.status === 'scheduled' || s.status === 'cancelled') && (
                    <button className="btn small ghost" onClick={() => remove(s)}>Delete</button>
                  )}
                </td>
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={9}><EmptyState>No shipments match.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editing && refsReady && (
        <ShipmentForm initial={editing.id ? editing : null} orders={orders} customers={customers}
          warehouses={warehouses} equipment={equipment}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </>
  );
}
