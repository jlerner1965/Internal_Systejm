const path = require('node:path');
const fs = require('node:fs');
const express = require('express');

const { db } = require('./db');
const { ensureSchema, primeDocSequences } = require('./schema');
ensureSchema(db);

const { maybeSeed } = require('./seed');
const seeded = maybeSeed();
// After the seed, so a freshly seeded database's invoice numbers are already
// covered by the document register's sequence.
primeDocSequences(db);

const { authRequired } = require('./auth');
const masters = require('./routes/masters');
const locker = require('./routes/locker');
const marketing = require('./routes/marketing');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1); // hosted behind a TLS proxy
// The same security headers and write guard as the Cloudflare Worker (see
// worker/src/index.js for why each is there).
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // The website's form posts from another origin, with its own key (routes/inbound.js).
  if (req.path.startsWith('/inbound/')) return next();
  // So do the Google Ads and Google Analytics scripts, from Google's servers
  // (routes/ads.js, routes/ga4.js).
  if (req.path === '/ads/sync' || req.path === '/ads/sync/') return next();
  if (req.path === '/ga4/push' || req.path === '/ga4/push/') return next();
  const site = req.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') {
    return res.status(403).json({ error: 'Requests from other sites are refused' });
  }
  const type = String(req.get('Content-Type') || '').toLowerCase();
  if (type && !type.startsWith('application/json')) {
    return res.status(415).json({ error: 'Send the request body as JSON' });
  }
  next();
});
// The Google Analytics script's way in reads its own body, after its key and
// to a limit of its own (routes/ga4.js).
app.use('/api/ga4/push', require('./routes/ga4').push);
app.use(express.json({ limit: '40mb' })); // base64 document uploads (25 MB inflates by a third)

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api/inbound', require('./routes/inbound'));
app.use('/api/ads/sync', require('./routes/ads').sync);
app.use('/api/auth', require('./routes/auth-routes'));
app.use('/api/users', authRequired, require('./routes/users'));
app.use('/api/minerals', authRequired, masters.minerals);
app.use('/api/warehouses', authRequired, masters.warehouses);
app.use('/api/sites', authRequired, masters.sites);
app.use('/api/customers', authRequired, require('./routes/leads'));
app.use('/api/customers', authRequired, masters.customers);
app.use('/api/equipment', authRequired, masters.equipment);
app.use('/api/locker/domains', authRequired, locker.domains);
app.use('/api/locker/links', authRequired, locker.links);
app.use('/api/locker/files', authRequired, locker.files);
app.use('/api/marketing/web-reports', authRequired, marketing.webReports);
app.use('/api/marketing/campaigns', authRequired, marketing.campaigns);
app.use('/api/marketing/ad-results', authRequired, marketing.adResults);
app.use('/api/marketing/approved-ad-spend', authRequired, marketing.approvedAdSpend);
app.use('/api/marketing/ga', authRequired, marketing.ga);
app.use('/api/inventory', authRequired, require('./routes/inventory'));
app.use('/api/production', authRequired, require('./routes/production'));
app.use('/api/orders', authRequired, require('./routes/orders'));
app.use('/api/invoices', authRequired, require('./routes/invoices'));
app.use('/api/shipments', authRequired, require('./routes/shipments'));
const expenseRoutes = require('./routes/expenses');
app.use('/api/expenses', authRequired, expenseRoutes.expenses);
app.use('/api/budgets', authRequired, expenseRoutes.budgets);
app.use('/api/samples', authRequired, require('./routes/samples'));
app.use('/api/plan', authRequired, require('./routes/plan'));
app.use('/api/documents', authRequired, require('./routes/documents'));
app.use('/api/brand', authRequired, require('./routes/brand'));
app.use('/api/attachments', authRequired, require('./routes/attachments'));
app.use('/api/backup', authRequired, require('./routes/backup'));
app.use('/api/dashboard', authRequired, require('./routes/dashboard'));
app.use('/api/notify', authRequired, require('./routes/notify'));
app.use('/api/search', authRequired, require('./routes/search'));
app.use('/api/comments', authRequired, require('./routes/comments'));
app.use('/api/tasks', authRequired, require('./routes/tasks'));
app.use('/api/inbox', authRequired, require('./routes/inbox'));
app.use('/api/people', authRequired, require('./routes/people'));
app.use('/api/ads', authRequired, require('./routes/ads').router);
app.use('/api/setup', authRequired, require('./routes/setup'));

// The time-based work: the notifications sweep (notify.js), the Google
// Analytics pull with a key file (ga4.js; the Google script needs nothing
// here), the going-cold nudges and the digest (hub.js), the nightly backup
// (backups.js) —
// shortly after boot, then every six hours; each is once a day or once per
// thing by itself. Skipped under test, where the tests call them directly.
if (process.env.NODE_ENV !== 'test' && !process.env.NOTIFY_NO_SWEEP) {
  const { sweep } = require('./notify');
  const ga4 = require('./ga4');
  const morning = async () => {
    await sweep().catch((err) => console.error('notification sweep failed:', err));
    await ga4.morningPull();
    try { require('./hub').goingCold(); } catch (err) { console.error('going-cold nudges failed:', err); }
    try { require('./backups').nightly(); } catch (err) { console.error('nightly backup failed:', err); }
    await require('./hub').digests().catch((err) => console.error('morning digest failed:', err));
  };
  setTimeout(morning, 5000).unref();
  setInterval(morning, 6 * 3600 * 1000).unref();
}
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

module.exports = { app, seeded };
