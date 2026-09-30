import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, EmptyState, num } from '../components/ui.jsx';
import { fmtMoney, fmtNum, fmtDate, todayISO } from '../format.js';
import { DeleteRecord } from '../components/DeleteRecord.jsx';

function OrderForm({ initial, customers, warehouses, minerals, onClose, onSaved }) {
  const isNew = !initial?.id;
  const [form, setForm] = useState({
    customer_id: initial?.customer_id || '', warehouse_id: initial?.warehouse_id || '',
    order_date: initial?.order_date || todayISO(), notes: initial?.notes || '',
  });
  const [items, setItems] = useState(
    initial?.items?.map((it) => ({ mineral_id: it.mineral_id, quantity: it.quantity, unit_price: it.unit_price })) ||
    [{ mineral_id: '', quantity: '', unit_price: '' }]
  );
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const setItem = (i, k, v) => {
    setItems((list) => {
      const next = list.map((it, idx) => (idx === i ? { ...it, [k]: v } : it));
      if (k === 'mineral_id') {
        const m = minerals.find((x) => x.id === Number(v));
        if (m && (next[i].unit_price === '' || next[i].unit_price === undefined)) next[i] = { ...next[i], unit_price: m.price_per_unit };
      }
      return next;
    });
  };

  const total = items.reduce((a, it) => a + (Number(it.quantity) || 0) * (Number(it.unit_price) || 0), 0);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const body = {
        customer_id: num(form.customer_id), warehouse_id: num(form.warehouse_id), order_date: form.order_date, notes: form.notes,
        items: items.map((it) => ({ mineral_id: num(it.mineral_id), quantity: num(it.quantity), unit_price: num(it.unit_price) })),
      };
      await api(isNew ? '/orders' : `/orders/${initial.id}`, { method: isNew ? 'POST' : 'PUT', body });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'New sales order' : `Edit ${initial.order_number}`} onClose={onClose} size="lg">
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Customer">
            <SelectInput value={form.customer_id} onChange={(v) => set('customer_id', v)} placeholder="Select customer…"
              options={customers.map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
          <Field label="Ship from warehouse">
            <SelectInput value={form.warehouse_id} onChange={(v) => set('warehouse_id', v)} placeholder="Select warehouse…"
              options={warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          </Field>
          <Field label="Order date"><input className="input" type="date" value={form.order_date} onChange={(e) => set('order_date', e.target.value)} /></Field>
          <Field label="Notes"><input className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        <div className="section-label">Line items</div>
        <table className="line-items-table">
          <thead>
            <tr><th style={{ width: '42%' }}>Product</th><th>Quantity</th><th>Unit price</th><th className="num">Line total</th><th /></tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td>
                  <SelectInput value={it.mineral_id} onChange={(v) => setItem(i, 'mineral_id', v)} placeholder="Select…"
                    options={minerals.map((m) => ({ value: m.id, label: `${m.name} — ${fmtMoney(m.price_per_unit)}/${m.unit}` }))} />
                </td>
                <td><input className="input" type="number" step="any" min="0" value={it.quantity} onChange={(e) => setItem(i, 'quantity', e.target.value)} /></td>
                <td><input className="input" type="number" step="any" min="0" value={it.unit_price} onChange={(e) => setItem(i, 'unit_price', e.target.value)} /></td>
                <td className="num" style={{ fontVariantNumeric: 'tabular-nums', paddingLeft: 10 }}>
                  {fmtMoney((Number(it.quantity) || 0) * (Number(it.unit_price) || 0))}
                </td>
                <td>
                  {items.length > 1 && (
                    <button type="button" className="btn small ghost" onClick={() => setItems((l) => l.filter((_, idx) => idx !== i))}>✕</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn small" onClick={() => setItems((l) => [...l, { mineral_id: '', quantity: '', unit_price: '' }])}>
          + Add line
        </button>
        <div className="total-row"><span>Total</span><span>{fmtMoney(total)}</span></div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '10px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Create order' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

function OrderDetail({ orderId, onClose, onChanged, onEdit }) {
  const { can } = useAuth();
  const { data: order, error, reload } = useLoad(() => api(`/orders/${orderId}`), [orderId]);
  const [actionError, setActionError] = useState(null);

  const act = async (path, method = 'POST') => {
    setActionError(null);
    try {
      await api(path, { method });
      reload();
      onChanged();
    } catch (err) {
      setActionError(err.message);
    }
  };

  if (error) return <Modal title="Order" onClose={onClose}><div className="banner error">{error}</div></Modal>;
  if (!order) return null;

  const s = order.status;
  return (
    <Modal title={`${order.order_number}`} onClose={onClose} size="lg">
      <dl className="kv">
        <dt>Status</dt><dd><StatusBadge status={s} /></dd>
        <dt>Customer</dt><dd>{order.customer}</dd>
        <dt>Warehouse</dt><dd>{order.warehouse}</dd>
        <dt>Order date</dt><dd>{fmtDate(order.order_date)}</dd>
        {order.fulfilled_date && (<><dt>Fulfilled</dt><dd>{fmtDate(order.fulfilled_date)}</dd></>)}
        {order.invoice && (<><dt>Invoice</dt><dd>{order.invoice.invoice_number} <StatusBadge status={order.invoice.status} /></dd></>)}
        {order.shipments.length > 0 && (
          <><dt>Shipments</dt><dd>{order.shipments.map((sh) => `${sh.shipment_number} (${sh.status.replace('_', ' ')})`).join(', ')}</dd></>
        )}
        {order.notes && (<><dt>Notes</dt><dd>{order.notes}</dd></>)}
      </dl>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Product</th><th className="num">Quantity</th><th className="num">Unit price</th><th className="num">Total</th></tr></thead>
          <tbody>
            {order.items.map((it) => (
              <tr key={it.id}>
                <td className="strong">{it.mineral}</td>
                <td className="num">{fmtNum(it.quantity)} {it.unit}</td>
                <td className="num">{fmtMoney(it.unit_price)}</td>
                <td className="num">{fmtMoney(it.quantity * it.unit_price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}>Total</td><td className="num">{fmtMoney(order.total)}</td></tr></tfoot>
        </table>
      </div>
      {actionError && <div className="form-error" style={{ marginTop: 10 }}>{actionError}</div>}
      {can('manager') && (
        <div className="modal-foot" style={{ padding: '14px 0', borderTop: 'none', flexWrap: 'wrap' }}>
          {s === 'draft' && (
            <>
              <button className="btn" onClick={() => onEdit(order)}>Edit</button>
              <button className="btn danger" onClick={() => window.confirm(`Cancel order ${order.order_number}? A cancelled order cannot be reopened.`) && act(`/orders/${order.id}/cancel`)}>Cancel order</button>
              <button className="btn primary" onClick={() => act(`/orders/${order.id}/confirm`)}>Confirm</button>
            </>
          )}
          {s === 'confirmed' && (
            <>
              <button className="btn ghost" onClick={() => act(`/orders/${order.id}/revert`)}>Back to draft</button>
              <button className="btn danger" onClick={() => window.confirm(`Cancel order ${order.order_number}? A cancelled order cannot be reopened.`) && act(`/orders/${order.id}/cancel`)}>Cancel order</button>
              {!order.invoice && <button className="btn" onClick={() => act(`/orders/${order.id}/invoice`)}>Create invoice</button>}
              <button className="btn primary" onClick={() => act(`/orders/${order.id}/fulfill`)}>Fulfill (issue stock)</button>
            </>
          )}
          {s === 'fulfilled' && !order.invoice && (
            <button className="btn primary" onClick={() => act(`/orders/${order.id}/invoice`)}>Create invoice</button>
          )}
        </div>
      )}
      {(can('admin') || (can('manager') && (s === 'draft' || s === 'cancelled'))) && (
        <div className="delete-row">
          <DeleteRecord
            inline path={`/orders/${order.id}`} label={order.order_number}
            what={can('admin')
              ? `The order, whatever its status (${s}), and its lines. An invoice, shipment or sample raised from it stays, no longer tied to it; stock it moved stays moved.`
              : 'The order and its lines.'}
            onDeleted={() => { onChanged(); onClose(); }}
          />
        </div>
      )}
    </Modal>
  );
}

export default function Orders() {
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const { data, error, reload } = useLoad(() => api(`/orders${status ? `?status=${status}` : ''}`), [status]);
  const { data: customers } = useLoad(() => api('/customers'));
  const { data: warehouses } = useLoad(() => api('/warehouses'));
  const { data: minerals } = useLoad(() => api('/minerals'));
  const [openId, setOpenId] = useState(null);
  const [editing, setEditing] = useState(null); // {} for new, order object for edit

  const refsReady = customers && warehouses && minerals;

  return (
    <>
      <PageHeader
        title="Sales Orders"
        sub="Draft → confirmed → fulfilled; fulfillment issues stock automatically"
        actions={can('manager') && (
          <button className="btn primary" onClick={() => setEditing({})} disabled={!refsReady}>New order</button>
        )}
      />
      {error && <div className="banner error">{error}</div>}
      <div className="filters-row">
        <SelectInput value={status} onChange={setStatus} placeholder="All statuses"
          options={['draft', 'confirmed', 'fulfilled', 'cancelled'].map((s) => ({ value: s, label: s }))} />
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Order #</th><th>Date</th><th>Customer</th><th>Warehouse</th>
              <th className="num">Lines</th><th className="num">Total</th><th>Status</th><th>Invoice</th>
            </tr>
          </thead>
          <tbody>
            {(data || []).map((o) => (
              <tr key={o.id} className="clickable" onClick={() => setOpenId(o.id)}>
                <td className="strong nowrap">{o.order_number}</td>
                <td className="dim nowrap">{fmtDate(o.order_date)}</td>
                <td>{o.customer}</td>
                <td className="dim">{o.warehouse}</td>
                <td className="num">{o.item_count}</td>
                <td className="num">{fmtMoney(o.total)}</td>
                <td><StatusBadge status={o.status} /></td>
                <td className="dim">{o.invoice_id ? '✓' : '—'}</td>
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={8}><EmptyState>No orders match.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {openId && (
        <OrderDetail orderId={openId} onClose={() => setOpenId(null)} onChanged={reload}
          onEdit={(order) => { setOpenId(null); setEditing(order); }} />
      )}
      {editing && refsReady && (
        <OrderForm initial={editing.id ? editing : null} customers={customers} warehouses={warehouses} minerals={minerals}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </>
  );
}
