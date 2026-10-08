import { Hono } from 'hono';
import { get, all, run, batch } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isNonNeg, isDate, isMonth, today, readBody } from '../validate.js';
import * as svc from '../services.js';
import * as notify from '../notify.js';
import { round2 } from '../money.js';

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
// A budget is one fixed amount per site and category, the same every month
// until a manager changes it; every change is kept in budget_changes. The
// month asked for is the month whose spend is set against it.
export const budgets = new Hono();

budgets.get('/', async (c) => {
  const month = /^\d{4}-\d{2}$/.test(String(c.req.query('month'))) ? String(c.req.query('month')) : today().slice(0, 7);
  const site = isStr(c.req.query('site')) ? c.req.query('site').trim() : 'CA-STK-01';
  const budgetOf = await svc.budgetTable([month], site);
  const categories = svc.EXPENSE_CATEGORIES.map((category) => {
    const { paid, ...state } = budgetOf(site, category, month);
    return { category, ...state };
  });
  return c.json({ month, site, categories });
});

// A budget set out line by line over a run of months (budget_plans: the Q4
// 2026 marketing budget, James, 8 Oct 2026), shown in any of its months:
// each line by month, the totals worked out here, and beside each month the
// spend logged under the plan's category, across every site. Logged means
// on the books, as the meters above count it (drafts are not). A reserve has
// no months, so spend above a month's plan is added up as what the reserve
// may be covering.
function monthsBetween(first, last) {
  const out = [];
  let [y, m] = first.split('-').map(Number);
  for (let ym = first; ym <= last; ym = `${y}-${String(m).padStart(2, '0')}`) {
    out.push(ym);
    if (++m > 12) { m = 1; y += 1; }
  }
  return out;
}

budgets.get('/plans', async (c) => {
  const month = isMonth(c.req.query('month')) ? c.req.query('month') : today().slice(0, 7);
  const plans = await all('SELECT * FROM budget_plans WHERE ? BETWEEN first_month AND last_month ORDER BY id', month);
  if (!plans.length) return c.json({ month, plans: [] });
  const ids = JSON.stringify(plans.map((p) => p.id));
  const lines = await all('SELECT * FROM budget_plan_lines WHERE plan_id IN (SELECT value FROM json_each(?)) ORDER BY plan_id, position', ids);
  const logged = await all(
    `SELECT category, substr(date, 1, 7) AS month, SUM(amount) AS spent
       FROM expenses
      WHERE status = 'approved' AND category IN (SELECT value FROM json_each(?))
        AND substr(date, 1, 7) BETWEEN ? AND ?
      GROUP BY category, month`,
    JSON.stringify([...new Set(plans.map((p) => p.category))]),
    plans.reduce((a, p) => (p.first_month < a ? p.first_month : a), plans[0].first_month),
    plans.reduce((a, p) => (p.last_month > a ? p.last_month : a), plans[0].last_month)
  );
  const spentIn = new Map(logged.map((r) => [`${r.category}|${r.month}`, r.spent]));
  return c.json({
    month,
    plans: plans.map((p) => {
      const months = monthsBetween(p.first_month, p.last_month);
      const own = lines.filter((l) => l.plan_id === p.id).map(({ plan_id, months_json, ...l }) => ({
        ...l, months: months_json ? JSON.parse(months_json) : null,
      }));
      const groups = [];
      for (const l of own) {
        let g = groups.find((x) => x.group === l.line_group);
        if (!g) groups.push(g = { group: l.line_group, total: 0, lines: [] });
        g.lines.push(l);
        g.total = round2(g.total + l.total);
      }
      const byMonth = months.map((m) => ({
        month: m,
        planned: round2(own.reduce((sum, l) => sum + (l.months?.[m] || 0), 0)),
        logged: round2(spentIn.get(`${p.category}|${m}`) || 0),
      }));
      return {
        plan_key: p.plan_key, title: p.title, category: p.category, first_month: p.first_month, last_month: p.last_month,
        total: p.total, reserve: p.reserve, approval: p.approval, notes: p.notes,
        lines_total: round2(own.reduce((sum, l) => sum + l.total, 0)),
        months: byMonth,
        logged_total: round2(byMonth.reduce((sum, m) => sum + m.logged, 0)),
        above_plan: round2(byMonth.reduce((sum, m) => sum + Math.max(0, m.logged - m.planned), 0)),
        groups,
      };
    }),
  });
});

// The history of one site's budgets, newest first.
budgets.get('/history', async (c) => {
  const site = isStr(c.req.query('site')) ? c.req.query('site').trim() : 'CA-STK-01';
  return c.json(await all(
    `SELECT b.id, b.category, b.amount, b.source, b.changed_at, u.full_name AS changed_by_name
       FROM budget_changes b LEFT JOIN users u ON u.id = b.changed_by
      WHERE b.site_code = ? ORDER BY b.id DESC LIMIT 50`, site
  ));
});

/**
 * Sets (or, with no amount, takes off) one category's fixed budget, and writes
 * the change down. Unchanged amounts write nothing. Shared with the import.
 */
export async function setFixedBudget(site, category, amount, userId, source = 'app') {
  const had = await get('SELECT amount FROM fixed_budgets WHERE site_code = ? AND category = ?', site, category);
  if (amount == null) {
    if (!had) return false;
    await batch([
      { sql: 'DELETE FROM fixed_budgets WHERE site_code = ? AND category = ?', params: [site, category] },
      { sql: 'INSERT INTO budget_changes (site_code, category, amount, source, changed_by) VALUES (?, ?, NULL, ?, ?)', params: [site, category, source, userId ?? null] },
    ]);
    return true;
  }
  if (had && Math.abs(had.amount - amount) < 0.005) return false;
  await batch([
    {
      sql: `INSERT INTO fixed_budgets (site_code, category, amount, updated_by, updated_at) VALUES (?, ?, ?, ?, datetime('now'))
            ON CONFLICT (site_code, category) DO UPDATE SET amount = excluded.amount, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      params: [site, category, amount, userId ?? null],
    },
    { sql: 'INSERT INTO budget_changes (site_code, category, amount, source, changed_by) VALUES (?, ?, ?, ?, ?)', params: [site, category, amount, source, userId ?? null] },
  ]);
  return true;
}

budgets.put('/', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  if (!svc.EXPENSE_CATEGORIES.includes(b.category)) throw badReq('Unknown category');
  const site = isStr(b.site_code) ? b.site_code.trim() : 'CA-STK-01';
  if (!(await get('SELECT id FROM mine_sites WHERE code = ?', site))) throw badReq(`Unknown site code ${site}`);
  const none = b.amount === null || b.amount === '' || b.amount === undefined;
  if (!none && !isNonNeg(b.amount)) throw badReq('Amount must be a number ≥ 0');
  await setFixedBudget(site, b.category, none ? null : Math.round(b.amount * 100) / 100, c.get('user').id);
  const month = /^\d{4}-\d{2}$/.test(String(b.month)) ? String(b.month) : today().slice(0, 7);
  return c.json({ category: b.category, site, ...(await svc.budgetState(site, b.category, month)) });
});
