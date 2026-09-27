import { Hono } from 'hono';
import { runWithEnv } from './db.js';
import { ApiError } from './services.js';
import { authRequired } from './auth.js';

import authRoutes from './routes/auth-routes.js';
import usersRoutes from './routes/users.js';
import { minerals, warehouses, sites, customers, equipment } from './routes/masters.js';
import { domains, links } from './routes/locker.js';
import { webReports, campaigns, adResults, approvedAdSpend } from './routes/marketing.js';
import inventoryRoutes from './routes/inventory.js';
import productionRoutes from './routes/production.js';
import ordersRoutes from './routes/orders.js';
import invoicesRoutes from './routes/invoices.js';
import shipmentsRoutes from './routes/shipments.js';
import { expenses, budgets } from './routes/expenses.js';
import samplesRoutes from './routes/samples.js';
import planRoutes from './routes/plan.js';
import documentsRoutes from './routes/documents.js';
import brandRoutes from './routes/brand.js';
import attachmentsRoutes from './routes/attachments.js';
import backupRoutes from './routes/backup.js';
import dashboardRoutes from './routes/dashboard.js';

const app = new Hono();

app.get('/api/health', (c) => c.json({ ok: true }));
app.route('/api/auth', authRoutes);

// Everything below requires a session.
app.use('/api/*', authRequired);
app.route('/api/users', usersRoutes);
app.route('/api/minerals', minerals);
app.route('/api/warehouses', warehouses);
app.route('/api/sites', sites);
app.route('/api/customers', customers);
app.route('/api/equipment', equipment);
app.route('/api/locker/domains', domains);
app.route('/api/locker/links', links);
app.route('/api/marketing/web-reports', webReports);
app.route('/api/marketing/campaigns', campaigns);
app.route('/api/marketing/ad-results', adResults);
app.route('/api/marketing/approved-ad-spend', approvedAdSpend);
app.route('/api/inventory', inventoryRoutes);
app.route('/api/production', productionRoutes);
app.route('/api/orders', ordersRoutes);
app.route('/api/invoices', invoicesRoutes);
app.route('/api/shipments', shipmentsRoutes);
app.route('/api/expenses', expenses);
app.route('/api/budgets', budgets);
app.route('/api/samples', samplesRoutes);
app.route('/api/plan', planRoutes);
app.route('/api/documents', documentsRoutes);
app.route('/api/brand', brandRoutes);
app.route('/api/attachments', attachmentsRoutes);
app.route('/api/backup', backupRoutes);
app.route('/api/dashboard', dashboardRoutes);
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// Non-/api paths are served by Workers Assets (SPA fallback configured in
// wrangler.toml); with run_worker_first only /api/* reaches this code, but
// keep a fallback for completeness.
app.notFound((c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.text('Not found', 404)));

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Internal server error' }, 500);
});

export default {
  fetch: (request, env, ctx) => runWithEnv(env, () => app.fetch(request, env, ctx)),
};
