const path = require('node:path');
const fs = require('node:fs');
const express = require('express');

const { db, isNew, DB_PATH } = require('./db');
const { ensureSchema } = require('./schema');
ensureSchema(db);

const { maybeSeed } = require('./seed');
if (maybeSeed()) {
  console.log('Fresh database detected — seeded demo data for the Stockton operation.');
  console.log('Demo logins: admin/admin123 · donald/donald123 · amit/amit123 (admins) · shane/shane123 · nick/nick123 (managers) · andrew/andrew123 (staff)');
  console.log('Change every password after first sign-in.');
}

const { authRequired } = require('./auth');
const masters = require('./routes/masters');

const app = express();
app.disable('x-powered-by');
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', require('./routes/auth-routes'));
app.use('/api/users', authRequired, require('./routes/users'));
app.use('/api/minerals', authRequired, masters.minerals);
app.use('/api/warehouses', authRequired, masters.warehouses);
app.use('/api/sites', authRequired, masters.sites);
app.use('/api/customers', authRequired, masters.customers);
app.use('/api/equipment', authRequired, masters.equipment);
app.use('/api/inventory', authRequired, require('./routes/inventory'));
app.use('/api/production', authRequired, require('./routes/production'));
app.use('/api/orders', authRequired, require('./routes/orders'));
app.use('/api/invoices', authRequired, require('./routes/invoices'));
app.use('/api/shipments', authRequired, require('./routes/shipments'));
const expenseRoutes = require('./routes/expenses');
app.use('/api/expenses', authRequired, expenseRoutes.expenses);
app.use('/api/budgets', authRequired, expenseRoutes.budgets);
app.use('/api/dashboard', authRequired, require('./routes/dashboard'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built client (client/dist) with an SPA fallback.
const dist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  app.get('/', (req, res) =>
    res.type('text').send('Aragocor Minerals API is running. Build the UI with `npm run build`, then restart.')
  );
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Aragocor Minerals internal system — http://localhost:${PORT} (db: ${DB_PATH}${isNew ? ', new' : ''})`);
});
