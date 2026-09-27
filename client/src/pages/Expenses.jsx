import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  useLoad, PageHeader, Modal, Field, SelectInput, StatusBadge, Badge, SourceBadge,
  SOURCE_LABELS, SOURCE_OPTIONS, EmptyState, Menu, MenuLink, num,
} from '../components/ui.jsx';
import { fmtMoney, fmtDate, todayISO } from '../format.js';
import Attachments, { uploadDocument } from '../components/Attachments.jsx';

const CATEGORIES = ['Equipment', 'FOB & Freight', 'Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating'];

function requirementLabel(e) {
  if (!e.requirement) return 'draft';
  if (e.requirement.count === 0) return 'Auto-approved tier';
  const admins = e.requirement.minAdmin > 0 ? ` (≥${e.requirement.minAdmin} executive)` : '';
  return `${e.approvedCount}/${e.requirement.count} approvals${admins}`;
}

// What a link may fill in on a new expense (?new=1&vendor=…) — the Google Ads
// page hands over the vendor, category, amount and purpose it has worked out.
// Only filled in: a person still reads the form and submits it.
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

function BudgetMeters({ budgets }) {
  return (
    <div className="budget-grid">
      {budgets.categories.map((b) => {
        const committed = b.spent + b.pending;
        const pct = b.enforced && b.budget ? Math.min((b.spent / b.budget) * 100, 100) : 0;
        const over = b.enforced && committed > b.budget + 1e-9;
        const state = !b.enforced ? 'ok' : b.spent > b.budget ? 'over' : b.spent > b.budget * 0.85 ? 'warn' : 'ok';
        return (
          <div className="budget-cell" key={b.category}>
            <div className="budget-head">
              <span className="t">{b.category}</span>
              <span>
                <SourceBadge status={b.source_status} note={b.source_note} />{' '}
                {over && <Badge kind="danger">over budget</Badge>}
              </span>
            </div>
            <div className={`meter ${state}`}><i style={{ width: `${pct}%` }} /></div>
            <div className="budget-nums">
              <span>{fmtMoney(b.spent)} approved{b.pending > 0 ? ` · ${fmtMoney(b.pending)} pending` : ''}</span>
              <span className="dim">
                {b.source_status === 'needs_number' ? 'no cap yet — not enforced' : b.budget !== null ? `of ${fmtMoney(b.budget)}` : 'no budget set'}
              </span>
            </div>
            {b.source_note && <div className="dim" style={{ fontSize: 11.5, marginTop: 4 }}>{b.source_note}</div>}
          </div>
        );
      })}
    </div>
  );
}

function ExpenseForm({ sites, defaultSite, initial, preset, onClose, onSaved }) {
  const editing = !!initial;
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
      if (editing && !draft) saved = await api(`/expenses/${initial.id}/submit`, { method: 'POST', body: {} });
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
  const capital = form.category === 'Equipment' && form.is_capital;
  const tierHint =
    capital ? 'Capital equipment: executive tier regardless of amount — 3 approvers, at least 2 executives, written justification'
      : amt > 10000 ? 'Executive tier: 3 approvers, at least 2 executives, written justification required'
      : amt > 2500 ? 'Two approvers required'
      : amt >= 500 ? 'One approver required'
      : amt > 0 ? 'Auto-approved (subject to budget availability)' : '';

  return (
    <Modal title={editing ? `Edit draft ${initial.expense_number}` : 'Submit expense'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(false); }}>
        <div className="form-grid">
          <Field label="Date"><input className="input" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>
          <Field label="Vendor"><input className="input" value={form.vendor} onChange={(e) => set('vendor', e.target.value)} /></Field>
          <Field label="Category">
            <SelectInput value={form.category} onChange={(v) => set('category', v)} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
          </Field>
          {form.category === 'Equipment' && (
            <Field label="Equipment type" hint="Capital purchases route to the executive tier at any amount; rentals follow the normal tiers">
              <SelectInput value={form.is_capital ? 'capital' : 'rental'} onChange={(v) => set('is_capital', v === 'capital')}
                options={[
                  { value: 'rental', label: 'Rental / lease / non-capital' },
                  { value: 'capital', label: 'Capital purchase' },
                ]} />
            </Field>
          )}
          <Field label="Amount (USD)" hint={tierHint}>
            <input className="input" type="number" step="any" min="0" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
          <Field label="Site">
            <SelectInput value={form.site_code} onChange={(v) => set('site_code', v)}
              options={sites.map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` }))} />
          </Field>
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
          <button type="button" className="btn" onClick={() => save(true)} disabled={busy}
            title="Keep as a planning placeholder — amount and vendor can stay empty until the numbers arrive">
            {busy ? 'Saving…' : editing ? 'Save draft' : 'Save as draft'}
          </button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for approval'}</button>
        </div>
      </form>
    </Modal>
  );
}

function BudgetsModal({ month, site, budgets, onClose, onSaved }) {
  const [values, setValues] = useState(
    Object.fromEntries(
      budgets.categories.map((b) => [b.category, {
        amount: b.budget ?? '',
        source_status: b.source_status || 'estimate',
        source_note: b.source_note || '',
      }])
    )
  );
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (category, k, v) => setValues((all) => ({ ...all, [category]: { ...all[category], [k]: v } }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const category of CATEGORIES) {
        const v = values[category];
        await api('/budgets', {
          method: 'PUT',
          body: {
            month, category, site_code: site,
            amount: v.amount === '' ? null : num(v.amount),
            source_status: v.source_status,
            source_note: v.source_note || null,
          },
        });
      }
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Monthly budgets — ${site} · ${month}`} onClose={onClose} size="lg">
      <p className="dim" style={{ fontSize: 12.5, marginTop: 0 }}>
        Per policy §7: expenses exceeding the remaining monthly budget in their category require executive override approval.
        A budget marked “{SOURCE_LABELS.needs_number}” is a placeholder — shown with a warning, never enforced — until an
        admin gives it a real cap. Note where each number comes from. To <b>remove</b> a mistaken cap for this month
        entirely, clear the amount and set the status to {SOURCE_LABELS.estimate} or {SOURCE_LABELS.confirmed}; clearing it
        with “{SOURCE_LABELS.needs_number}” keeps the warning placeholder instead.
      </p>
      {CATEGORIES.map((category) => (
        <div key={category} className="form-grid" style={{ marginBottom: 4 }}>
          <Field label={category}>
            <input className="input" type="number" step="any" min="0" value={values[category].amount}
              onChange={(e) => set(category, 'amount', e.target.value)} />
          </Field>
          <Field label="Source status">
            <SelectInput value={values[category].source_status} onChange={(v) => set(category, 'source_status', v)} options={SOURCE_OPTIONS} />
          </Field>
          <Field label="Source note">
            <input className="input" value={values[category].source_note} placeholder="e.g. Operating Model v0.1, Site Inputs H"
              onChange={(e) => set(category, 'source_note', e.target.value)} />
          </Field>
        </div>
      ))}
      {error && <div className="form-error">{error}</div>}
      <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save budgets'}</button>
      </div>
    </Modal>
  );
}

function ExpenseDetail({ expense, sites, onClose, onChanged, onEditDraft }) {
  const { user, can } = useAuth();
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);

  const alreadyVoted = expense.approvals.some((a) => a.approver === user.full_name);
  const canDecide = can('manager') && expense.status === 'pending' && expense.submitted_by_name !== user.full_name && !alreadyVoted;
  const isDraft = expense.status === 'draft';
  const ownDraft = isDraft && expense.submitted_by === user.id;
  // Cleanup of mistakes and practice entries: own drafts are deletable by
  // their owner, anything not yet approved by an admin; approved expenses are
  // audit records and can never be deleted. A vote can be withdrawn while the
  // expense is still pending.
  const canDelete = (isDraft && (ownDraft || can('admin'))) || (['pending', 'rejected'].includes(expense.status) && can('admin'));
  const canWithdrawVote = can('manager') && expense.status === 'pending' && alreadyVoted;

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

  const withdrawVote = async () => {
    setError(null);
    try {
      await api(`/expenses/${expense.id}/approvals/mine`, { method: 'DELETE' });
      onChanged();
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };

  const removeExpense = async () => {
    if (!window.confirm(`Delete ${expense.expense_number}? This removes the entry entirely — use it for mistakes and practice entries, not for real spend.`)) return;
    setError(null);
    try {
      await api(`/expenses/${expense.id}`, { method: 'DELETE' });
      onChanged();
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={`${expense.expense_number} — ${expense.vendor || 'vendor to be confirmed'}`} onClose={onClose}>
      <dl className="kv">
        <dt>Status</dt>
        <dd>
          <StatusBadge status={expense.status} />{' '}
          {expense.status === 'pending' && <span className="dim">{requirementLabel(expense)}</span>}
          {!!expense.late_submission && <Badge kind="warn">late submission (&gt;10 business days)</Badge>}
          {expense.requirement?.overBudget && <Badge kind="danger">over budget — executive override needed</Badge>}
          {expense.status === 'pending' && expense.escalated && (
            <Badge kind="danger">
              {expense.escalationDecidesAlone ? 'over 48h — escalated: an executive can decide alone (§6)' : 'over 48h — escalated (§6)'}
            </Badge>
          )}
          {isDraft && <span className="dim">planning placeholder — not yet in the approval queue</span>}
        </dd>
        {expense.requirement?.series && (
          <>
            <dt>Related series</dt>
            <dd style={{ fontWeight: 400 }}>
              {expense.requirement.series.entries} entries to this vendor in this category within 7 days total{' '}
              {fmtMoney(expense.requirement.series.total)} — approved at the combined tier (policy §4). Linked:{' '}
              {expense.requirement.series.linked.map((l) => `${l.expense_number} (${fmtMoney(l.amount)}, ${l.status})`).join(' · ')}
            </dd>
          </>
        )}
        <dt>Date</dt><dd>{fmtDate(expense.date)}</dd>
        <dt>Category</dt>
        <dd>
          {expense.category}
          {expense.category === 'Equipment' && (
            <>{' '}<Badge kind={expense.is_capital ? 'info' : 'muted'}>{expense.is_capital ? 'capital purchase' : 'rental / non-capital'}</Badge></>
          )}
        </dd>
        <dt>Amount</dt>
        <dd>{expense.amount === null ? <SourceBadge status="needs_number" /> : fmtMoney(expense.amount)}</dd>
        <dt>Site</dt><dd>{expense.site_code}</dd>
        <dt>Receipt ref</dt><dd>{expense.receipt_ref || '—'}</dd>
        <dt>Submitted by</dt><dd>{expense.submitted_by_name}</dd>
        {expense.status === 'approved' && (
          <>
            <dt>Paid</dt>
            <dd>
              {expense.paid_date ? `paid ${fmtDate(expense.paid_date)}` : 'not yet paid'}
              {can('manager') && (
                <>{' '}
                  {expense.paid_date
                    ? <button className="btn small ghost" onClick={async () => {
                        setError(null);
                        try {
                          await api(`/expenses/${expense.id}/paid`, { method: 'DELETE' });
                          onChanged();
                          onClose();
                        } catch (err) {
                          setError(err.message);
                        }
                      }}>Clear</button>
                    : <button className="btn small ghost" onClick={() => act(`/expenses/${expense.id}/paid`, { date: todayISO() })}>Mark paid today</button>}
                </>
              )}
            </dd>
          </>
        )}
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
                  {!!a.escalated && <Badge kind="warn">after 48h escalation</Badge>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Attachments parentType="expense" parentId={expense.id} locked={expense.status === 'approved'} />
      {error && <div className="form-error">{error}</div>}
      {expense.status === 'approved' && can('manager') && (
        <p className="dim" style={{ fontSize: 12, margin: '4px 0 10px' }}>
          Approved expenses are part of the audit record and cannot be deleted (policy §9) — post an adjusting
          entry if the figure is wrong.
        </p>
      )}
      {/* Only whoever drafted it edits or submits it (an admin may still remove it). */}
      {isDraft && (ownDraft || canDelete) && !rejecting && (
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          {canDelete && <button className="btn danger" onClick={removeExpense}>Delete draft</button>}
          {ownDraft && <button className="btn" onClick={() => onEditDraft(expense)}>Edit draft…</button>}
          {ownDraft && <button className="btn primary" onClick={() => act(`/expenses/${expense.id}/submit`, {})}>Submit for approval</button>}
        </div>
      )}
      {!isDraft && (canDecide || canDelete || canWithdrawVote) && !rejecting && (
        <div className="modal-foot" style={{ padding: '4px 0 14px', borderTop: 'none' }}>
          {canDelete && (
            <button className="btn danger" onClick={removeExpense}
              title="Remove a mistaken or practice entry entirely (admin; approved expenses can never be deleted)">
              Delete entry
            </button>
          )}
          {canWithdrawVote && (
            <button className="btn" onClick={withdrawVote}
              title="Take back your approval while the expense is still pending — the vote is removed from its history">
              Withdraw my approval
            </button>
          )}
          {canDecide && <button className="btn danger" onClick={() => setRejecting(true)}>Reject…</button>}
          {canDecide && <button className="btn primary" onClick={() => act(`/expenses/${expense.id}/approve`, {})}>Approve</button>}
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
  const { can, user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  // Queue views, across all months and sites — so a dashboard line always
  // leads somewhere findable, even when an item is dated outside the month on
  // the picker: ?view=pending is every expense awaiting approval, ?view=drafts
  // your own drafts still to finish and submit.
  const view = searchParams.get('view');
  const queueView = view === 'pending' || view === 'drafts';
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [site, setSite] = useState('CA-STK-01');
  const [status, setStatus] = useState('');
  // ?new=1 — the dashboard's "Submit an expense" — opens the form straight away,
  // filled in with whatever the link carries.
  const [submitting, setSubmitting] = useState(searchParams.get('new') === '1');
  const [preset, setPreset] = useState(() => presetFrom(searchParams));
  const [editingDraft, setEditingDraft] = useState(null);
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [openExpense, setOpenExpense] = useState(null);
  const [notice, setNotice] = useState(null);

  const { data: sites } = useLoad(() => api('/plan/sites'), []);
  const query = new URLSearchParams({ month, site });
  if (status) query.set('status', status);
  const { data: expenses, error, reload } = useLoad(() => api(`/expenses?${query.toString()}`), [month, status, site]);
  const { data: allPending, reload: reloadPending } = useLoad(() => api('/expenses?status=pending'), []);
  const { data: allDrafts, reload: reloadDrafts } = useLoad(
    () => (view === 'drafts' ? api('/expenses?status=draft') : Promise.resolve(null)), [view]
  );
  const { data: budgets, reload: reloadBudgets } = useLoad(() => api(`/budgets?month=${month}&site=${site}`), [month, site]);

  const refresh = () => {
    reload();
    reloadBudgets();
    reloadPending();
    reloadDrafts();
  };

  const closeForm = () => {
    setSubmitting(false);
    setEditingDraft(null);
    setPreset(null);
    if (searchParams.has('new')) {
      const next = new URLSearchParams(searchParams);
      for (const key of PRESET_KEYS) next.delete(key);
      setSearchParams(next, { replace: true });
    }
  };

  const siteList = sites || [{ code: 'CA-STK-01', name: 'Stockton Processing Facility' }];
  // Pending approvals the current month/site view would hide.
  const hiddenPending = (allPending || []).filter(
    (e) => e.date.slice(0, 7) !== month || e.site_code !== site
  );
  const myDrafts = allDrafts && allDrafts.filter((e) => e.submitted_by === user.id);
  const rows = view === 'pending' ? allPending : view === 'drafts' ? myDrafts : expenses;

  return (
    <>
      <PageHeader
        title={view === 'drafts' ? 'Your draft expenses' : queueView ? 'Pending approvals' : 'Expenses & Budgets'}
        sub={view === 'drafts'
          ? 'Every draft you have started, across all months and sites — open one to finish it and submit it for approval'
          : queueView
            ? 'Every expense awaiting approval, across all months and sites'
            : 'Expense Authorization & Approval Policy v1.1 — coded categories, tiered approvals, monthly budget controls'}
        actions={
          <>
            {queueView && <button className="btn" onClick={() => setSearchParams({})}>Back to monthly view</button>}
            {!queueView && siteList.length > 1 && (
              <SelectInput value={site} onChange={setSite} options={siteList.map((s) => ({ value: s.code, label: s.code }))} style={{ width: 'auto' }} />
            )}
            {!queueView && (
              <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 'auto' }} />
            )}
            {!queueView && can('manager') && (
              <Menu label="Export">
                <MenuLink href={`/api/plan/${site}/payment-schedule.xlsx?month=${month}`} title="Payment schedule XLSX"
                  note="Approved expenses by vendor, receipts and the month’s shortfall or surplus, as a spreadsheet" />
                <MenuLink href={`/api/plan/${site}/payment-schedule.csv?month=${month}`} title="Payment schedule CSV"
                  note="The same schedule as a CSV file" />
                <MenuLink href={`/api/backup/quickbooks/expenses.csv?month=${month}`} title="QB expenses CSV"
                  note="This month’s approved expenses, ready for QuickBooks" />
                <MenuLink href={`/api/backup/quickbooks/bank.csv?month=${month}`} title="QB bank feed"
                  note="Money in and out as a bank feed — QuickBooks Online imports it under Transactions" />
              </Menu>
            )}
            {!queueView && can('manager') && <button className="btn" onClick={() => setEditingBudgets(true)} disabled={!budgets}>Set budgets</button>}
            <button className="btn primary" onClick={() => setSubmitting(true)}>Submit expense</button>
          </>
        }
      />
      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner" style={{ background: 'var(--ok-bg)', color: 'var(--ok-ink)', border: '1px solid #bfe3cf' }}>{notice}</div>}
      {!queueView && hiddenPending.length > 0 && (
        <div className="banner warn">
          {hiddenPending.length} pending approval{hiddenPending.length === 1 ? ' is' : 's are'} outside this view
          ({hiddenPending.map((e) => `${e.expense_number} · ${e.date.slice(0, 7)}`).join(', ')}).{' '}
          <button className="btn small" onClick={() => setSearchParams({ view: 'pending' })}>Show all pending</button>
        </div>
      )}
      {!queueView && budgets && budgets.needsNumbers.length > 0 && (
        <div className="banner warn">
          {budgets.needsNumbers.join(', ')} {budgets.needsNumbers.length === 1 ? 'needs' : 'need'} a number: no cap is set for {month},
          so budget control is not enforced there. An admin sets caps under “Set budgets”.
        </div>
      )}

      {!queueView && budgets && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-title">Monthly budget — {site} · {month} <span className="hint">approved spend vs budget per category</span></div>
          <div className="card-body"><BudgetMeters budgets={budgets} /></div>
        </div>
      )}

      <details className="policy-note">
        <summary>Approval matrix (policy §4, v1.1)</summary>
        <ul>
          <li>Under $500 — auto-approved, subject to budget availability</li>
          <li>$500 – $2,500 — one approver (Site Lead or manager)</li>
          <li>$2,501 – $10,000 — two approvers</li>
          <li>Over $10,000, or any capital equipment purchase (any amount) — three approvers, at least two executives, written justification</li>
          <li>Equipment rentals and leases follow the normal amount tiers</li>
          <li>No self-approval · over-budget spend requires executive override · rejected items return with an explanation</li>
          <li>Related purchases (same vendor &amp; category within 7 days) approve at the combined tier — splitting to dodge thresholds is prohibited</li>
          <li>Requests pending over 48 hours escalate: an executive may then complete the approval alone (never on the capital tier)</li>
          <li>Submit within 10 business days of the expense date — later submissions are accepted but flagged</li>
        </ul>
      </details>

      {!queueView && (
        <div className="filters-row">
          <SelectInput value={status} onChange={setStatus} placeholder="All statuses"
            options={['pending', 'draft', 'approved', 'rejected'].map((s) => ({ value: s, label: s }))} />
        </div>
      )}

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Expense #</th><th>Date</th><th>Vendor</th><th>Category</th>
              <th className="num">Amount</th><th>Site</th><th>Submitted by</th><th>Approvals</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).map((e) => (
              <tr key={e.id} className="clickable" onClick={() => setOpenExpense(e)}>
                <td className="strong nowrap">{e.expense_number}</td>
                <td className="dim nowrap">{fmtDate(e.date)}</td>
                <td>{e.vendor || <span className="dim">vendor TBC</span>}</td>
                <td className="dim">{e.category}{!!e.is_capital && ' · capital'}</td>
                <td className="num strong">{e.amount === null ? <SourceBadge status="needs_number" /> : fmtMoney(e.amount)}</td>
                <td className="dim nowrap">{e.site_code}</td>
                <td className="dim">{e.submitted_by_name}</td>
                <td className="dim">{e.status === 'pending' ? requirementLabel(e) : e.approvals.length ? `${e.approvals.length} reviewed` : e.status === 'draft' ? '—' : 'auto'}</td>
                <td>
                  <StatusBadge status={e.status} />{' '}
                  {e.status === 'pending' && e.requirement?.overBudget && <Badge kind="danger">over budget</Badge>}
                  {e.status === 'pending' && e.escalated && <Badge kind="danger">48h — escalated</Badge>}
                  {e.status === 'pending' && e.requirement?.series && <Badge kind="warn">series tier</Badge>}
                  {!!e.late_submission && <Badge kind="warn">late</Badge>}
                </td>
              </tr>
            ))}
            {rows && rows.length === 0 && (
              <tr><td colSpan={9}><EmptyState>
                {view === 'drafts' ? 'You have no drafts.' : queueView ? 'Nothing is waiting for approval.' : 'No expenses in this month.'}
              </EmptyState></td></tr>
            )}
          </tbody>
        </table>
      </div>

      {(submitting || editingDraft) && (
        <ExpenseForm
          sites={siteList}
          defaultSite={site}
          initial={editingDraft}
          preset={editingDraft ? null : preset}
          onClose={closeForm}
          onSaved={(saved, warning) => {
            closeForm();
            const base = saved.status === 'approved'
              ? `${saved.expense_number} auto-approved (under $500, within budget).`
              : saved.status === 'draft'
                ? `${saved.expense_number} saved as a draft — submit it when the numbers are confirmed.`
                : `${saved.expense_number} submitted — ${requirementLabel(saved)}.`;
            setNotice(warning ? `${base} Note: ${warning}.` : base);
            refresh();
          }}
        />
      )}
      {editingBudgets && budgets && (
        <BudgetsModal month={month} site={site} budgets={budgets} onClose={() => setEditingBudgets(false)}
          onSaved={() => { setEditingBudgets(false); refresh(); }} />
      )}
      {openExpense && (
        <ExpenseDetail
          expense={openExpense}
          sites={siteList}
          onClose={() => setOpenExpense(null)}
          onChanged={refresh}
          onEditDraft={(e) => { setOpenExpense(null); setEditingDraft(e); }}
        />
      )}
    </>
  );
}
