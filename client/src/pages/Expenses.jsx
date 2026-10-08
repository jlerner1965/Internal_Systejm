// Expenses & Budgets — the spend log. What the company spent, on what, with
// the receipt. Log it and it is on the books: nothing waits for an approval.
// Spend at or over the review figure (Settings → Notify) emails whoever asked
// to hear about it. Anything can be edited in place; drafts hold a place for
// figures still to come. Budgets show the month's spend against each
// category's cap — red when over, blocking nothing — and, in its months, a
// budget set out line by line (the Q4 2026 marketing budget).
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, Badge, SourceBadge,
  EmptyState, Menu, MenuLink, num,
} from '../components/ui.jsx';
import { fmtMoney, fmtDate, fmtMonth, monthLabel, monthName, todayISO, personName } from '../format.js';
import Attachments, { uploadDocument } from '../components/Attachments.jsx';
import ImportDialog from '../components/ImportDialog.jsx';

const CATEGORIES = ['Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating'];

// What a link may fill in on a new entry (?new=1&vendor=…) — the Google Ads
// page hands over the vendor, category, amount and purpose it has worked out.
// Only filled in: a person still reads the form and logs it.
const PRESET_KEYS = ['new', 'vendor', 'category', 'date', 'amount', 'purpose'];

function presetFrom(params) {
  if (params.get('new') !== '1') return null;
  const p = {};
  if (params.get('vendor')) p.vendor = params.get('vendor').slice(0, 120);
  if (CATEGORIES.includes(params.get('category'))) p.category = params.get('category');
  if (/^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '')) p.date = params.get('date');
  if (Number(params.get('amount')) > 0) p.amount = String(Math.round(Number(params.get('amount')) * 100) / 100);
  if (params.get('purpose')) p.purpose = params.get('purpose').slice(0, 500);
  return p;
}

// A budget is one fixed amount per category (for the site), the same every
// month until a manager changes it; the meters set this month's spend against
// it. A category with no budget has no cap.
function BudgetMeters({ budgets }) {
  return (
    <div className="budget-grid">
      {budgets.categories.map((b) => {
        const pct = b.enforced && b.budget ? Math.min((b.spent / b.budget) * 100, 100) : 0;
        const over = b.enforced && b.spent > b.budget + 1e-9;
        const state = !b.enforced ? 'ok' : over ? 'over' : b.spent > b.budget * 0.85 ? 'warn' : 'ok';
        return (
          <div className="budget-cell" key={b.category}
            title={b.updated_by_name ? `Budget set ${fmtDate(b.updated_at)} by ${personName(b.updated_by_name)}` : b.updated_at ? 'Carried over from the monthly budgets' : undefined}>
            <div className="budget-head">
              <span className="t">{b.category}</span>
              {over && <Badge kind="danger">over budget</Badge>}
            </div>
            <div className={`meter ${state}`}><i style={{ width: `${pct}%` }} /></div>
            <div className="budget-nums">
              <span>{fmtMoney(b.spent)} spent</span>
              <span className="dim">{b.budget !== null ? `of ${fmtMoney(b.budget)} a month` : 'no budget set'}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// A budget set out line by line over a run of months (budget_plans: James's
// Q4 2026 marketing budget), shown in any of its months under the meters.
// Each month's plan is set against the spend logged under its category on
// every site, and the whole against the total, reserve included; the lines
// behind it fold away. The reserve has no months, so a month over its plan
// is amber, not red: the reserve may be paying. It is read here, not edited:
// a new version comes as a new package.
function BudgetPlan({ plan }) {
  const [first, last] = [plan.first_month, plan.last_month];
  const count = plan.groups.reduce((n, g) => n + g.lines.length, 0);
  const thisMonth = todayISO().slice(0, 7);
  const overall = plan.logged_total > plan.total + 1e-9;
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-title">
        {plan.title}
        <span className="hint">
          {fmtMonth(first)} – {fmtMonth(last)} · {fmtMoney(plan.total)}, a {fmtMoney(plan.reserve)} reserve included · {plan.approval} · set against spend logged under {plan.category}, every site
        </span>
      </div>
      <div className="card-body">
        <div className="budget-grid">
          <div className="budget-cell">
            <div className="budget-head">
              <span className="t">The quarter</span>
              {overall && <Badge kind="danger">over budget</Badge>}
            </div>
            <div className={`meter ${overall ? 'over' : plan.logged_total > plan.total * 0.85 ? 'warn' : 'ok'}`}>
              <i style={{ width: `${plan.total ? Math.min((plan.logged_total / plan.total) * 100, 100) : 0}%` }} />
            </div>
            <div className="budget-nums">
              <span>{fmtMoney(plan.logged_total)} logged</span>
              <span className="dim">of {fmtMoney(plan.total)}</span>
            </div>
          </div>
          {plan.months.map((m) => {
            const over = m.logged > m.planned + 1e-9;
            const pct = m.planned ? Math.min((m.logged / m.planned) * 100, 100) : 0;
            const state = over || m.logged > m.planned * 0.85 ? 'warn' : 'ok';
            return (
              <div className="budget-cell" key={m.month}>
                <div className="budget-head">
                  <span className="t">{monthName(m.month)}{m.month === thisMonth ? ' (this month)' : ''}</span>
                  {over && <Badge kind="warn">over the month’s plan</Badge>}
                </div>
                <div className={`meter ${state}`}><i style={{ width: `${pct}%` }} /></div>
                <div className="budget-nums">
                  <span>{fmtMoney(m.logged)} logged</span>
                  <span className="dim">of {fmtMoney(m.planned)} planned</span>
                </div>
              </div>
            );
          })}
          <div className="budget-cell">
            <div className="budget-head">
              <span className="t">Reserve</span>
              {plan.above_plan > plan.reserve + 1e-9 && <Badge kind="danger">used up</Badge>}
            </div>
            <div className="budget-nums">
              <span>{fmtMoney(plan.reserve)}, drawn by decision</span>
              <span className="dim">{fmtMoney(plan.above_plan)} logged above the months’ plans</span>
            </div>
          </div>
        </div>
        <details className="budget-history">
          <summary>The {count} lines</summary>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Line</th><th>Vendor</th>
                  {plan.months.map((m) => <th className="num" key={m.month}>{monthLabel(m.month)}</th>)}
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {plan.groups.map((g) => [
                  <tr key={g.group}>
                    <td className="strong" colSpan={2 + plan.months.length}>{g.group}</td>
                    <td className="num strong">{fmtMoney(g.total)}</td>
                  </tr>,
                  ...g.lines.map((l) => (
                    <tr key={l.line_key}>
                      <td>
                        {l.item}
                        {l.used_for && <div className="dim">{l.used_for}</div>}
                        {(l.notes || l.basis) && <div className="dim" style={{ fontSize: 'var(--text-xs)' }}>{[l.notes, l.basis].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td className="dim">{l.vendor || '—'}</td>
                      {plan.months.map((m) => <td className="num" key={m.month}>{l.months ? fmtMoney(l.months[m.month] || 0) : '—'}</td>)}
                      <td className="num">{fmtMoney(l.total)}</td>
                    </tr>
                  )),
                ])}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>Planned</td>
                  {plan.months.map((m) => <td className="num" key={m.month}>{fmtMoney(m.planned)}</td>)}
                  <td className="num">{fmtMoney(plan.lines_total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </details>
        {plan.notes && <p className="dim" style={{ margin: '10px 0 0' }}>{plan.notes}</p>}
      </div>
    </div>
  );
}

function BudgetsModal({ site, budgets, onClose, onSaved, onImport }) {
  const [values, setValues] = useState(Object.fromEntries(budgets.categories.map((b) => [b.category, b.budget ?? ''])));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const { data: history } = useLoad(() => api(`/budgets/history?site=${site}`), [site]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const category of CATEGORIES) {
        const v = values[category];
        const before = budgets.categories.find((b) => b.category === category)?.budget ?? '';
        if (String(v) === String(before)) continue;
        await api('/budgets', { method: 'PUT', body: { category, site_code: site, amount: v === '' ? null : num(v) } });
      }
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Budgets — ${site}`} onClose={onClose} size="lg">
      <p className="form-note" style={{ marginTop: 0 }}>
        What each category may spend <strong>every month</strong>. The same amount applies to each month until it is changed here;
        the meters set each month’s spend against it and turn red when over. Nothing is blocked. Leave an amount empty for no budget.
      </p>
      <div className="form-grid">
        {CATEGORIES.map((category) => (
          <Field key={category} label={category}>
            <input className="input" type="number" step="any" min="0" inputMode="decimal" value={values[category]}
              onChange={(e) => setValues((all) => ({ ...all, [category]: e.target.value }))} placeholder="No budget" />
          </Field>
        ))}
      </div>
      {error && <div className="form-error">{error}</div>}
      {history && history.length > 0 && (
        <details className="budget-history">
          <summary>Changes ({history.length === 50 ? 'the latest 50' : history.length})</summary>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                <span className="dim nowrap">{fmtDate(h.changed_at)}</span> {h.category}: {h.amount === null ? 'budget taken off' : fmtMoney(h.amount)}
                <span className="dim">{h.source === 'monthly budgets' ? ' — from the monthly budgets' : h.source === 'import' ? ' — imported' : ''}{h.changed_by_name ? ` · ${personName(h.changed_by_name)}` : ''}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
        <button type="button" className="btn ghost" style={{ marginRight: 'auto' }}
          onClick={() => {
            const edited = CATEGORIES.some((c) => String(values[c]) !== String(budgets.categories.find((b) => b.category === c)?.budget ?? ''));
            if (!edited || window.confirm('Leave this window without saving the amounts you changed?')) onImport();
          }}>Import from Excel or CSV</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save budgets'}</button>
      </div>
    </Modal>
  );
}

// New entry, or editing one. A draft can be saved with figures still missing.
function ExpenseForm({ sites, defaultSite, initial, preset, reviewFigure, onClose, onSaved }) {
  const editing = !!initial;
  const wasDraft = initial?.status === 'draft';
  const [form, setForm] = useState({
    date: initial?.date || preset?.date || todayISO(),
    vendor: initial?.vendor || preset?.vendor || '',
    category: initial?.category || preset?.category || 'Other Operating',
    amount: initial?.amount ?? preset?.amount ?? '',
    is_capital: initial ? !!initial.is_capital : false,
    purpose: initial?.purpose || preset?.purpose || '',
    site_code: initial?.site_code || defaultSite || 'CA-STK-01',
    receipt_ref: initial?.receipt_ref || '',
  });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async (draft) => {
    setError(null);
    setBusy(true);
    let saved;
    try {
      const body = {
        ...form,
        amount: form.amount === '' ? null : num(form.amount),
        is_capital: form.category === 'Equipment' && form.is_capital,
        draft,
      };
      saved = editing
        ? await api(`/expenses/${initial.id}`, { method: 'PUT', body })
        : await api('/expenses', { method: 'POST', body });
      if (editing && wasDraft && !draft) saved = await api(`/expenses/${initial.id}/submit`, { method: 'POST', body: {} });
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
        warning = `the receipt upload failed (${err.message}) — open the entry to attach it`;
        break;
      }
    }
    setBusy(false);
    onSaved(saved, warning);
  };

  const amt = Number(form.amount) || 0;
  const hint = reviewFigure > 0 && amt >= reviewFigure
    ? `At or over the ${fmtMoney(reviewFigure)} review figure — the people who asked will get an email`
    : undefined;
  const title = !editing ? 'Log spend' : wasDraft ? `Finish draft ${initial.expense_number}` : `Edit ${initial.expense_number}`;

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(false); }}>
        <div className="form-grid">
          <Field label="Date"><input className="input" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>
          <Field label="Vendor"><input className="input" value={form.vendor} onChange={(e) => set('vendor', e.target.value)} /></Field>
          <Field label="Category">
            <SelectInput value={form.category} onChange={(v) => set('category', v)} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
          </Field>
          {form.category === 'Equipment' && (
            <Field label="Equipment type">
              <SelectInput value={form.is_capital ? 'capital' : 'rental'} onChange={(v) => set('is_capital', v === 'capital')}
                options={[
                  { value: 'rental', label: 'Rental / lease' },
                  { value: 'capital', label: 'Bought outright' },
                ]} />
            </Field>
          )}
          <Field label="Amount (USD)" hint={hint}>
            <input className="input" type="number" step="any" min="0" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
          {sites.length > 1 && (
            <Field label="Site">
              <SelectInput value={form.site_code} onChange={(v) => set('site_code', v)}
                options={sites.map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` }))} />
            </Field>
          )}
          <Field label="Receipt / invoice ref" hint="Optional">
            <input className="input" value={form.receipt_ref} onChange={(e) => set('receipt_ref', e.target.value)} />
          </Field>
          <Field label="Receipt photo / PDF" hint="Photos are compressed automatically">
            <input className="input" type="file" multiple accept="image/*,application/pdf"
              onChange={(e) => setFiles(Array.from(e.target.files || []))} />
          </Field>
          <div className="full">
            <Field label="What it was for">
              <textarea className="input" value={form.purpose} onChange={(e) => set('purpose', e.target.value)}
                placeholder="A line is enough — the trade show, the lab work, the month’s ads" />
            </Field>
          </div>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {(!editing || wasDraft) && (
            <button type="button" className="btn" onClick={() => save(true)} disabled={busy}
              title="Keep as a placeholder — amount and vendor can stay empty until the numbers arrive">
              {busy ? 'Saving…' : 'Save as draft'}
            </button>
          )}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : !editing || wasDraft ? 'Log it' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ExpenseDetail({ expense, onClose, onChanged, onEdit }) {
  const { user, can } = useAuth();
  const [error, setError] = useState(null);
  const isDraft = expense.status === 'draft';
  const mine = expense.submitted_by === user.id;
  const canEdit = can('manager') || mine;
  const canDelete = can('manager') || (isDraft && mine);
  const rejection = expense.approvals.find((a) => a.decision === 'rejected');

  const act = async (path, method = 'POST', body = {}) => {
    setError(null);
    try {
      await api(path, { method, body: method === 'DELETE' ? undefined : body });
      onChanged();
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };

  const removeExpense = () => {
    if (!window.confirm(`Delete ${expense.expense_number}? It comes off the books entirely.`)) return;
    act(`/expenses/${expense.id}`, 'DELETE');
  };

  return (
    <Modal title={`${expense.expense_number} — ${expense.vendor || 'vendor to be confirmed'}`} onClose={onClose}>
      <dl className="kv">
        <dt>Status</dt>
        <dd>
          <StatusBadge status={expense.status === 'approved' ? 'logged' : expense.status} />{' '}
          {!!expense.late_submission && <Badge kind="warn" title="Logged more than 10 business days after the date">logged late</Badge>}
          {isDraft && <span className="dim">placeholder — not on the books until it is logged</span>}
        </dd>
        {rejection && (
          <>
            <dt>Sent back</dt>
            <dd style={{ fontWeight: 400 }}>{rejection.comment} <span className="dim">— {rejection.approver}</span></dd>
          </>
        )}
        <dt>Date</dt><dd>{fmtDate(expense.date)}</dd>
        <dt>Category</dt>
        <dd>
          {expense.category}
          {expense.category === 'Equipment' && (
            <>{' '}<Badge kind={expense.is_capital ? 'info' : 'muted'}>{expense.is_capital ? 'bought outright' : 'rental / lease'}</Badge></>
          )}
        </dd>
        <dt>Amount</dt>
        <dd>{expense.amount === null ? <SourceBadge status="needs_number" /> : fmtMoney(expense.amount)}</dd>
        <dt>Receipt ref</dt><dd>{expense.receipt_ref || '—'}</dd>
        <dt>Logged by</dt><dd>{personName(expense.submitted_by_name)}</dd>
        {expense.status === 'approved' && (
          <>
            <dt>Paid</dt>
            <dd>
              {expense.paid_date ? `paid ${fmtDate(expense.paid_date)}` : 'not yet paid'}
              {can('manager') && (
                <>{' '}
                  {expense.paid_date
                    ? <button className="btn small ghost" onClick={() => act(`/expenses/${expense.id}/paid`, 'DELETE')}>Clear</button>
                    : <button className="btn small ghost" onClick={() => act(`/expenses/${expense.id}/paid`, 'POST', { date: todayISO() })}>Mark paid today</button>}
                </>
              )}
            </dd>
          </>
        )}
        <dt>For</dt><dd style={{ fontWeight: 400 }}>{expense.purpose}</dd>
      </dl>
      <Attachments parentType="expense" parentId={expense.id} locked={false} canAttach={can('manager') || mine} />
      {error && <div className="form-error">{error}</div>}
      {(canEdit || canDelete) && (
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          {canDelete && <button className="btn danger" onClick={removeExpense}>Delete</button>}
          {canEdit && <button className="btn" onClick={() => onEdit(expense)}>{isDraft ? 'Finish…' : 'Edit…'}</button>}
          {canEdit && isDraft && expense.vendor && expense.amount > 0 && (
            <button className="btn primary" onClick={() => act(`/expenses/${expense.id}/submit`)}>Log it</button>
          )}
        </div>
      )}
    </Modal>
  );
}

const STATUS_OPTIONS = [
  { value: 'approved', label: 'logged' },
  { value: 'draft', label: 'drafts' },
  { value: 'rejected', label: 'sent back' },
];

export default function Expenses() {
  const { can, user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  // ?view=drafts: your own drafts still to finish, across all months and
  // sites — where the dashboard's line leads.
  const view = searchParams.get('view');
  // ?q=: from the search-everything box — every entry matching the vendor or
  // purpose, across all months and sites.
  const found = (searchParams.get('q') || '').trim().toLowerCase();
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [site, setSite] = useState('CA-STK-01');
  const [status, setStatus] = useState('');
  // ?new=1 — the dashboard's "Log spend" — opens the form straight away,
  // filled in with whatever the link carries.
  const [logging, setLogging] = useState(searchParams.get('new') === '1');
  const [preset, setPreset] = useState(() => presetFrom(searchParams));
  const [editing, setEditing] = useState(null);
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [importing, setImporting] = useState(null);
  const [openExpense, setOpenExpense] = useState(null);
  // ?open=ID — a link from the inbox, a task or an email opens that entry.
  const openParam = searchParams.get('open');
  useEffect(() => {
    if (!openParam) return;
    api('/expenses').then((all) => {
      const found = all.find((e) => e.id === Number(openParam));
      if (found) setOpenExpense(found);
    }).catch(() => {});
  }, [openParam]);
  const closeExpense = () => {
    setOpenExpense(null);
    if (searchParams.has('open')) {
      const next = new URLSearchParams(searchParams);
      next.delete('open');
      setSearchParams(next, { replace: true });
    }
  };
  const [notice, setNotice] = useState(null);

  const { data: sites } = useLoad(() => api('/plan/sites'), []);
  const { data: settings } = useLoad(() => api('/notify/settings'), []);
  const query = new URLSearchParams({ month, site });
  if (status) query.set('status', status);
  const { data: expenses, error, reload } = useLoad(() => api(`/expenses?${query.toString()}`), [month, status, site]);
  const { data: everything } = useLoad(() => (found ? api('/expenses') : Promise.resolve(null)), [found]);
  const { data: allDrafts, reload: reloadDrafts } = useLoad(
    () => (view === 'drafts' ? api('/expenses?status=draft') : Promise.resolve(null)), [view]
  );
  const { data: budgets, reload: reloadBudgets } = useLoad(() => api(`/budgets?month=${month}&site=${site}`), [month, site]);
  const { data: plans, reload: reloadPlans } = useLoad(() => api(`/budgets/plans?month=${month}`), [month]);

  const refresh = () => {
    reload();
    reloadBudgets();
    reloadPlans();
    reloadDrafts();
  };

  const closeForm = () => {
    setLogging(false);
    setEditing(null);
    setPreset(null);
    if (searchParams.has('new')) {
      const next = new URLSearchParams(searchParams);
      for (const key of PRESET_KEYS) next.delete(key);
      setSearchParams(next, { replace: true });
    }
  };

  const siteList = sites || [{ code: 'CA-STK-01', name: 'Stockton Processing Facility' }];
  const myDrafts = allDrafts && allDrafts.filter((e) => e.submitted_by === user.id);
  const matching = found && everything
    ? everything.filter((e) => [e.vendor, e.purpose, e.category].some((v) => v && String(v).toLowerCase().includes(found)))
    : null;
  const rows = view === 'drafts' ? myDrafts : found ? matching : expenses;
  const total = (rows || []).filter((e) => e.status === 'approved').reduce((sum, e) => sum + (e.amount || 0), 0);

  return (
    <>
      <PageHeader
        title={view === 'drafts' ? 'Your drafts' : found ? `Spend matching “${searchParams.get('q').trim()}”` : 'Expenses & Budgets'}
        sub={view === 'drafts'
          ? 'Every draft you have started, across all months and sites — open one to finish it and log it'
          : found ? 'Every entry with that vendor, purpose or category, across all months and sites'
            : 'The spend log — what was spent, on what, with the receipt. Log it and it is on the books.'}
        actions={
          <>
            {(view === 'drafts' || found) && <button className="btn" onClick={() => setSearchParams({})}>Back to the month</button>}
            {!view && siteList.length > 1 && (
              <SelectInput value={site} onChange={setSite} options={siteList.map((s) => ({ value: s.code, label: s.code }))} style={{ width: 'auto' }} />
            )}
            {!view && (
              <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 'auto' }} />
            )}
            {!view && can('manager') && (
              <Menu label="Export">
                <MenuLink href={`/api/backup/quickbooks/expenses.csv?month=${month}`} title="QB expenses CSV"
                  note="This month’s spend, ready for QuickBooks" />
                <MenuLink href={`/api/backup/quickbooks/bank.csv?month=${month}`} title="QB bank feed"
                  note="Money in and out as a bank feed — QuickBooks Online imports it under Transactions" />
              </Menu>
            )}
            {!view && can('manager') && <button className="btn" onClick={() => setEditingBudgets(true)} disabled={!budgets}>Set budgets</button>}
            <button className="btn" onClick={() => setImporting('expenses')} title="Log spend from an Excel or CSV file">Import</button>
            <button className="btn primary" onClick={() => setLogging(true)}>Log spend</button>
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner ok">{notice}</div>}

      {!view && budgets && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-title">Budgets — {month} <span className="hint">this month’s spend against each category’s monthly budget · red is over, nothing is blocked</span></div>
          <div className="card-body"><BudgetMeters budgets={budgets} /></div>
        </div>
      )}
      {!view && plans?.plans.map((p) => <BudgetPlan key={p.plan_key} plan={p} />)}

      {!view && (
        <div className="filters-row">
          <SelectInput value={status} onChange={setStatus} placeholder="Everything" options={STATUS_OPTIONS} />
          {rows && <span className="dim">{fmtMoney(total)} logged this month</span>}
        </div>
      )}

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Entry</th><th>Date</th><th>Vendor</th><th>Category</th>
              <th className="num">Amount</th><th>For</th><th>Logged by</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).map((e) => (
              <tr key={e.id} className="clickable" onClick={() => setOpenExpense(e)}>
                <td className="strong nowrap"><span className="id">{e.expense_number}</span></td>
                <td className="dim nowrap">{fmtDate(e.date)}</td>
                <td>{e.vendor || <span className="dim">vendor TBC</span>}</td>
                <td className="dim">{e.category}{!!e.is_capital && ' · bought'}</td>
                <td className="num strong">{e.amount === null ? <SourceBadge status="needs_number" /> : fmtMoney(e.amount)}</td>
                <td className="dim" style={{ maxWidth: 320 }}>{e.purpose}</td>
                <td className="dim">{personName(e.submitted_by_name)}</td>
                <td>
                  {e.status === 'approved'
                    ? (e.paid_date ? <Badge kind="ok">paid</Badge> : <Badge kind="muted">logged</Badge>)
                    : <StatusBadge status={e.status} />}{' '}
                  {!!e.late_submission && <Badge kind="warn">late</Badge>}
                </td>
              </tr>
            ))}
            {rows && rows.length === 0 && (
              <tr><td colSpan={8}><EmptyState>
                {view === 'drafts' ? 'You have no drafts.' : found ? 'Nothing logged matches that.' : 'Nothing logged in this month.'}
              </EmptyState></td></tr>
            )}
          </tbody>
        </table>
      </div>

      {(logging || editing) && (
        <ExpenseForm
          sites={siteList}
          defaultSite={site}
          initial={editing}
          preset={editing ? null : preset}
          reviewFigure={settings?.spend_review_amount || 0}
          onClose={closeForm}
          onSaved={(saved, warning) => {
            closeForm();
            const base = saved.status === 'draft'
              ? `${saved.expense_number} saved as a draft — log it when the numbers are in.`
              : `${saved.expense_number} is on the books.`;
            setNotice(warning ? `${base} Note: ${warning}.` : base);
            refresh();
          }}
        />
      )}
      {editingBudgets && budgets && (
        <BudgetsModal site={site} budgets={budgets} onClose={() => setEditingBudgets(false)}
          onSaved={() => { setEditingBudgets(false); refresh(); }}
          onImport={() => { setEditingBudgets(false); setImporting('budgets'); }} />
      )}
      {importing && (
        <ImportDialog kind={importing} site={site} onClose={() => setImporting(null)}
          onDone={(added) => { setImporting(null); if (added) refresh(); }} />
      )}
      {openExpense && (
        <ExpenseDetail
          expense={openExpense}
          onClose={closeExpense}
          onChanged={refresh}
          onEdit={(e) => { setOpenExpense(null); setEditing(e); }}
        />
      )}
    </>
  );
}
