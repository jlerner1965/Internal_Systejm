import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, Modal, Field, SelectInput, Badge, SourceBadge, SOURCE_OPTIONS, EmptyState, Menu, MenuLink, num,
} from '../components/ui.jsx';
import { fmtMoney, todayISO } from '../format.js';

// The Plan module: the structured planning tables that used to live only in
// the Excel operating model. Tables only — scenarios and forecasting stay in
// Excel; money is approved in Expenses; books are in QuickBooks.

function SourceCells({ row, set, canEdit }) {
  if (!canEdit) return <><td><SourceBadge status={row.source_status} /></td><td className="dim" style={{ maxWidth: 260 }}>{row.source_note || '—'}</td></>;
  return (
    <>
      <td>
        <SelectInput value={row.source_status} onChange={(v) => set('source_status', v)} options={SOURCE_OPTIONS} />
      </td>
      <td>
        <input className="input" value={row.source_note || ''} placeholder="where this number comes from"
          onChange={(e) => set('source_note', e.target.value)} />
      </td>
    </>
  );
}

function InputsCard({ site, inputs, onSaved }) {
  const { can } = useAuth();
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState(inputs);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRows(inputs), [inputs]);

  const set = (key, k, v) => setRows((all) => all.map((r) => (r.input_key === key ? { ...r, [k]: v } : r)));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/plan/${site}/inputs`, {
        method: 'PUT',
        body: { inputs: rows.map((r) => ({ input_key: r.input_key, value: r.value, unit: r.unit, source_status: r.source_status, source_note: r.source_note })) },
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-title">
        Site inputs <span className="hint">one record per site — the operating model’s ground truth</span>
        {can('manager') && !editing && <button className="btn small ghost" onClick={() => setEditing(true)}>Edit</button>}
      </div>
      <div className="card-body table-wrap">
        {error && <div className="banner error">{error}</div>}
        <table className="table">
          <thead><tr><th>Input</th><th className="num">Value</th><th>Unit</th><th>Source</th><th>Source note</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.input_key}>
                <td className="strong">{r.label}</td>
                <td className="num">
                  {editing
                    ? <input className="input" style={{ maxWidth: 120 }} value={r.value ?? ''} onChange={(e) => set(r.input_key, 'value', e.target.value)} />
                    : r.value ?? <SourceBadge status="needs_number" />}
                </td>
                <td className="dim">{r.unit}</td>
                <SourceCells row={r} canEdit={editing} set={(k, v) => set(r.input_key, k, v)} />
              </tr>
            ))}
          </tbody>
        </table>
        {editing && (
          <div className="modal-foot" style={{ padding: '10px 0 2px', borderTop: 'none' }}>
            <button className="btn" onClick={() => { setEditing(false); setRows(inputs); setError(null); }}>Cancel</button>
            <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save inputs'}</button>
          </div>
        )}
      </div>
    </div>
  );
}

function MarketsCard({ site, markets, onSaved }) {
  const { can } = useAuth();
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState(markets);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRows(markets), [markets]);

  const set = (i, k, v) => setRows((all) => all.map((r, idx) => (idx === i ? { ...r, [k]: v } : r)));
  const total = rows.reduce((acc, r) => acc + (Number(r.pct_tons) || 0), 0);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/plan/${site}/markets`, {
        method: 'PUT',
        body: { markets: rows.map((r) => ({ market: r.market, pct_tons: num(r.pct_tons) ?? 0, price_per_ton: r.price_per_ton === '' ? null : num(r.price_per_ton), source_status: r.source_status, source_note: r.source_note })) },
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-title">
        Markets &amp; price points <span className="hint">% of tons must total 100</span>
        {can('manager') && !editing && <button className="btn small ghost" onClick={() => setEditing(true)}>Edit</button>}
      </div>
      <div className="card-body table-wrap">
        {error && <div className="banner error">{error}</div>}
        <table className="table">
          <thead><tr><th>Market</th><th className="num">% of tons</th><th className="num">$ / ton</th><th>Source</th><th>Source note</th>{editing && <th />}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="strong">
                  {editing ? <input className="input" value={r.market} onChange={(e) => set(i, 'market', e.target.value)} /> : r.market}
                </td>
                <td className="num">
                  {editing ? <input className="input" style={{ maxWidth: 90 }} type="number" value={r.pct_tons} onChange={(e) => set(i, 'pct_tons', e.target.value)} /> : `${r.pct_tons}%`}
                </td>
                <td className="num">
                  {editing
                    ? <input className="input" style={{ maxWidth: 110 }} type="number" value={r.price_per_ton ?? ''} onChange={(e) => set(i, 'price_per_ton', e.target.value)} />
                    : r.price_per_ton !== null ? fmtMoney(r.price_per_ton) : <SourceBadge status="needs_number" />}
                </td>
                <SourceCells row={r} canEdit={editing} set={(k, v) => set(i, k, v)} />
                {editing && <td className="row-actions"><button className="btn small ghost" onClick={() => setRows((all) => all.filter((_, idx) => idx !== i))}>Remove</button></td>}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={editing ? 6 : 5}><EmptyState>No markets defined yet.</EmptyState></td></tr>}
          </tbody>
        </table>
        {editing && (
          <div className="modal-foot" style={{ padding: '10px 0 2px', borderTop: 'none', justifyContent: 'space-between' }}>
            <span className="dim" style={{ fontSize: 12.5 }}>
              Total: {total}% {Math.abs(total - 100) > 1e-6 && <Badge kind="danger">must equal 100%</Badge>}
              {' '}<button className="btn small ghost" onClick={() => setRows((all) => [...all, { market: '', pct_tons: 0, price_per_ton: '', source_status: 'needs_number', source_note: '' }])}>Add market</button>
            </span>
            <span>
              <button className="btn" onClick={() => { setEditing(false); setRows(markets); setError(null); }}>Cancel</button>{' '}
              <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save markets'}</button>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function ScheduleCard({ site, schedule, onSaved }) {
  const { can } = useAuth();
  const [editingRow, setEditingRow] = useState(null); // null | {} for new | row
  const [error, setError] = useState(null);

  const remove = async (row) => {
    if (!window.confirm(`Remove "${row.item}" from the schedule?`)) return;
    try {
      await api(`/plan/${site}/equipment/${row.id}`, { method: 'DELETE' });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-title">
        Equipment schedule <span className="hint">planned buildout — each line links to the expense that pays for it</span>
        {can('manager') && <button className="btn small ghost" onClick={() => setEditingRow({})}>Add line</button>}
      </div>
      <div className="card-body table-wrap">
        {error && <div className="banner error">{error}</div>}
        <table className="table">
          <thead><tr><th>Item</th><th>Planned month</th><th className="num">Cost</th><th>Source</th><th>Linked expense</th><th>Source note</th>{can('manager') && <th />}</tr></thead>
          <tbody>
            {schedule.map((r) => (
              <tr key={r.id}>
                <td className="strong">{r.item}</td>
                <td className="dim">{r.planned_month || '—'}</td>
                <td className="num">{r.cost !== null ? fmtMoney(r.cost) : <SourceBadge status="needs_number" />}</td>
                <td><SourceBadge status={r.source_status} note={r.source_note} /></td>
                <td className="dim">
                  {r.expense_number ? <>{r.expense_number} <Badge kind={r.expense_status === 'approved' ? 'ok' : 'muted'}>{r.expense_status}</Badge></> : '—'}
                </td>
                <td className="dim" style={{ maxWidth: 280 }}>{r.source_note || '—'}</td>
                {can('manager') && (
                  <td className="row-actions">
                    <button className="btn small ghost" onClick={() => setEditingRow(r)}>Edit</button>
                    <button className="btn small ghost" onClick={() => remove(r)}>Remove</button>
                  </td>
                )}
              </tr>
            ))}
            {schedule.length === 0 && <tr><td colSpan={7}><EmptyState>No planned equipment yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {editingRow && (
        <ScheduleRowModal site={site} row={editingRow} onClose={() => setEditingRow(null)}
          onSaved={() => { setEditingRow(null); onSaved(); }} />
      )}
    </div>
  );
}

function ScheduleRowModal({ site, row, onClose, onSaved }) {
  const isNew = !row.id;
  const [form, setForm] = useState({
    item: row.item || '', planned_month: row.planned_month || '', cost: row.cost ?? '',
    source_status: row.source_status || 'needs_number', source_note: row.source_note || '', expense_id: row.expense_id || '',
  });
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const body = { ...form, cost: form.cost === '' ? null : num(form.cost), expense_id: form.expense_id === '' ? null : num(form.expense_id), planned_month: form.planned_month || null };
      await api(isNew ? `/plan/${site}/equipment` : `/plan/${site}/equipment/${row.id}`, { method: isNew ? 'POST' : 'PUT', body });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={isNew ? 'Add schedule line' : `Edit — ${row.item}`} onClose={onClose}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Item"><input className="input" value={form.item} onChange={(e) => set('item', e.target.value)} autoFocus /></Field>
          <Field label="Planned month"><input className="input" type="month" value={form.planned_month} onChange={(e) => set('planned_month', e.target.value)} /></Field>
          <Field label="Cost (USD)"><input className="input" type="number" step="any" min="0" value={form.cost} onChange={(e) => set('cost', e.target.value)} /></Field>
          <Field label="Source status"><SelectInput value={form.source_status} onChange={(v) => set('source_status', v)} options={SOURCE_OPTIONS} /></Field>
          <Field label="Linked expense id" hint="The expense that pays for this line, once it exists"><input className="input" type="number" value={form.expense_id} onChange={(e) => set('expense_id', e.target.value)} /></Field>
          <Field label="Source note"><input className="input" value={form.source_note} onChange={(e) => set('source_note', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{isNew ? 'Add' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ObligationCard({ site, obligation, onSaved }) {
  const { can } = useAuth();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);

  const startEdit = () => {
    setForm({
      fob_cargo_total: obligation.fob_cargo_total, ocean_freight_total: obligation.ocean_freight_total,
      source_status: obligation.source_status, source_note: obligation.source_note || '',
    });
    setEditing(true);
  };
  const save = async () => {
    setError(null);
    try {
      await api(`/plan/${site}/obligation`, {
        method: 'PUT',
        body: { ...form, fob_cargo_total: num(form.fob_cargo_total) ?? 0, ocean_freight_total: num(form.ocean_freight_total) ?? 0 },
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-title">
        FOB &amp; freight obligation
        <span className="hint">drawdown = approved FOB &amp; Freight expenses; only the two opening totals are inputs</span>
        {can('manager') && !editing && <button className="btn small ghost" onClick={startEdit}>Edit totals</button>}
      </div>
      <div className="card-body">
        {error && <div className="banner error">{error}</div>}
        {!editing ? (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                <tr><td>FOB cargo total</td><td className="num strong">{fmtMoney(obligation.fob_cargo_total)}</td>
                  <td rowSpan={3} style={{ verticalAlign: 'top' }}><SourceBadge status={obligation.source_status} note={obligation.source_note} /> <span className="dim" style={{ fontSize: 12 }}>{obligation.source_note}</span></td></tr>
                <tr><td>Ocean freight total</td><td className="num strong">{fmtMoney(obligation.ocean_freight_total)}</td></tr>
                <tr><td className="strong">Total obligation</td><td className="num strong">{fmtMoney(obligation.total)}</td></tr>
                <tr><td>Drawn down (approved FOB &amp; Freight expenses)</td><td className="num">{fmtMoney(obligation.drawdown)}</td><td /></tr>
                <tr><td className="strong">Running balance</td><td className="num strong">{fmtMoney(obligation.balance)}</td><td /></tr>
              </tbody>
            </table>
            {obligation.monthly.length > 0 && (
              <>
                <div className="section-label" style={{ marginTop: 10 }}>Monthly drawdown</div>
                <table className="table">
                  <thead><tr><th>Month</th><th className="num">Approved FOB &amp; Freight</th><th className="num">Balance after</th></tr></thead>
                  <tbody>
                    {(() => {
                      let bal = obligation.total;
                      return obligation.monthly.map((m) => {
                        bal -= m.amount;
                        return <tr key={m.month}><td>{m.month}</td><td className="num">{fmtMoney(m.amount)}</td><td className="num">{fmtMoney(bal)}</td></tr>;
                      });
                    })()}
                  </tbody>
                </table>
              </>
            )}
          </div>
        ) : (
          <div className="form-grid">
            <Field label="FOB cargo total"><input className="input" type="number" step="any" value={form.fob_cargo_total} onChange={(e) => setForm((f) => ({ ...f, fob_cargo_total: e.target.value }))} /></Field>
            <Field label="Ocean freight total"><input className="input" type="number" step="any" value={form.ocean_freight_total} onChange={(e) => setForm((f) => ({ ...f, ocean_freight_total: e.target.value }))} /></Field>
            <Field label="Source status"><SelectInput value={form.source_status} onChange={(v) => setForm((f) => ({ ...f, source_status: v }))} options={SOURCE_OPTIONS} /></Field>
            <Field label="Source note"><input className="input" value={form.source_note} onChange={(e) => setForm((f) => ({ ...f, source_note: e.target.value }))} /></Field>
            <div className="modal-foot" style={{ padding: 0, borderTop: 'none' }}>
              <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
              <button className="btn primary" onClick={save}>Save totals</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function PlanVsActualCard({ site }) {
  const [months, setMonths] = useState(6);
  const { data } = useLoad(() => api(`/plan/${site}/actual?months=${months}`), [site, months]);
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-title">
        Plan vs actual <span className="hint">per category per month — budget vs approved vs paid (the weekly budget dashboard)</span>
        <SelectInput value={String(months)} onChange={(v) => setMonths(Number(v))}
          options={[3, 6, 12].map((n) => ({ value: String(n), label: `${n} months` }))} />
      </div>
      <div className="card-body table-wrap">
        <table className="table">
          <thead><tr><th>Month</th><th>Category</th><th className="num">Budget</th><th className="num">Approved</th><th className="num">Paid</th><th>Source</th></tr></thead>
          <tbody>
            {(data?.months || []).flatMap((m) =>
              m.categories
                .filter((c) => c.budget !== null || c.approved > 0 || c.pending > 0)
                .map((c, i) => (
                  <tr key={`${m.month}-${c.category}`}>
                    <td className="dim">{i === 0 ? m.month : ''}</td>
                    <td>{c.category}</td>
                    <td className="num">{c.budget !== null ? fmtMoney(c.budget) : '—'}</td>
                    <td className={`num ${c.enforced && c.approved > c.budget + 1e-9 ? 'strong' : ''}`}>
                      {fmtMoney(c.approved)}
                      {c.enforced && c.approved > c.budget + 1e-9 && <> <Badge kind="danger">over</Badge></>}
                    </td>
                    <td className="num">{fmtMoney(c.paid)}</td>
                    <td><SourceBadge status={c.source_status} note={c.source_note} /></td>
                  </tr>
                ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Plan() {
  const { can } = useAuth();
  const [site, setSite] = useState('CA-STK-01');
  const { data: sites } = useLoad(() => api('/plan/sites'), []);
  const { data: plan, error, reload } = useLoad(() => api(`/plan/${site}`), [site]);
  const [month, setMonth] = useState(todayISO().slice(0, 7));

  return (
    <>
      <PageHeader
        title="Plan & payment schedule"
        sub={`Each site’s agreed planning numbers, and the monthly payment schedule${can('manager') ? '' : ', which managers download'} — money is approved in Expenses; books are in QuickBooks; scenarios stay in Excel`}
        actions={
          <>
            {(sites || []).length > 1 && (
              <SelectInput value={site} onChange={setSite} options={(sites || []).map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` }))} />
            )}
            {/* The month only picks the payment schedule, so it comes with it. */}
            {can('manager') && (
              <>
                <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 'auto' }}
                  aria-label="Month of the payment schedule" />
                <Menu label="Payment schedule">
                  <MenuLink href={`/api/plan/${site}/payment-schedule.xlsx?month=${month}`} title="Payment schedule XLSX"
                    note="Approved expenses by vendor, receipts and the month’s shortfall or surplus, as a spreadsheet" />
                  <MenuLink href={`/api/plan/${site}/payment-schedule.csv?month=${month}`} title="Payment schedule CSV"
                    note="The same schedule as a CSV file" />
                </Menu>
              </>
            )}
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}
      {plan && (
        <>
          <InputsCard site={site} inputs={plan.inputs} onSaved={reload} />
          <MarketsCard site={site} markets={plan.markets} onSaved={reload} />
          <ScheduleCard site={site} schedule={plan.equipment_schedule} onSaved={reload} />
          <ObligationCard site={site} obligation={plan.obligation} onSaved={reload} />
          <PlanVsActualCard site={site} />
        </>
      )}
    </>
  );
}
