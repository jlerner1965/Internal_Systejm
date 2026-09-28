import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isNonNeg, isDate, today, readBody } from '../validate.js';
import * as svc from '../services.js';
import * as notify from '../notify.js';

// ---- /api/expenses ----------------------------------------------------------
export const expenses = new Hono();

// Approvals, tier and escalation for one expense — through the same list
// helper, so a row reads the same here as in any list it appears in.
async function withMeta(expense) {
  return { ...expense, ...(await svc.expensesMeta([expense]))[0] };
}

const fullRow = (id) =>
  get('SELECT e.*, u.full_name AS submitted_by_name FROM expenses e JOIN users u ON u.id = e.submitted_by WHERE e.id = ?', id);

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
  if (c.req.query('site')) {
    clauses.push('e.site_code = ?');
    params.push(String(c.req.query('site')));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await all(
    `SELECT e.*, u.full_name AS submitted_by_name
     FROM expenses e JOIN users u ON u.id = e.submitted_by
     ${where}
     ORDER BY CASE e.status WHEN 'draft' THEN 0 ELSE 1 END, e.date DESC, e.id DESC
     LIMIT 500`,
    ...params
  );
  const metas = await svc.expensesMeta(rows);
  return c.json(rows.map((row, i) => ({ ...row, ...metas[i] })));
});

expenses.get('/categories', (c) => c.json(svc.EXPENSE_CATEGORIES));

async function requireSiteCode(raw) {
  const code = isStr(raw) ? raw.trim() : 'CA-STK-01';
  if (!(await get('SELECT id FROM mine_sites WHERE code = ?', code))) {
    throw badReq(`Unknown site code ${code} — every expense must carry the code of an existing site`);
  }
  return code;
}

expenses.post('/', async (c) => {
  const b = await readBody(c);
  const draft = b.draft === true;
  if (!isDate(b.date)) throw badReq('Date is required (YYYY-MM-DD)');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) throw badReq('Category must be one of the policy categories');
  if (!isStr(b.purpose)) throw badReq('What it was for is required');
  if (!draft) {
    if (!isStr(b.vendor)) throw badReq('Vendor is required');
    if (!isPos(b.amount)) throw badReq('Amount must be greater than 0');
  } else {
    if (b.amount != null && b.amount !== '' && !isPos(b.amount)) throw badReq('Amount must be greater than 0 (or left empty while the draft still needs a number)');
    if (b.source_status != null && !svc.SOURCE_STATUSES.includes(b.source_status)) throw badReq('Source status must be confirmed, estimate or needs_number');
  }
  const isCapital = b.category === 'Equipment' && b.is_capital === true;
  const site_code = await requireSiteCode(b.site_code);
  const id = await svc.createExpense(
    {
      date: b.date, vendor: isStr(b.vendor) ? b.vendor.trim() : null, category: b.category,
      amount: isPos(b.amount) ? b.amount : null, is_capital: isCapital,
      purpose: b.purpose.trim(), site_code,
      receipt_ref: isStr(b.receipt_ref) ? b.receipt_ref.trim() : null,
      source_status: draft ? b.source_status : null,
    },
    c.get('user').id,
    { draft }
  );
  const made = await withMeta(await fullRow(id));
  if (!draft) await spendRaised(made, c.get('user'));
  return c.json(made, 201);
});

// Spend at or over the review figure (Settings → Notify) earns an email — a
// heads-up to whoever wants one, not a gate.
async function spendRaised(e, user) {
  const figure = await notify.spendReviewAmount();
  if (!(figure > 0) || !(e.amount >= figure)) return;
  await notify.raise('spend.over', {
    ref: { type: 'expense', id: e.id },
    subject: `Spend to review: ${e.vendor} $${Number(e.amount).toFixed(2)}`,
    body: `${user.full_name} logged $${Number(e.amount).toFixed(2)} to ${e.vendor} (${e.category}, ${e.expense_number}) — over the $${figure} review figure.\n`
      + `Purpose: ${e.purpose}\n\nOpen it: ${notify.link('/expenses')}`,
  });
}

// Anything can be edited — a wrong figure is fixed in place, not adjusted
// around. Managers edit any entry; staff their own.
expenses.put('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await get('SELECT * FROM expenses WHERE id = ?', id);
  if (!existing) return c.json({ error: 'Expense not found' }, 404);
  const user = c.get('user');
  if (existing.submitted_by !== user.id && user.role === 'staff') {
    return c.json({ error: 'Only the person who logged it, or a manager, can edit it' }, 403);
  }
  const b = await readBody(c);
  if (!isDate(b.date)) throw badReq('Date is required (YYYY-MM-DD)');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) throw badReq('Category must be one of the policy categories');
  if (!isStr(b.purpose)) throw badReq('What it was for is required');
  if (b.amount != null && b.amount !== '' && !isPos(b.amount)) throw badReq('Amount must be greater than 0 (or left empty while a draft still needs a number)');
  if (b.source_status != null && !svc.SOURCE_STATUSES.includes(b.source_status)) throw badReq('Source status must be confirmed, estimate or needs_number');
  const site_code = await requireSiteCode(b.site_code || existing.site_code);
  await svc.updateExpense(id, {
    date: b.date, vendor: isStr(b.vendor) ? b.vendor.trim() : null, category: b.category,
    amount: isPos(b.amount) ? b.amount : null,
    is_capital: b.category === 'Equipment' && b.is_capital === true,
    purpose: b.purpose.trim(), site_code,
    receipt_ref: isStr(b.receipt_ref) ? b.receipt_ref.trim() : null,
    source_status: b.source_status,
  });
  return c.json(await withMeta(await fullRow(id)));
});

// A draft goes on the books once its figures are in.
expenses.post('/:id/submit', async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await get('SELECT * FROM expenses WHERE id = ?', id);
  if (!existing) return c.json({ error: 'Expense not found' }, 404);
  const user = c.get('user');
  if (existing.submitted_by !== user.id && user.role === 'staff') {
    return c.json({ error: 'Only the person who drafted it, or a manager, can log it' }, 403);
  }
  await svc.submitDraftExpense(id);
  const made = await withMeta(await fullRow(id));
  await spendRaised(made, user);
  return c.json(made);
});

// Payment marking feeds the plan-vs-actual view and the payment schedule:
// approved is a commitment, paid is cash out.
expenses.post('/:id/paid', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  const date = isDate(b?.date) ? b.date : today();
  await svc.setExpensePaid(id, date);
  return c.json(await withMeta(await fullRow(id)));
});

expenses.delete('/:id/paid', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  await svc.setExpensePaid(id, null);
  return c.json(await withMeta(await fullRow(id)));
});

// Managers remove any entry; staff their own drafts.
expenses.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const row = await get('SELECT id, status, submitted_by FROM expenses WHERE id = ?', id);
  if (!row) return c.json({ error: 'Expense not found' }, 404);
  const user = c.get('user');
  const ownDraft = row.status === 'draft' && row.submitted_by === user.id;
  if (!ownDraft && user.role === 'staff') return c.json({ error: 'A manager removes logged spend' }, 403);
  await run('DELETE FROM expenses WHERE id = ?', id);
  return c.json({ ok: true });
});

// ---- /api/budgets -----------------------------------------------------------
export const budgets = new Hono();

budgets.get('/', async (c) => {
  const month = /^\d{4}-\d{2}$/.test(String(c.req.query('month'))) ? String(c.req.query('month')) : today().slice(0, 7);
  const site = isStr(c.req.query('site')) ? c.req.query('site').trim() : 'CA-STK-01';
  const budgetOf = await svc.budgetTable([month], site);
  const categories = svc.EXPENSE_CATEGORIES.map((category) => {
    const { paid, ...state } = budgetOf(site, category, month);
    return { category, ...state };
  });
  return c.json({
    month,
    site,
    categories,
    needsNumbers: categories.filter((x) => x.source_status === 'needs_number').map((x) => x.category),
  });
});

budgets.put('/', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  if (!/^\d{4}-\d{2}$/.test(String(b.month))) throw badReq('Month must be YYYY-MM');
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) throw badReq('Unknown category');
  const site = isStr(b.site_code) ? b.site_code.trim() : 'CA-STK-01';
  if (!(await get('SELECT id FROM mine_sites WHERE code = ?', site))) throw badReq(`Unknown site code ${site}`);
  const status = b.source_status || 'estimate';
  if (!svc.SOURCE_STATUSES.includes(status)) throw badReq('Source status must be confirmed, estimate or needs_number');
  if (b.amount === null || b.amount === '' || b.amount === undefined) {
    // No amount and no placeholder wanted: remove the cap entirely.
    if (status === 'needs_number') {
      await run(
        `INSERT INTO budgets (site_code, category, month, amount, source_status, source_note) VALUES (?, ?, ?, 0, 'needs_number', ?)
         ON CONFLICT (site_code, category, month) DO UPDATE SET amount = 0, source_status = 'needs_number', source_note = excluded.source_note`,
        site, b.category, b.month, isStr(b.source_note) ? b.source_note.trim() : null
      );
    } else {
      await run('DELETE FROM budgets WHERE site_code = ? AND category = ? AND month = ?', site, b.category, b.month);
    }
  } else {
    if (!isNonNeg(b.amount)) throw badReq('Amount must be a number ≥ 0');
    await run(
      `INSERT INTO budgets (site_code, category, month, amount, source_status, source_note) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (site_code, category, month) DO UPDATE SET amount = excluded.amount, source_status = excluded.source_status, source_note = excluded.source_note`,
      site, b.category, b.month, b.amount, status, isStr(b.source_note) ? b.source_note.trim() : null
    );
  }
  return c.json({ category: b.category, month: b.month, site, ...(await svc.budgetState(site, b.category, b.month)) });
});
