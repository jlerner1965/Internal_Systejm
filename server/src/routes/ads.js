// Google Ads, connected (ads.js). Two routers: `sync`, which the script in
// the Google Ads account calls with its key — no session, exempt from the
// same-origin check like the website form — and the rest, for people signed
// in. Mirrored for the Worker in worker/src/routes/ads.js.
const express = require('express');
const crypto = require('node:crypto');
const { get } = require('../db');
const { requireRole } = require('../auth');
const { bad } = require('../validate');
const ads = require('../ads');

const constantEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

const sync = express.Router();
sync.use((req, res, next) => {
  const given = req.get('X-Ads-Key') || req.query.key;
  if (!constantEqual(given, ads.scriptKey(false))) return res.status(401).json({ error: 'Bad or missing Google Ads script key' });
  next();
});
sync.get('/', (req, res) => res.json(ads.pending()));
sync.post('/', (req, res) => res.json(ads.store(req.body || {})));

const router = express.Router();

router.get('/status', (req, res) => res.json(ads.status()));
router.get('/returns', (req, res) => res.json(ads.returns(req.query.days)));
router.get('/search-terms', (req, res) => res.json(ads.searchTerms()));
router.get('/conversions', (req, res) => res.json(ads.recentConversions()));

// The key the script carries, for a manager setting it up.
router.get('/setup', requireRole('manager'), (req, res) => res.json({ key: ads.scriptKey(true), path: '/api/ads/sync' }));
router.post('/setup/rotate', requireRole('manager'), (req, res) => res.json({ key: ads.rotateScriptKey(req.user.id), path: '/api/ads/sync' }));

router.post('/conversions/resend', requireRole('manager'), (req, res) => res.json({ queued: ads.resendRecent() }));

router.put('/conversion-names', requireRole('manager'), (req, res) => {
  ads.setConversionNames((req.body || {}).names, req.user.id);
  res.json(ads.status());
});

// A lead qualified by hand — a good call, a real spec, a buyer with budget.
router.post('/qualify/:customerId(\\d+)', (req, res) => {
  const id = Number(req.params.customerId);
  if (!get('SELECT id FROM customers WHERE id = ?', id)) return res.status(404).json({ error: 'Company not found' });
  const c = ads.milestone(id, 'qualified');
  if (!c) return bad(res, 'This company did not come from a Google ad click, so there is nothing to report to Google Ads');
  res.json(c);
});

module.exports = { sync, router };
