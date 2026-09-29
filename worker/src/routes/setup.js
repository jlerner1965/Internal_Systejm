// Setup (setup.js) — the Worker port of server/src/routes/setup.js.
import { Hono } from 'hono';
import { requireRole } from '../auth.js';
import { readBody } from '../validate.js';
import * as setup from '../setup.js';

const router = new Hono();

router.get('/', async (c) => c.json(await setup.setupStatus(c.get('user'))));

router.put('/manual/:key', requireRole('admin'), async (c) => {
  const b = await readBody(c);
  if (!(await setup.setManual(c.req.param('key'), !!b?.done, c.get('user')))) return c.json({ error: 'No such step' }, 404);
  return c.json(await setup.setupStatus(c.get('user')));
});

export default router;
