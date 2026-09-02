import { Hono } from 'hono';
import { requireRole } from '../auth.js';
import { badReq, readBody } from '../validate.js';
import * as brand from '../brand.js';

const router = new Hono();

// Everyone can see the brand — it is what their documents will look like.
router.get('/', async (c) => {
  const [active, versions, usage] = await Promise.all([
    brand.loadActiveBrand(), brand.listVersions(), brand.versionUsage(),
  ]);
  const counts = Object.fromEntries(usage.map((r) => [r.version, r.documents]));
  return c.json({
    active,
    editable: brand.EDITABLE,
    versions: versions.map((v) => ({ ...v, documents: counts[v.version] || 0 })),
  });
});

router.get('/versions/:version', async (c) =>
  c.json(await brand.loadBrandVersion(Number(c.req.param('version')))));

// Editing the brand is restricted to the top approval tier (spec §7).
router.post('/', requireRole('admin'), async (c) => {
  const b = await readBody(c);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw badReq('A brand change is expected');
  const { effective_from: effectiveFrom, ...patch } = b;
  if (Object.keys(patch).length === 0) throw badReq('Nothing to change');
  return c.json(await brand.saveBrandVersion(patch, c.get('user').id, { effectiveFrom }));
});

router.post('/versions/:version/restore', requireRole('admin'), async (c) =>
  c.json(await brand.restoreBrandVersion(Number(c.req.param('version')), c.get('user').id)));

export default router;
