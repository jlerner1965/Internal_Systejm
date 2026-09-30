// /api/import/:kind: rows from a spreadsheet, a batch at a time (worker/src/imports.js).
// Budgets are a manager's, as Set budgets is; spend and companies anyone who
// can log spend or add a company.
import { Hono } from 'hono';
import { requireRole } from '../auth.js';
import { readBody } from '../validate.js';
import { importBudgets, importExpenses, importCustomers, importedSpendDone } from '../imports.js';

export const imports = new Hono();

imports.post('/budgets', requireRole('manager'), async (c) => c.json({ results: await importBudgets(await readBody(c), c.get('user').id) }));
imports.post('/expenses', async (c) => c.json({ results: await importExpenses(await readBody(c), c.get('user').id) }));
imports.post('/expenses/done', async (c) => c.json(await importedSpendDone(await readBody(c), c.get('user'))));
imports.post('/customers', async (c) => c.json({ results: await importCustomers(await readBody(c), c.get('user').id) }));
