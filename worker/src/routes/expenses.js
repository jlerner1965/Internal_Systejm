import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isNonNeg, isDate, today, readBody } from '../validate.js';
import * as svc from '../services.js';

// ---- /api/expenses ----------------------------------------------------------
export const expenses = new Hono();

// Policy §6: a request an approver has not acted on within 48 hours escalates —
// it is flagged on every queue and counted on the executive dashboard.
function pendingHours(expense) {
  if (expense.status !== 'pending' || !expense.created_at) return 0;
  const t = Date.parse(String(expense.created_at).replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? (Date.now() - t) / 3600000 : 0;
}

async function withMeta(expense) {
  const approvals = await all(
    `SELECT ea.decision, ea.comment, ea.override, ea.created_at, u.full_name AS approver, u.role AS approver_role
     FROM expense_approvals ea JOIN users u ON u.id = ea.approver_id
     WHERE ea.expense_id = ? ORDER BY ea.id`,
    expense.id
  );
  const requirement = await svc.effectiveRequirement(expense);
  const approvedCount = approvals.filter((a) => a.decision === 'approved').length;
  const adminApprovedCount = approvals.filter((a) => a.decision === 'approved' && a.approver_role === 'admin').length;
  return { ...expense, approvals, requirement, approvedCount, adminApprovedCount, escalated: pendingHours(expense) >= 48 };
}

expenses.get('/', async (c) => {
  const clauses = [];
  const params = [];
  if (c.req.query('month')) {
    clauses.push(`substr(e.date, 1, 7) = ?`);
    params.push(String(c.req.query('month')));
  }
  if (c.req.query('status')) {
    clauses.push('e.status = ?');
    params.push(String(c.req.query('status')));
  }
  if (c.req.query('category')) {
    clauses.push('e.category = ?');
    params.push(String(c.req.query('category')));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await all(
    `SELECT e.*, u.full_name AS submitted_by_name
     FROM expenses e JOIN users u ON u.id = e.submitted_by
     ${where}
     ORDER BY CASE e.status WHEN 'pending' THEN 0 ELSE 1 END, e.date DESC, e.id DESC
     LIMIT 500`,
    ...params
  );
  return c.json(await Promise.all(rows.map(withMeta)));
});

expenses.get('/categories', (c) => c.json(svc.EXPENSE_CATEGORIES));

expenses.post('/', async (c) => {
  const b = await readBody(c);
  if (!isDate(b.date)) throw badReq('Date is required (YYYY-MM-DD)');
  if (!isStr(b.vendor)) throw badReq('Vendor is required');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) throw badReq('Category must be one of the policy categories');
  if (!isPos(b.amount)) throw badReq('Amount must be greater than 0');
  if (!isStr(b.purpose)) throw badReq('Business purpose / justification is required (policy §5)');
  if (svc.isCapitalTier(b.amount, b.category) && b.purpose.trim().length < 20) {
    throw badReq('Purchases over $10,000 or of capital equipment need a written justification (a fuller note linking the purchase to the operating model)');
  }
  const id = await svc.createExpense(
    {
      date: b.date, vendor: b.vendor.trim(), category: b.category, amount: b.amount,
      purpose: b.purpose.trim(), site_code: isStr(b.site_code) ? b.site_code.trim() : 'CA-STK-01',
      receipt_ref: isStr(b.receipt_ref) ? b.receipt_ref.trim() : null,
    },
    c.get('user').id
  );
  const created = await get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);
  return c.json(await withMeta(created), 201);
});

expenses.post('/:id/approve', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  await svc.decideExpense(id, c.get('user'), 'approved', b?.comment);
  const row = await get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);
  return c.json(await withMeta(row));
});

expenses.post('/:id/reject', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  if (!isStr(b?.comment)) throw badReq('A brief explanation is required when rejecting (policy §6)');
  await svc.decideExpense(id, c.get('user'), 'rejected', b.comment);
  const row = await get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);
  return c.json(await withMeta(row));
});

expenses.delete('/:id', requireRole('admin'), async (c) => {
  const id = Number(c.req.param('id'));
  const row = await get('SELECT id, status FROM expenses WHERE id = ?', id);
  if (!row) return c.json({ error: 'Expense not found' }, 404);
  if (row.status === 'approved') {
    return c.json({ error: 'Approved expenses are part of the audit record and cannot be deleted (policy §9) — post an adjusting entry instead' }, 409);
  }
  await run('DELETE FROM expenses WHERE id = ?', id);
  return c.json({ ok: true });
});

// ---- /api/budgets -----------------------------------------------------------
export const budgets = new Hono();

budgets.get('/', async (c) => {
  const month = /^\d{4}-\d{2}$/.test(String(c.req.query('month'))) ? String(c.req.query('month')) : today().slice(0, 7);
  return c.json({
    month,
    categories: await Promise.all(
      svc.EXPENSE_CATEGORIES.map(async (category) => ({ category, ...(await svc.budgetState(category, month)) }))
    ),
  });
});

budgets.put('/', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  if (!/^\d{4}-\d{2}$/.test(String(b.month))) throw badReq('Month must be YYYY-MM');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) throw badReq('Unknown category');
  if (b.amount === null || b.amount === '' || b.amount === 0) {
    await run('DELETE FROM budgets WHERE category = ? AND month = ?', b.category, b.month);
  } else {
    if (!isNonNeg(b.amount)) throw badReq('Amount must be a number ≥ 0');
    await run(
      `INSERT INTO budgets (category, month, amount) VALUES (?, ?, ?)
       ON CONFLICT (category, month) DO UPDATE SET amount = excluded.amount`,
      b.category, b.month, b.amount
    );
  }
  return c.json({ category: b.category, month: b.month, ...(await svc.budgetState(b.category, b.month)) });
});
