import { lazy, Suspense, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, Badge, EmptyState, Menu, MenuLink, num, useOpenParam } from '../components/ui.jsx';
import { Collaboration } from '../components/hub.jsx';
import { fmtMoney, fmtNum, fmtDate, todayISO } from '../format.js';
import Attachments from '../components/Attachments.jsx';
import { DeleteRecord } from '../components/DeleteRecord.jsx';
// @react-pdf/renderer is ~1.2 MB and only matters once someone actually
// generates a document, so it is split out of the main bundle.
const InvoiceDocument = lazy(() => import('../components/InvoiceDocument.jsx'));

function InvoiceForm({ customers, onClose, onSaved }) {
  const [form, setForm] = useState({ customer_id: '', issue_date: todayISO(), due_date: '', notes: '', site_code: 'CA-STK-01' });
  const [items, setItems] = useState([{ description: '', quantity: '', unit_price: '' }]);
  const [error, setError] = useState(null);
  const { data: sites } = useLoad(() => api('/plan/sites'), []);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setItem = (i, k, v) => setItems((l) => l.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)));
  const total = items.reduce((a, it) => a + (Number(it.quantity) || 0) * (Number(it.unit_price) || 0), 0);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/invoices', {
        method: 'POST',
        body: {
          customer_id: num(form.customer_id), issue_date: form.issue_date, due_date: form.due_date || null, notes: form.notes,
          site_code: form.site_code,
          items: items.map((it) => ({ description: it.description, quantity: num(it.quantity), unit_price: num(it.unit_price) })),
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title="New invoice (standalone)" onClose={onClose} size="lg">
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Customer">
            <SelectInput value={form.customer_id} onChange={(v) => set('customer_id', v)} placeholder="Select customer…"
              options={customers.map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
          <Field label="Issue date"><input className="input" type="date" value={form.issue_date} onChange={(e) => set('issue_date', e.target.value)} /></Field>
          <Field label="Due date"><input className="input" type="date" value={form.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>
          {(sites || []).length > 1 && (
            <Field label="Site" hint="Revenue is scoped by site for the payment schedule">
              <SelectInput value={form.site_code} onChange={(v) => set('site_code', v)}
                options={(sites || []).map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` }))} />
            </Field>
          )}
          <Field label="Notes"><input className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        <div className="section-label">Line items</div>
        <table className="line-items-table">
          <thead><tr><th style={{ width: '46%' }}>Description</th><th>Quantity</th><th>Unit price</th><th className="num">Total</th><th /></tr></thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td><input className="input" value={it.description} onChange={(e) => setItem(i, 'description', e.target.value)} /></td>
                <td><input className="input" type="number" step="any" min="0" value={it.quantity} onChange={(e) => setItem(i, 'quantity', e.target.value)} /></td>
                <td><input className="input" type="number" step="any" min="0" value={it.unit_price} onChange={(e) => setItem(i, 'unit_price', e.target.value)} /></td>
                <td className="num" style={{ paddingLeft: 10 }}>{fmtMoney((Number(it.quantity) || 0) * (Number(it.unit_price) || 0))}</td>
                <td>
                  {items.length > 1 && (
                    <button type="button" className="btn small ghost" onClick={() => setItems((l) => l.filter((_, idx) => idx !== i))}>✕</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn small" onClick={() => setItems((l) => [...l, { description: '', quantity: '', unit_price: '' }])}>+ Add line</button>
        <div className="total-row"><span>Total</span><span>{fmtMoney(total)}</span></div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '10px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Create invoice</button>
        </div>
      </form>
    </Modal>
  );
}

function InvoiceDetail({ invoiceId, onClose, onChanged }) {
  const { can } = useAuth();
  const { data: inv, error, reload } = useLoad(() => api(`/invoices/${invoiceId}`), [invoiceId]);
  const [pay, setPay] = useState({ date: todayISO(), amount: '', method: 'bank_transfer', reference: '' });
  const [actionError, setActionError] = useState(null);
  const setP = (k, v) => setPay((f) => ({ ...f, [k]: v }));

  if (error) return <Modal title="Invoice" onClose={onClose}><div className="banner error">{error}</div></Modal>;
  if (!inv) return null;

  const balance = inv.total - inv.paid;

  const addPayment = async (e) => {
    e.preventDefault();
    setActionError(null);
    try {
      await api(`/invoices/${inv.id}/payments`, {
        method: 'POST',
        body: { date: pay.date, amount: num(pay.amount), method: pay.method, reference: pay.reference },
      });
      setPay({ date: todayISO(), amount: '', method: 'bank_transfer', reference: '' });
      reload();
      onChanged();
    } catch (err) {
      setActionError(err.message);
    }
  };

  const act = async (fn) => {
    setActionError(null);
    try {
      await fn();
      reload();
      onChanged();
    } catch (err) {
      setActionError(err.message);
    }
  };

  return (
    <Modal title={inv.invoice_number} onClose={onClose} size="lg">
      <dl className="kv">
        <dt>Status</dt>
        <dd><StatusBadge status={inv.status} /> {inv.overdue && <Badge kind="danger">overdue</Badge>}</dd>
        <dt>Customer</dt><dd>{inv.customer}</dd>
        {inv.order_number && (<><dt>Order</dt><dd><span className="id">{inv.order_number}</span></dd></>)}
        {inv.customer_po && (<><dt>Customer PO</dt><dd>{inv.customer_po}</dd></>)}
        <dt>Issued</dt><dd>{fmtDate(inv.issue_date)}</dd>
        <dt>Due</dt><dd>{fmtDate(inv.due_date)}</dd>
        <dt>Balance</dt><dd>{fmtMoney(balance)} of {fmtMoney(inv.total)}</dd>
      </dl>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Description</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Total</th></tr></thead>
          <tbody>
            {inv.items.map((it) => (
              <tr key={it.id}>
                <td>{it.description}</td>
                <td className="num">{fmtNum(it.quantity)}</td>
                <td className="num">{fmtMoney(it.unit_price)}</td>
                <td className="num">{fmtMoney(it.amount ?? it.quantity * it.unit_price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}>Total</td><td className="num">{fmtMoney(inv.total)}</td></tr></tfoot>
        </table>
      </div>

      <Attachments parentType="invoice" parentId={inv.id} locked={inv.status === 'paid'} canAttach={can('manager')} />

      <div className="section-label">Payments</div>
      {inv.payments.length === 0 ? (
        <div className="dim" style={{ fontSize: 12.5, marginBottom: 10 }}>No payments recorded.</div>
      ) : (
        <div className="table-wrap" style={{ marginBottom: 10 }}>
          <table className="table">
            <thead><tr><th>Date</th><th className="num">Amount</th><th>Method</th><th>Reference</th>{can('manager') && <th />}</tr></thead>
            <tbody>
              {inv.payments.map((p) => (
                <tr key={p.id}>
                  <td className="dim nowrap">{fmtDate(p.date)}</td>
                  <td className="num strong">{fmtMoney(p.amount)}</td>
                  <td className="dim">{(p.method || '—').replace('_', ' ')}</td>
                  <td className="dim">{p.reference || '—'}</td>
                  {can('manager') && (
                    <td className="row-actions">
                      <button className="btn small danger" onClick={() => {
                        if (window.confirm(`Delete the ${fmtMoney(p.amount)} payment of ${fmtDate(p.date)} on ${inv.invoice_number}? This can't be undone.`)) {
                          act(() => api(`/invoices/${inv.id}/payments/${p.id}`, { method: 'DELETE' }));
                        }
                      }}>Delete</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {can('manager') && inv.status !== 'void' && inv.status !== 'paid' && (
        <form onSubmit={addPayment}>
          <div className="section-label">Record payment</div>
          <div className="form-grid">
            <Field label="Date"><input className="input" type="date" value={pay.date} onChange={(e) => setP('date', e.target.value)} /></Field>
            <Field label="Amount" hint={`Outstanding: ${fmtMoney(balance)}`}>
              <input className="input" type="number" step="any" min="0" value={pay.amount} onChange={(e) => setP('amount', e.target.value)} />
            </Field>
            <Field label="Method">
              <SelectInput value={pay.method} onChange={(v) => setP('method', v)} options={[
                { value: 'bank_transfer', label: 'Bank transfer' }, { value: 'check', label: 'Check' },
                { value: 'cash', label: 'Cash' }, { value: 'other', label: 'Other' },
              ]} />
            </Field>
            <Field label="Reference"><input className="input" value={pay.reference} onChange={(e) => setP('reference', e.target.value)} /></Field>
          </div>
          {actionError && <div className="form-error">{actionError}</div>}
          <div className="modal-foot" style={{ padding: '0 0 14px', borderTop: 'none', justifyContent: 'space-between' }}>
            <span>
              {inv.payments.length === 0 && (
                <>
                  <button type="button" className="btn danger" title="Withdraws the invoice and its document; the number is never reused" onClick={() => {
                    if (window.confirm(`Void ${inv.invoice_number}? This can't be undone.`)) act(() => api(`/invoices/${inv.id}/void`, { method: 'POST' }));
                  }}>Void</button>
                </>
              )}
            </span>
            <button type="submit" className="btn primary">Record payment</button>
          </div>
        </form>
      )}
      {actionError && !can('manager') && <div className="form-error">{actionError}</div>}
      <Collaboration entityType="invoice" entityId={invoiceId} />
      {can('admin') && (
        <div className="delete-row">
          <DeleteRecord
            inline path={`/invoices/${inv.id}`} label={inv.invoice_number}
            what={`The invoice, whatever its status (${inv.status}), with its lines${inv.payments.length ? `, its ${inv.payments.length} recorded payment${inv.payments.length === 1 ? '' : 's'}` : ''} and attached files. Its PDF stays in Documents. To take it off the books but keep the record, use Void instead.`}
            onDeleted={() => { onChanged(); onClose(); }}
          />
        </div>
      )}
    </Modal>
  );
}

export default function Invoices() {
  const { can } = useAuth();
  const { data, error, reload } = useLoad(() => api('/invoices'));
  const { data: customers } = useLoad(() => api('/customers'));
  const [searchParams, setSearchParams] = useSearchParams();
  const [openId, setOpenId, closeOpen] = useOpenParam(searchParams, setSearchParams);
  const [creating, setCreating] = useState(false);
  const [docFor, setDocFor] = useState(null); // the invoice whose PDF we are generating

  return (
    <>
      <PageHeader
        title="Invoices"
        sub="Billing and payment tracking; create invoices from orders or standalone"
        actions={can('manager') && (
          <>
            <Menu label="Export">
              <MenuLink href="/api/backup/quickbooks/invoices.csv" title="QB invoices CSV"
                note="Every invoice with its line items, ready for QuickBooks" />
              <MenuLink href="/api/backup/quickbooks/payments.csv" title="QB payments CSV"
                note="Every payment received, ready for QuickBooks" />
            </Menu>
            <button className="btn primary" onClick={() => setCreating(true)} disabled={!customers}>New invoice</button>
          </>
        )}
      />
      {error && <div className="banner error">{error}</div>}
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Invoice #</th><th>Order</th><th>Customer</th><th>Issued</th><th>Due</th>
              <th className="num">Total</th><th className="num">Paid</th><th className="num">Balance</th><th>Status</th>
              <th>Document</th>
            </tr>
          </thead>
          <tbody>
            {(data || []).map((i) => (
              <tr key={i.id} className="clickable" onClick={() => setOpenId(i.id)}>
                <td className="strong nowrap"><span className="id">{i.invoice_number}</span></td>
                <td className="dim nowrap">{i.order_number ? <span className="id">{i.order_number}</span> : '—'}</td>
                <td>{i.customer}</td>
                <td className="dim nowrap">{fmtDate(i.issue_date)}</td>
                <td className={`nowrap ${i.overdue ? 'strong' : 'dim'}`} style={i.overdue ? { color: 'var(--danger-ink)' } : {}}>
                  {fmtDate(i.due_date)}
                </td>
                <td className="num">{fmtMoney(i.total)}</td>
                <td className="num">{fmtMoney(i.paid)}</td>
                <td className="num strong">{fmtMoney(i.total - i.paid)}</td>
                <td><StatusBadge status={i.status} /> {i.overdue && <Badge kind="danger">overdue</Badge>}</td>
                <td className="row-actions">
                  {i.status !== 'void' && (
                    <button
                      className="btn small"
                      onClick={(e) => { e.stopPropagation(); setDocFor(i); }}
                      title="Generate, preview and issue the branded invoice PDF"
                    >
                      Generate
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {data && data.length === 0 && <tr><td colSpan={10}><EmptyState>No invoices yet.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>
      {openId && <InvoiceDetail invoiceId={openId} onClose={closeOpen} onChanged={reload} />}
      {docFor && (
        <Suspense fallback={null}>
          <InvoiceDocument invoice={docFor} onClose={() => setDocFor(null)} onChanged={reload} />
        </Suspense>
      )}
      {creating && customers && (
        <InvoiceForm customers={customers} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />
      )}
    </>
  );
}
