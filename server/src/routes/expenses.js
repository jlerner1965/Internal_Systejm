const express = require('express');
const { get, all, run } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isPos, isNonNeg, isDate, today } = require('../validate');
const svc = require('../services');

// ---- /api/expenses ----------------------------------------------------------
const expenses = express.Router();

// Policy §6: a request an approver has not acted on within 48 hours escalates —
// it is flagged on every queue and counted on the executive dashboard.
function pendingHours(expense) {
  if (expense.status !== 'pending' || !expense.created_at) return 0;
  const t = Date.parse(String(expense.created_at).replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? (Date.now() - t) / 3600000 : 0;
}

function withMeta(expense) {
  const approvals = all(
    `SELECT ea.decision, ea.comment, ea.override, ea.created_at, u.full_name AS approver, u.role AS approver_role
     FROM expense_approvals ea JOIN users u ON u.id = ea.approver_id
     WHERE ea.expense_id = ? ORDER BY ea.id`,
    expense.id
  );
  const requirement = svc.effectiveRequirement(expense);
  const approvedCount = approvals.filter((a) => a.decision === 'approved').length;
  const adminApprovedCount = approvals.filter((a) => a.decision === 'approved' && a.approver_role === 'admin').length;
  return { ...expense, approvals, requirement, approvedCount, adminApprovedCount, escalated: pendingHours(expense) >= 48 };
}

expenses.get('/', (req, res) => {
  const clauses = [];
  const params = [];
  if (req.query.month) {
    clauses.push(`substr(e.date, 1, 7) = ?`);
    params.push(String(req.query.month));
  }
  if (req.query.status) {
    clauses.push('e.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.category) {
    clauses.push('e.category = ?');
    params.push(String(req.query.category));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = all(
    `SELECT e.*, u.full_name AS submitted_by_name
     FROM expenses e JOIN users u ON u.id = e.submitted_by
     ${where}
     ORDER BY CASE e.status WHEN 'pending' THEN 0 ELSE 1 END, e.date DESC, e.id DESC
     LIMIT 500`,
    ...params
  );
  res.json(rows.map(withMeta));
});

expenses.get('/categories', (req, res) => res.json(svc.EXPENSE_CATEGORIES));

expenses.post('/', (req, res) => {
  const b = req.body || {};
  if (!isDate(b.date)) return bad(res, 'Date is required (YYYY-MM-DD)');
  if (!isStr(b.vendor)) return bad(res, 'Vendor is required');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) return bad(res, 'Category must be one of the policy categories');
  if (!isPos(b.amount)) return bad(res, 'Amount must be greater than 0');
  if (!isStr(b.purpose)) return bad(res, 'Business purpose / justification is required (policy §5)');
  if (svc.isCapitalTier(b.amount, b.category) && b.purpose.trim().length < 20) {
    return bad(res, 'Purchases over $10,000 or of capital equipment need a written justification (a fuller note linking the purchase to the operating model)');
  }
  const id = svc.createExpense(
    {
      date: b.date, vendor: b.vendor.trim(), category: b.category, amount: b.amount,
      purpose: b.purpose.trim(), site_code: isStr(b.site_code) ? b.site_code.trim() : 'CA-STK-01',
      receipt_ref: isStr(b.receipt_ref) ? b.receipt_ref.trim() : null,
    },
    req.user.id
  );
  const created = get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);
  res.status(201).json(withMeta(created));
});

expenses.post('/:id/approve', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  svc.decideExpense(id, req.user, 'approved', req.body?.comment);
  const row = get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);
  res.json(withMeta(row));
});

expenses.post('/:id/reject', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const comment = req.body?.comment;
  if (!isStr(comment)) return bad(res, 'A brief explanation is required when rejecting (policy §6)');
  svc.decideExpense(id, req.user, 'rejected', comment);
  const row = get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);
  res.json(withMeta(row));
});

expenses.delete('/:id', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const row = get('SELECT id, status FROM expenses WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: 'Expense not found' });
  if (row.status === 'approved') {
    return res.status(409).json({ error: 'Approved expenses are part of the audit record and cannot be deleted (policy §9) — post an adjusting entry instead' });
  }
  run('DELETE FROM expenses WHERE id = ?', id);
  res.json({ ok: true });
});

// ---- /api/budgets -----------------------------------------------------------
const budgets = express.Router();

budgets.get('/', (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month)) ? String(req.query.month) : today().slice(0, 7);
  res.json({
    month,
    categories: svc.EXPENSE_CATEGORIES.map((category) => ({ category, ...svc.budgetState(category, month) })),
  });
});

budgets.put('/', requireRole('manager'), (req, res) => {
  const b = req.body || {};
  if (!/^\d{4}-\d{2}$/.test(String(b.month))) return bad(res, 'Month must be YYYY-MM');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) return bad(res, 'Unknown category');
  if (b.amount === null || b.amount === '' || b.amount === 0) {
    run('DELETE FROM budgets WHERE category = ? AND month = ?', b.category, b.month);
  } else {
    if (!isNonNeg(b.amount)) return bad(res, 'Amount must be a number ≥ 0');
    run(
      `INSERT INTO budgets (category, month, amount) VALUES (?, ?, ?)
       ON CONFLICT (category, month) DO UPDATE SET amount = excluded.amount`,
      b.category, b.month, b.amount
    );
  }
  res.json({ category: b.category, month: b.month, ...svc.budgetState(b.category, b.month) });
});

module.exports = { expenses, budgets };
