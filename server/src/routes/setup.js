// Setup (setup.js): the checklist, for anyone signed in; confirming a step
// the system cannot see for itself is an admin's.
const express = require('express');
const { requireRole } = require('../auth');
const setup = require('../setup');

const router = express.Router();

router.get('/', (req, res) => res.json(setup.setupStatus(req.user)));

router.put('/manual/:key', requireRole('admin'), (req, res) => {
  if (!setup.setManual(req.params.key, !!(req.body || {}).done, req.user)) return res.status(404).json({ error: 'No such step' });
  res.json(setup.setupStatus(req.user));
});

module.exports = router;
