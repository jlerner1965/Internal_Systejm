import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Badge, Modal, Field, SelectInput, EmptyState, num } from '../components/ui.jsx';
import { fmtNum, fmtMoney, fmtDate, todayISO } from '../format.js';

const MOVE_LABEL = { in: 'IN', out: 'OUT', adjust: 'ADJ' };
const MOVE_KIND = { in: 'ok', out: 'accent', adjust: 'muted' };

function MovementForm({ minerals, warehouses, onClose, onSaved }) {
  const [form, setForm] = useState({ type: 'in', mineral_id: '', warehouse_id: '', quantity: '', date: todayISO(), reference: '', notes: '' });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/inventory/movements', {
        method: 'POST',
        body: {
          mineral_id: num(form.mineral_id), warehouse_id: num(form.warehouse_id), type: form.type,
          quantity: num(form.quantity), date: form.date, reference: form.reference, notes: form.notes,
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title="Record stock movement" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Type">
            <SelectInput value={form.type} onChange={(v) => set('type', v)} options={[
              { value: 'in', label: 'Receive (in)' },
              { value: 'out', label: 'Issue (out)' },
              { value: 'adjust', label: 'Adjustment (+/−)' },
            ]} />
          </Field>
          <Field label="Date">
            <input className="input" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
          </Field>
          <Field label="Mineral">
            <SelectInput value={form.mineral_id} onChange={(v) => set('mineral_id', v)} placeholder="Select mineral…"
              options={minerals.map((m) => ({ value: m.id, label: `${m.name} (${m.code})` }))} />
          </Field>
          <Field label="Warehouse">
            <SelectInput value={form.warehouse_id} onChange={(v) => set('warehouse_id', v)} placeholder="Select warehouse…"
              options={warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          </Field>
          <Field label="Quantity (t)" hint={form.type === 'adjust' ? 'Use a negative number to reduce stock' : undefined}>
            <input className="input" type="number" step="any" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
          </Field>
          <Field label="Reference">
            <input className="input" value={form.reference} onChange={(e) => set('reference', e.target.value)} placeholder="e.g. delivery note #" />
          </Field>
          <Field label="Notes"><input className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save movement</button>
        </div>
      </form>
    </Modal>
  );
}

function TransferForm({ minerals, warehouses, onClose, onSaved }) {
  const [form, setForm] = useState({ mineral_id: '', from_warehouse_id: '', to_warehouse_id: '', quantity: '', date: todayISO(), notes: '' });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/inventory/transfer', {
        method: 'POST',
        body: {
          mineral_id: num(form.mineral_id), from_warehouse_id: num(form.from_warehouse_id),
          to_warehouse_id: num(form.to_warehouse_id), quantity: num(form.quantity), date: form.date, notes: form.notes,
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  const whOptions = warehouses.map((w) => ({ value: w.id, label: w.name }));
  return (
    <Modal title="Transfer between warehouses" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Mineral">
            <SelectInput value={form.mineral_id} onChange={(v) => set('mineral_id', v)} placeholder="Select mineral…"
              options={minerals.map((m) => ({ value: m.id, label: `${m.name} (${m.code})` }))} />
          </Field>
          <Field label="Date">
            <input className="input" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
          </Field>
          <Field label="From warehouse">
            <SelectInput value={form.from_warehouse_id} onChange={(v) => set('from_warehouse_id', v)} placeholder="Origin…" options={whOptions} />
          </Field>
          <Field label="To warehouse">
            <SelectInput value={form.to_warehouse_id} onChange={(v) => set('to_warehouse_id', v)} placeholder="Destination…" options={whOptions} />
          </Field>
          <Field label="Quantity (t)">
            <input className="input" type="number" step="any" min="0" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
          </Field>
          <Field label="Notes"><input className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Transfer</button>
        </div>
      </form>
    </Modal>
  );
}

function MovementsTab({ minerals, warehouses, refreshKey, onChanged }) {
  const { can } = useAuth();
  const [mineralId, setMineralId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const query = new URLSearchParams();
  if (mineralId) query.set('mineral_id', mineralId);
  if (warehouseId) query.set('warehouse_id', warehouseId);
  const { data, error, reload } = useLoad(
    () => api(`/inventory/movements?${query.toString()}`),
    [mineralId, warehouseId, refreshKey]
  );

  const remove = async (m) => {
    if (!window.confirm(`Delete this ${m.type} movement of ${fmtNum(m.quantity)} t ${m.mineral}?`)) return;
    try {
      await api(`/inventory/movements/${m.id}`, { method: 'DELETE' });
      reload();
      onChanged();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <>
      <div className="filters-row">
        <SelectInput value={mineralId} onChange={setMineralId} placeholder="All minerals"
          options={minerals.map((m) => ({ value: m.id, label: m.name }))} />
        <SelectInput value={warehouseId} onChange={setWarehouseId} placeholder="All warehouses"
          options={warehouses.map((w) => ({ value: w.id, label: w.name }))} />
      </div>
      {error && <div className="banner error">{error}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th><th>Type</th><th>Mineral</th><th>Warehouse</th>
              <th className="num">Quantity</th><th>Source</th><th>Reference</th><th>By</th>
              {can('manager') && <th />}
            </tr>
          </thead>
          <tbody>
            {(data || []).map((m) => (
              <tr key={m.id}>
                <td className="dim nowrap">{fmtDate(m.date)}</td>
                <td><Badge kind={MOVE_KIND[m.type]}>{MOVE_LABEL[m.type]}</Badge></td>
                <td className="strong">{m.mineral}</td>
                <td>{m.warehouse}</td>
                <td className="num">{m.type === 'out' ? '−' : m.quantity < 0 ? '' : '+'}{fmtNum(m.quantity)} t</td>
                <td className="dim">{m.source}</td>
                <td className="dim">{m.reference || '—'}</td>
                <td className="dim">{m.created_by_name || '—'}</td>
                {can('manager') && (
                  <td className="row-actions">
                    {(m.source === 'manual' || m.source === 'transfer') && (
                      <button className="btn small ghost" onClick={() => remove(m)}>Delete</button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {data && data.length === 0 && (
              <tr><td colSpan={9}><EmptyState>No movements match the filters.</EmptyState></td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function Stock() {
  const [tab, setTab] = useState('stock');
  const [modal, setModal] = useState(null); // 'movement' | 'transfer'
  const [refreshKey, setRefreshKey] = useState(0);
  const { data, error, loading, reload } = useLoad(() => api('/inventory/stock'), [refreshKey]);

  const bump = () => setRefreshKey((k) => k + 1);
  if (loading) return <div className="splash">Loading stock…</div>;
  if (error) return <div className="banner error">{error}</div>;

  const { warehouses, stock } = data;
  const minerals = stock;
  const totals = {
    qty: stock.filter((s) => s.unit === 't').reduce((a, s) => a + s.total, 0),
    otherUnits: stock.filter((s) => s.unit !== 't').reduce((a, s) => a + s.total, 0),
    value: stock.reduce((a, s) => a + s.value, 0),
  };

  return (
    <>
      <PageHeader
        title="Stock & Movements"
        sub="Current inventory by warehouse, with the full movement ledger"
        actions={
          <>
            <button className="btn" onClick={() => setModal('transfer')}>Transfer</button>
            <button className="btn primary" onClick={() => setModal('movement')}>Record movement</button>
          </>
        }
      />
      <div className="tabs">
        <button className={tab === 'stock' ? 'active' : ''} onClick={() => setTab('stock')}>Current stock</button>
        <button className={tab === 'movements' ? 'active' : ''} onClick={() => setTab('movements')}>Movements</button>
      </div>

      {tab === 'stock' ? (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Mineral</th>
                {warehouses.map((w) => <th key={w.id} className="num">{w.name}</th>)}
                <th className="num">Total</th>
                <th className="num">Min level</th>
                <th className="num">Value</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {stock.map((s) => (
                <tr key={s.id}>
                  <td><span className="strong">{s.name}</span> <span className="dim">({s.code})</span></td>
                  {warehouses.map((w) => (
                    <td key={w.id} className="num">{s.byWarehouse[w.id] ? fmtNum(s.byWarehouse[w.id]) : <span className="dim">—</span>}</td>
                  ))}
                  <td className="num strong">{fmtNum(s.total)} {s.unit}</td>
                  <td className="num dim">{s.min_stock ? fmtNum(s.min_stock) : '—'}</td>
                  <td className="num">{fmtMoney(s.value)}</td>
                  <td>{s.low ? <Badge kind="danger">LOW</Badge> : <Badge kind="ok">OK</Badge>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                {warehouses.map((w) => <td key={w.id} />)}
                <td className="num">{fmtNum(totals.qty)} t{totals.otherUnits > 0 ? ` + ${fmtNum(totals.otherUnits)} bags` : ''}</td>
                <td />
                <td className="num">{fmtMoney(totals.value)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <MovementsTab minerals={minerals} warehouses={warehouses} refreshKey={refreshKey} onChanged={bump} />
      )}

      {modal === 'movement' && (
        <MovementForm minerals={minerals} warehouses={warehouses} onClose={() => setModal(null)}
          onSaved={() => { setModal(null); bump(); reload(); }} />
      )}
      {modal === 'transfer' && (
        <TransferForm minerals={minerals} warehouses={warehouses} onClose={() => setModal(null)}
          onSaved={() => { setModal(null); bump(); reload(); }} />
      )}
    </>
  );
}
