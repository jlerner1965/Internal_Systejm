// What an admin deleted (deletion.js), newest first: what it was, when, by
// whom and why. The copies themselves stay in the table and the backups; this
// is the list an admin reads to find one.
import { Hono } from 'hono';
import { requireRole } from '../auth.js';
import * as deletion from '../deletion.js';

export const router = new Hono();

router.get('/', requireRole('admin'), async (c) => c.json(await deletion.recent()));

// One, with its copy.
router.get('/:id{[0-9]+}', requireRole('admin'), async (c) => c.json(await deletion.entry(Number(c.req.param('id')))));
