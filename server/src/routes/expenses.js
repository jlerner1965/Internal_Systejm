const express = require('express');
const { get, all, run } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isPos, isNonNeg, isDate, today } = require('../validate');
const svc = require('../services');
const notify = require('../notify');

// ---- /api/expenses ----------------------------------------------------------
const expenses = express.Router();

function withMeta(expense) {
  const approvals = all(
    `SELECT ea.decision, ea.comment, ea.override, ea.escalated, ea.created_at, u.full_name AS approver, u.role AS approver_role
     FROM expense_approvals ea JOIN users u ON u.id = ea.approver_id
     WHERE ea.expense_id = ? ORDER BY ea.id`,
    expense.id
  );
  const requirement = expense.status === 'draft' ? null : svc.effectiveRequirement(expense);
  const escalation = svc.escalationState(expense);
  const approvedCount = approvals.filter((a) => a.decision === 'approved').length;
  const adminApprovedCount = approvals.filter((a) => a.decision === 'approved' && a.approver_role === 'admin').length;
  return {
    ...expense,
    approvals,
    requirement,
    approvedCount,
    adminApprovedCount,
    escalated: escalation.escalated,
    // Under escalation an executive may decide alone — except on the capital
    // tier, whose two-executive minimum never relaxes (policy §6).
    escalationDecidesAlone: escalation.escalated && !!requirement && requirement.minAdmin < 2,
  };
}

const fullRow = (id) =>
  get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);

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
  if (req.query.site) {
    clauses.push('e.site_code = ?');
    params.push(String(req.query.site));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = all(
    `SELECT e.*, u.full_name AS submitted_by_name
     FROM expenses e JOIN users u ON u.id = e.submitted_by
     ${where}
     ORDER BY CASE e.status WHEN 'pending' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, e.date DESC, e.id DESC
     LIMIT 500`,
    ...params
  );
  res.json(rows.map(withMeta));
});

expenses.get('/categories', (req, res) => res.json(svc.EXPENSE_CATEGORIES));

function siteCodeOrDefault(res, raw) {
  const code = isStr(raw) ? raw.trim() : 'CA-STK-01';
  if (!get('SELECT id FROM mine_sites WHERE code = ?', code)) {
    bad(res, `Unknown site code ${code} — every expense must carry the code of an existing site`);
    return null;
  }
  return code;
}

expenses.post('/', (req, res) => {
  const b = req.body || {};
  const draft = b.draft === true;
  if (!isDate(b.date)) return bad(res, 'Date is required (YYYY-MM-DD)');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) return bad(res, 'Category must be one of the policy categories');
  if (!isStr(b.purpose)) return bad(res, 'Business purpose / justification is required (policy §5)');
  if (!draft) {
    if (!isStr(b.vendor)) return bad(res, 'Vendor is required');
    if (!isPos(b.amount)) return bad(res, 'Amount must be greater than 0');
  } else {
    if (b.amount != null && b.amount !== '' && !isPos(b.amount)) return bad(res, 'Amount must be greater than 0 (or left empty while the draft still needs a number)');
    if (b.source_status != null && !svc.SOURCE_STATUSES.includes(b.source_status)) return bad(res, 'Source status must be confirmed, estimate or needs_number');
  }
  const isCapital = b.category === 'Equipment' && b.is_capital === true;
  if (!draft && svc.isCapitalTier(b.amount, b.category, isCapital) && b.purpose.trim().length < 20) {
    return bad(res, 'Purchases over $10,000 or capital equipment purchases need a written justification (a fuller note linking the purchase to the operating model)');
  }
  const site_code = siteCodeOrDefault(res, b.site_code);
  if (!site_code) return;
  const id = svc.createExpense(
    {
      date: b.date, vendor: isStr(b.vendor) ? b.vendor.trim() : null, category: b.category,
      amount: isPos(b.amount) ? b.amount : null, is_capital: isCapital,
      purpose: b.purpose.trim(), site_code,
      receipt_ref: isStr(b.receipt_ref) ? b.receipt_ref.trim() : null,
      source_status: draft ? b.source_status : null,
    },
    req.user.id,
    { draft }
  );
  const made = withMeta(fullRow(id));
  if (!draft) spendRaised(made, req.user);
  res.status(201).json(made);
});

// Spend at or over the review figure (Settings → Notify) earns an email — a
// heads-up to whoever wants one, not a gate.
function spendRaised(e, user) {
  const figure = notify.spendReviewAmount();
  if (!(figure > 0) || !(e.amount >= figure)) return;
  notify.raise('spend.over', {
    ref: { type: 'expense', id: e.id },
    subject: `Spend to review: ${e.vendor} $${Number(e.amount).toFixed(2)}`,
    body: `${user.full_name} logged $${Number(e.amount).toFixed(2)} to ${e.vendor} (${e.category}, ${e.expense_number}) — over the $${figure} review figure.\n`
      + `Purpose: ${e.purpose}\n\nOpen it: ${notify.link('/expenses')}`,
  });
}

// Drafts stay editable (planning placeholders — e.g. the Phase 2 equipment
// intake) until they are submitted into the approval queue.
expenses.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = get('SELECT * FROM expenses WHERE id = ?', id);
  if (!existing) return res.status(404).json({ error: 'Expense not found' });
  if (existing.status !== 'draft') return res.status(409).json({ error: 'Only draft expenses can be edited' });
  // Only whoever drafted it: a manager who rewrote someone else's draft could
  // otherwise submit it and approve it, since approval only excludes the owner.
  if (existing.submitted_by !== req.user.id) {
    return res.status(403).json({ error: 'Only the person who drafted it can edit it' });
  }
  const b = req.body || {};
  if (!isDate(b.date)) return bad(res, 'Date is required (YYYY-MM-DD)');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) return bad(res, 'Category must be one of the policy categories');
  if (!isStr(b.purpose)) return bad(res, 'Business purpose / justification is required (policy §5)');
  if (b.amount != null && b.amount !== '' && !isPos(b.amount)) return bad(res, 'Amount must be greater than 0 (or left empty while the draft still needs a number)');
  if (b.source_status != null && !svc.SOURCE_STATUSES.includes(b.source_status)) return bad(res, 'Source status must be confirmed, estimate or needs_number');
  const site_code = siteCodeOrDefault(res, b.site_code || existing.site_code);
  if (!site_code) return;
  svc.updateDraftExpense(id, {
    date: b.date, vendor: isStr(b.vendor) ? b.vendor.trim() : null, category: b.category,
    amount: isPos(b.amount) ? b.amount : null,
    is_capital: b.category === 'Equipment' && b.is_capital === true,
    purpose: b.purpose.trim(), site_code,
    receipt_ref: isStr(b.receipt_ref) ? b.receipt_ref.trim() : null,
    source_status: b.source_status,
  });
  res.json(withMeta(fullRow(id)));
});

expenses.post('/:id/submit', (req, res) => {
  const id = Number(req.params.id);
  const existing = get('SELECT * FROM expenses WHERE id = ?', id);
  if (!existing) return res.status(404).json({ error: 'Expense not found' });
  if (existing.submitted_by !== req.user.id) {
    return res.status(403).json({ error: 'Only the person who drafted it can submit it' });
  }
  if (
    svc.isCapitalTier(existing.amount, existing.category, existing.is_capital) &&
    String(existing.purpose || '').trim().length < 20
  ) {
    return bad(res, 'Purchases over $10,000 or capital equipment purchases need a written justification before submission');
  }
  svc.submitDraftExpense(id);
  const made = withMeta(fullRow(id));
  spendRaised(made, req.user);
  res.json(made);
});

expenses.post('/:id/approve', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  svc.decideExpense(id, req.user, 'approved', req.body?.comment);
  res.json(withMeta(fullRow(id)));
});

expenses.post('/:id/reject', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const comment = req.body?.comment;
  if (!isStr(comment)) return bad(res, 'A brief explanation is required when rejecting (policy §6)');
  svc.decideExpense(id, req.user, 'rejected', comment);
  res.json(withMeta(fullRow(id)));
});

// Withdraw your own approval from a still-pending expense (a mis-click, or
// an entry made while learning the system). Decided expenses keep every vote.
expenses.delete('/:id/approvals/mine', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  svc.retractApproval(id, req.user.id);
  res.json(withMeta(fullRow(id)));
});

// Payment marking feeds the plan-vs-actual view and the payment schedule:
// approved is a commitment, paid is cash out.
expenses.post('/:id/paid', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const date = isDate(b.date) ? b.date : today();
  svc.setExpensePaid(id, date);
  res.json(withMeta(fullRow(id)));
});

expenses.delete('/:id/paid', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  svc.setExpensePaid(id, null);
  res.json(withMeta(fullRow(id)));
});

expenses.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = get('SELECT id, status, submitted_by FROM expenses WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: 'Expense not found' });
  if (row.status === 'approved') {
    return res.status(409).json({ error: 'Approved expenses are part of the audit record and cannot be deleted (policy §9) — post an adjusting entry instead' });
  }
  const ownDraft = row.status === 'draft' && row.submitted_by === req.user.id;
  if (!ownDraft && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Requires admin role' });
  }
  run('DELETE FROM expenses WHERE id = ?', id);
  res.json({ ok: true });
});

// ---- /api/budgets -----------------------------------------------------------
const budgets = express.Router();

function budgetSite(req) {
  const raw = String(req.query.site || req.body?.site_code || '').trim();
  return raw || 'CA-STK-01';
}

budgets.get('/', (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month)) ? String(req.query.month) : today().slice(0, 7);
  const site = budgetSite(req);
  const categories = svc.EXPENSE_CATEGORIES.map((category) => ({ category, ...svc.budgetState(site, category, month) }));
  res.json({
    month,
    site,
    categories,
    needsNumbers: categories.filter((c) => c.source_status === 'needs_number').map((c) => c.category),
  });
});

budgets.put('/', requireRole('manager'), (req, res) => {
  const b = req.body || {};
  if (!/^\d{4}-\d{2}$/.test(String(b.month))) return bad(res, 'Month must be YYYY-MM');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) return bad(res, 'Unknown category');
  const site = budgetSite(req);
  if (!get('SELECT id FROM mine_sites WHERE code = ?', site)) return bad(res, `Unknown site code ${site}`);
  const status = b.source_status || 'estimate';
  if (!svc.SOURCE_STATUSES.includes(status)) return bad(res, 'Source status must be confirmed, estimate or needs_number');
  if (b.amount === null || b.amount === '' || b.amount === undefined) {
    // No amount and no placeholder wanted: remove the cap entirely.
    if (status === 'needs_number') {
      run(
        `INSERT INTO budgets (site_code, category, month, amount, source_status, source_note) VALUES (?, ?, ?, 0, 'needs_number', ?)
         ON CONFLICT (site_code, category, month) DO UPDATE SET amount = 0, source_status = 'needs_number', source_note = excluded.source_note`,
        site, b.category, b.month, isStr(b.source_note) ? b.source_note.trim() : null
      );
    } else {
      run('DELETE FROM budgets WHERE site_code = ? AND category = ? AND month = ?', site, b.category, b.month);
    }
  } else {
    if (!isNonNeg(b.amount)) return bad(res, 'Amount must be a number ≥ 0');
    run(
      `INSERT INTO budgets (site_code, category, month, amount, source_status, source_note) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (site_code, category, month) DO UPDATE SET amount = excluded.amount, source_status = excluded.source_status, source_note = excluded.source_note`,
      site, b.category, b.month, b.amount, status, isStr(b.source_note) ? b.source_note.trim() : null
    );
  }
  res.json({ category: b.category, month: b.month, site, ...svc.budgetState(site, b.category, b.month) });
});

module.exports = { expenses, budgets };
