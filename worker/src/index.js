import { Hono } from 'hono';
import { runWithEnv, get } from './db.js';
import { ApiError } from './services.js';
import { authRequired } from './auth.js';

import authRoutes from './routes/auth-routes.js';
import usersRoutes from './routes/users.js';
import { minerals, warehouses, sites, customers, equipment } from './routes/masters.js';
import { domains, links, files as assetFiles } from './routes/locker.js';
import { webReports, campaigns, adResults, approvedAdSpend, ga, results as marketingResults } from './routes/marketing.js';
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
import notifyRoutes from './routes/notify.js';
import searchRoutes from './routes/search.js';
import commentsRoutes from './routes/comments.js';
import tasksRoutes from './routes/tasks.js';
import inboxRoutes from './routes/inbox.js';
import peopleRoutes from './routes/people.js';
import { morningJob } from './morning.js';
import { recordError } from './problems.js';
import leadsRoutes from './routes/leads.js';
import inboundRoutes from './routes/inbound.js';
import { sync as adsSync, router as adsRoutes } from './routes/ads.js';
import { push as gaPush } from './routes/ga4.js';
import setupRoutes from './routes/setup.js';
import { router as websiteRoutes } from './routes/website.js';
import { router as websiteHistoryRoutes } from './routes/website-history.js';
import { router as deletedRoutes } from './routes/deleted.js';
import { imports as importRoutes } from './routes/imports.js';

const app = new Hono();

// Security headers on every API response. Pages and files of the app itself
// are static assets that never reach this code; they get the same set from
// client/public/_headers. SAMEORIGIN rather than DENY because the Documents
// page shows a stored file in an iframe of its own.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
};
app.use('/api/*', async (c, next) => {
  await next();
  const res = new Response(c.res.body, c.res); // a fetched response's headers are read-only
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!res.headers.has(name)) res.headers.set(name, value);
  }
  c.res = res;
});

// Writes come only from this app's own pages. The session cookie is
// SameSite=Lax, which keeps it off cross-site POSTs, but not off requests from
// other sites under the same workers.dev account, and a sign-in needs no
// cookie at all. So: browsers label where a request came from, and anything
// but this origin is refused; and a body labelled as anything but JSON is
// refused, which is every body a plain HTML form can send. A write with no
// type is a button press with no body (sign out, confirm an order): browsers
// send those as Content-Length: 0, which the runtime may hand over as an
// empty body stream rather than none, so the label is what is checked.
app.use('/api/*', async (c, next) => {
  // The website's form posts from another origin, with its own key (routes/inbound.js);
  // so do the Google Ads and Google Analytics scripts, from Google's servers
  // (routes/ads.js, routes/ga4.js).
  const pathname = new URL(c.req.url).pathname;
  const keyed = pathname.startsWith('/api/inbound/') || pathname === '/api/ads/sync' || pathname === '/api/ads/sync/'
    || pathname === '/api/ga4/push' || pathname === '/api/ga4/push/';
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !keyed) {
    const site = c.req.header('Sec-Fetch-Site');
    if (site && site !== 'same-origin' && site !== 'none') {
      return c.json({ error: 'Requests from other sites are refused' }, 403);
    }
    const type = String(c.req.header('Content-Type') || '').toLowerCase();
    if (type && !type.startsWith('application/json')) {
      return c.json({ error: 'Send the request body as JSON' }, 415);
    }
  }
  await next();
});

// The deploy's Verify step reads this: it waits until the answer names the
// commit it just shipped (GIT_SHA, passed with `wrangler deploy --var`), and
// db: true proves the Worker can reach D1, not only that it starts. 503 when
// it cannot, so an uptime monitor sees a database outage too.
app.get('/api/health', async (c) => {
  const sha = c.env.GIT_SHA || 'dev';
  try {
    await get('SELECT 1 AS ok');
    return c.json({ ok: true, db: true, sha });
  } catch (err) {
    console.error('health: the database check failed', err);
    return c.json({ ok: false, db: false, sha, error: 'Database check failed' }, 503);
  }
});
app.route('/api/auth', authRoutes);
app.route('/api/inbound', inboundRoutes);
app.route('/api/ads/sync', adsSync);
app.route('/api/ga4/push', gaPush);

// Everything below requires a session.
app.use('/api/*', authRequired);
app.route('/api/users', usersRoutes);
app.route('/api/minerals', minerals);
app.route('/api/warehouses', warehouses);
app.route('/api/sites', sites);
app.route('/api/customers', leadsRoutes);
app.route('/api/customers', customers);
app.route('/api/equipment', equipment);
app.route('/api/locker/domains', domains);
app.route('/api/locker/links', links);
app.route('/api/locker/files', assetFiles);
app.route('/api/deleted', deletedRoutes);
app.route('/api/website/history', websiteHistoryRoutes);
app.route('/api/website', websiteRoutes);
app.route('/api/marketing/web-reports', webReports);
app.route('/api/marketing/campaigns', campaigns);
app.route('/api/marketing/ad-results', adResults);
app.route('/api/marketing/approved-ad-spend', approvedAdSpend);
app.route('/api/marketing/ga', ga);
app.route('/api/marketing/results', marketingResults);
app.route('/api/inventory', inventoryRoutes);
app.route('/api/production', productionRoutes);
app.route('/api/orders', ordersRoutes);
app.route('/api/invoices', invoicesRoutes);
app.route('/api/shipments', shipmentsRoutes);
app.route('/api/expenses', expenses);
app.route('/api/budgets', budgets);
app.route('/api/import', importRoutes);
app.route('/api/samples', samplesRoutes);
app.route('/api/plan', planRoutes);
app.route('/api/documents', documentsRoutes);
app.route('/api/brand', brandRoutes);
app.route('/api/attachments', attachmentsRoutes);
app.route('/api/backup', backupRoutes);
app.route('/api/dashboard', dashboardRoutes);
app.route('/api/notify', notifyRoutes);
app.route('/api/search', searchRoutes);
app.route('/api/comments', commentsRoutes);
app.route('/api/tasks', tasksRoutes);
app.route('/api/inbox', inboxRoutes);
app.route('/api/people', peopleRoutes);
app.route('/api/ads', adsRoutes);
app.route('/api/setup', setupRoutes);
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// Non-/api paths are served by Workers Assets (SPA fallback configured in
// wrangler.toml); with run_worker_first only /api/* reaches this code, but
// keep a fallback for completeness.
app.notFound((c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.text('Not found', 404)));

// An unexpected error, or a refusal of the server's own at 500 and up, is
// written to error_log (problems.js) as well as the console: the method, the
// path without its query string, the status and the message, never the body.
// A refusal another log already holds (a customer address the mail service
// would not take, in the send log) is not a server fault and is not recorded.
app.onError(async (err, c) => {
  const status = err instanceof ApiError ? err.status : 500;
  if (status >= 500 && !err.recordedElsewhere) {
    console.error(err);
    await recordError({ method: c.req.method, path: new URL(c.req.url).pathname, status, message: err?.message || String(err) });
  }
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status);
  return c.json({ error: 'Internal server error' }, 500);
});

// Hono hands onError only what was thrown as an Error; anything else thrown
// would escape to Cloudflare's own error page, unrecorded. Caught here too.
async function handle(request, env, ctx) {
  try {
    return await app.fetch(request, env, ctx);
  } catch (err) {
    console.error(err);
    await recordError({ method: request.method, path: new URL(request.url).pathname, status: 500, message: err?.message || String(err) });
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export default {
  fetch: (request, env, ctx) => runWithEnv(env, () => handle(request, env, ctx)),
  // The hourly cron (wrangler.toml) gives each morning job an hour of its
  // own, because D1 allows 50 queries per invocation on the Free plan: the
  // notifications sweep, the Google Analytics pull, the digest, which lands
  // at 8am in California (7am in winter), then the going-cold nudges. The
  // sweep runs again in the afternoon for anything that came due since.
  scheduled: (event, env, ctx) => ctx.waitUntil(runWithEnv(env, () => morningJob(new Date(event.scheduledTime).getUTCHours()))),
};
