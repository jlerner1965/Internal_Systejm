import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, Badge, EmptyState, num } from '../components/ui.jsx';
import { fmtMoney, fmtDate, todayISO } from '../format.js';
import Attachments, { uploadDocument } from '../components/Attachments.jsx';

const CATEGORIES = ['Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating'];

function requirementLabel(e) {
  if (e.requirement.count === 0) return 'Auto-approved tier';
  const admins = e.requirement.minAdmin > 0 ? ` (≥${e.requirement.minAdmin} executive)` : '';
  return `${e.approvedCount}/${e.requirement.count} approvals${admins}`;
}

function BudgetMeters({ budgets }) {
  return (
    <div className="budget-grid">
      {budgets.categories.map((b) => {
        const committed = b.spent + b.pending;
        const pct = b.budget ? Math.min((b.spent / b.budget) * 100, 100) : 0;
        const over = b.budget !== null && committed > b.budget + 1e-9;
        const state = b.budget === null ? 'ok' : b.spent > b.budget ? 'over' : b.spent > b.budget * 0.85 ? 'warn' : 'ok';
        return (
          <div className="budget-cell" key={b.category}>
            <div className="budget-head">
              <span className="t">{b.category}</span>
              {over && <Badge kind="danger">over budget</Badge>}
            </div>
            <div className={`meter ${state}`}><i style={{ width: `${pct}%` }} /></div>
            <div className="budget-nums">
              <span>{fmtMoney(b.spent)} approved{b.pending > 0 ? ` · ${fmtMoney(b.pending)} pending` : ''}</span>
              <span className="dim">{b.budget !== null ? `of ${fmtMoney(b.budget)}` : 'no budget set'}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ExpenseForm({ onClose, onSaved }) {
  const [form, setForm] = useState({
    date: todayISO(), vendor: '', category: 'Other Operating', amount: '', purpose: '', site_code: 'CA-STK-01', receipt_ref: '',
  });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    let saved;
    try {
      saved = await api('/expenses', { method: 'POST', body: { ...form, amount: num(form.amount) } });
    } catch (err) {
      setError(err.message);
      setBusy(false);
      return;
    }
    let warning = null;
    for (const file of files) {
      try {
        await uploadDocument('expense', saved.id, file);
      } catch (err) {
        warning = `the document upload failed (${err.message}) — open the expense to attach it`;
        break;
      }
    }
    setBusy(false);
    onSaved(saved, warning);
  };

  const amt = Number(form.amount) || 0;
  const tierHint =
    amt > 10000 || (form.category === 'Equipment' && amt > 2500)
      ? 'Executive tier: 3 approvers, at least 2 executives, written justification required'
      : amt > 2500 ? 'Two approvers required'
      : amt >= 500 ? 'One approver required'
      : amt > 0 ? 'Auto-approved (subject to budget availability)' : '';

  return (
    <Modal title="Submit expense" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Date"><input className="input" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>
          <Field label="Vendor"><input className="input" value={form.vendor} onChange={(e) => set('vendor', e.target.value)} /></Field>
          <Field label="Category">
            <SelectInput value={form.category} onChange={(v) => set('category', v)} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
          </Field>
          <Field label="Amount (USD)" hint={tierHint}>
            <input className="input" type="number" step="any" min="0" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
          <Field label="Site / location code"><input className="input" value={form.site_code} onChange={(e) => set('site_code', e.target.value)} /></Field>
          <Field label="Receipt / invoice ref" hint="Itemized receipt or invoice reference (policy §5)">
            <input className="input" value={form.receipt_ref} onChange={(e) => set('receipt_ref', e.target.value)} />
          </Field>
          <Field label="Receipt photo / PDF" hint="Photos are compressed automatically; attaches after submit">
            <input className="input" type="file" multiple accept="image/*,application/pdf"
              onChange={(e) => setFiles(Array.from(e.target.files || []))} />
          </Field>
          <Field label="Business purpose / justification">
            <textarea className="input full" value={form.purpose} onChange={(e) => set('purpose', e.target.value)}
              placeholder="Clear business purpose; for capital equipment, link the purchase to the operating model or budget" />
          </Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for approval'}</button>
        </div>
      </form>
    </Modal>
  );
}

function BudgetsModal({ month, budgets, onClose, onSaved }) {
  const [values, setValues] = useState(Object.fromEntries(budgets.categories.map((b) => [b.category, b.budget ?? ''])));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const category of CATEGORIES) {
        const raw = values[category];
        await api('/budgets', {
          method: 'PUT',
          body: { month, category, amount: raw === '' ? null : num(raw) },
        });
      }
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Monthly budgets — ${month}`} onClose={onClose}>
      <p className="dim" style={{ fontSize: 12.5, marginTop: 0 }}>
        Per policy §7: expenses exceeding the remaining monthly budget in their category require executive override approval.
        Leave a field empty for no budget cap.
      </p>
      {CATEGORIES.map((category) => (
        <Field key={category} label={category}>
          <input className="input" type="number" step="any" min="0" value={values[category]}
            onChange={(e) => setValues((v) => ({ ...v, [category]: e.target.value }))} />
        </Field>
      ))}
      {error && <div className="form-error">{error}</div>}
      <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save budgets'}</button>
      </div>
    </Modal>
  );
}

function ExpenseDetail({ expense, onClose, onChanged }) {
  const { user, can } = useAuth();
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);

  const alreadyVoted = expense.approvals.some((a) => a.approver === user.full_name);
  const canDecide = can('manager') && expense.status === 'pending' && expense.submitted_by_name !== user.full_name && !alreadyVoted;

  const act = async (path, body) => {
    setError(null);
    try {
      await api(path, { method: 'POST', body });
      onChanged();
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={`${expense.expense_number} — ${expense.vendor}`} onClose={onClose}>
      <dl className="kv">
        <dt>Status</dt>
        <dd>
          <StatusBadge status={expense.status} />{' '}
          {expense.status === 'pending' && <span className="dim">{requirementLabel(expense)}</span>}
          {expense.requirement.overBudget && <Badge kind="danger">over budget — executive override needed</Badge>}
          {expense.status === 'pending' && expense.escalated && <Badge kind="danger">pending over 48h — escalated (policy §6)</Badge>}
        </dd>
        {expense.requirement.series && (
          <>
            <dt>Related series</dt>
            <dd style={{ fontWeight: 400 }}>
              {expense.requirement.series.entries} entries to this vendor in this category within 7 days total{' '}
              {fmtMoney(expense.requirement.series.total)} — approved at the combined tier (policy §4).
            </dd>
          </>
        )}
        <dt>Date</dt><dd>{fmtDate(expense.date)}</dd>
        <dt>Category</dt><dd>{expense.category}</dd>
        <dt>Amount</dt><dd>{fmtMoney(expense.amount)}</dd>
        <dt>Site</dt><dd>{expense.site_code}</dd>
        <dt>Receipt ref</dt><dd>{expense.receipt_ref || '—'}</dd>
        <dt>Submitted by</dt><dd>{expense.submitted_by_name}</dd>
        <dt>Purpose</dt><dd style={{ fontWeight: 400 }}>{expense.purpose}</dd>
      </dl>
      {expense.approvals.length > 0 && (
        <>
          <div className="section-label">Approval history</div>
          <ul className="mini-list" style={{ marginBottom: 12 }}>
            {expense.approvals.map((a, i) => (
              <li key={i}>
                <div className="who">
                  <div className="t">{a.approver} <span className="dim">({a.approver_role})</span></div>
                  {a.comment && <div className="s">{a.comment}</div>}
                </div>
                <span>
                  <Badge kind={a.decision === 'approved' ? 'ok' : 'danger'}>{a.decision}</Badge>
                  {!!a.override && <Badge kind="warn">override</Badge>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Attachments parentType="expense" parentId={expense.id} locked={expense.status === 'approved'} />
      {error && <div className="form-error">{error}</div>}
      {canDecide && !rejecting && (
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button className="btn danger" onClick={() => setRejecting(true)}>Reject…</button>
          <button className="btn primary" onClick={() => act(`/expenses/${expense.id}/approve`, {})}>Approve</button>
        </div>
      )}
      {canDecide && rejecting && (
        <div style={{ paddingBottom: 14 }}>
          <Field label="Rejection reason (required, returned to the submitter)">
            <textarea className="input" value={comment} onChange={(e) => setComment(e.target.value)} autoFocus />
          </Field>
          <div className="modal-foot" style={{ padding: 0, borderTop: 'none' }}>
            <button className="btn" onClick={() => setRejecting(false)}>Back</button>
            <button className="btn danger" onClick={() => act(`/expenses/${expense.id}/reject`, { comment })}>Confirm rejection</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function Expenses() {
  const { can } = useAuth();
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [status, setStatus] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [openExpense, setOpenExpense] = useState(null);
  const [notice, setNotice] = useState(null);

  const query = new URLSearchParams({ month });
  if (status) query.set('status', status);
  const { data: expenses, error, reload } = useLoad(() => api(`/expenses?${query.toString()}`), [month, status]);
  const { data: budgets, reload: reloadBudgets } = useLoad(() => api(`/budgets?month=${month}`), [month]);

  const refresh = () => {
    reload();
    reloadBudgets();
  };

  return (
    <>
      <PageHeader
        title="Expenses & Budgets"
        sub="Expense Authorization & Approval Policy v1.0 — coded categories, tiered approvals, monthly budget controls"
        actions={
          <>
            <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 'auto' }} />
            {can('manager') && (
              <>
                <a className="btn" href={`/api/backup/quickbooks/expenses.csv?month=${month}`} title="Approved expenses for this month, ready for QuickBooks">
                  QB expenses CSV
                </a>
                <a className="btn" href={`/api/backup/quickbooks/bank.csv?month=${month}`} title="Money in and out for this month as a bank-style feed (QuickBooks Online imports this under Transactions)">
                  QB bank feed
                </a>
              </>
            )}
            {can('manager') && <button className="btn" onClick={() => setEditingBudgets(true)} disabled={!budgets}>Set budgets</button>}
            <button className="btn primary" onClick={() => setSubmitting(true)}>Submit expense</button>
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner" style={{ background: 'var(--ok-bg)', color: 'var(--ok-ink)', border: '1px solid #bfe3cf' }}>{notice}</div>}

      {budgets && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-title">Monthly budget — {month} <span className="hint">approved spend vs budget per category</span></div>
          <div className="card-body"><BudgetMeters budgets={budgets} /></div>
        </div>
      )}

      <details className="policy-note">
        <summary>Approval matrix (policy §4)</summary>
        <ul>
          <li>Under $500 — auto-approved, subject to budget availability</li>
          <li>$500 – $2,500 — one approver (Site Lead or manager)</li>
          <li>$2,501 – $10,000 — two approvers</li>
          <li>Over $10,000, or capital equipment over $2,500 — three approvers, at least two executives, written justification</li>
          <li>No self-approval · over-budget spend requires executive override · rejected items return with an explanation</li>
          <li>Related purchases (same vendor &amp; category within 7 days) approve at the combined tier — splitting to dodge thresholds is prohibited</li>
          <li>Requests pending over 48 hours are flagged as escalated on every approver's queue and the dashboard</li>
        </ul>
      </details>

      <div className="filters-row">
        <SelectInput value={status} onChange={setStatus} placeholder="All statuses"
          options={['pending', 'approved', 'rejected'].map((s) => ({ value: s, label: s }))} />
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Expense #</th><th>Date</th><th>Vendor</th><th>Category</th>
              <th className="num">Amount</th><th>Site</th><th>Submitted by</th><th>Approvals</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(expenses || []).map((e) => (
              <tr key={e.id} className="clickable" onClick={() => setOpenExpense(e)}>
                <td className="strong">{e.expense_number}</td>
                <td className="dim">{fmtDate(e.date)}</td>
                <td>{e.vendor}</td>
                <td className="dim">{e.category}</td>
                <td className="num strong">{fmtMoney(e.amount)}</td>
                <td className="dim">{e.site_code}</td>
                <td className="dim">{e.submitted_by_name}</td>
                <td className="dim">{e.status === 'pending' ? requirementLabel(e) : e.approvals.length ? `${e.approvals.length} reviewed` : 'auto'}</td>
                <td>
                  <StatusBadge status={e.status} />{' '}
                  {e.status === 'pending' && e.requirement.overBudget && <Badge kind="danger">over budget</Badge>}
                  {e.status === 'pending' && e.escalated && <Badge kind="danger">48h — escalated</Badge>}
                  {e.status === 'pending' && e.requirement.series && <Badge kind="warn">series tier</Badge>}
                </td>
              </tr>
            ))}
            {expenses && expenses.length === 0 && <tr><td colSpan={9}><EmptyState>No expenses in this month.</EmptyState></td></tr>}
          </tbody>
        </table>
      </div>

      {submitting && (
        <ExpenseForm
          onClose={() => setSubmitting(false)}
          onSaved={(saved, warning) => {
            setSubmitting(false);
            const base = saved.status === 'approved'
              ? `${saved.expense_number} auto-approved (under $500, within budget).`
              : `${saved.expense_number} submitted — ${requirementLabel(saved)}.`;
            setNotice(warning ? `${base} Note: ${warning}.` : base);
            refresh();
          }}
        />
      )}
      {editingBudgets && budgets && (
        <BudgetsModal month={month} budgets={budgets} onClose={() => setEditingBudgets(false)}
          onSaved={() => { setEditingBudgets(false); refresh(); }} />
      )}
      {openExpense && (
        <ExpenseDetail expense={openExpense} onClose={() => setOpenExpense(null)} onChanged={refresh} />
      )}
    </>
  );
}
