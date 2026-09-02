const express = require('express');
const { requireRole } = require('../auth');
const { bad } = require('../validate');
const brand = require('../brand');

const router = express.Router();

function handle(res, fn) {
  try {
    return res.json(fn());
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
}

// Everyone can see the brand — it is what their documents will look like.
router.get('/', (req, res) => {
  const active = brand.loadActiveBrand();
  const usage = Object.fromEntries(brand.versionUsage().map((r) => [r.version, r.documents]));
  res.json({
    active,
    editable: brand.EDITABLE,
    versions: brand.listVersions().map((v) => ({ ...v, documents: usage[v.version] || 0 })),
  });
});

router.get('/versions/:version', (req, res) =>
  handle(res, () => brand.loadBrandVersion(Number(req.params.version))));

// Editing the brand is restricted to the top approval tier (spec §7).
router.post('/', requireRole('admin'), (req, res) => {
  const b = req.body || {};
  if (!b || typeof b !== 'object' || Array.isArray(b)) return bad(res, 'A brand change is expected');
  const { effective_from: effectiveFrom, ...patch } = b;
  if (Object.keys(patch).length === 0) return bad(res, 'Nothing to change');
  return handle(res, () => brand.saveBrandVersion(patch, req.user.id, { effectiveFrom }));
});

router.post('/versions/:version/restore', requireRole('admin'), (req, res) =>
  handle(res, () => brand.restoreBrandVersion(Number(req.params.version), req.user.id)));

module.exports = router;
