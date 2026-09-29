// Google Analytics through the Google script (ga4.js): `push`, which the
// script at script.google.com calls with its key — no session, exempt from
// the same-origin check like the Google Ads script. The page's own routes,
// the script's key among them, are on /api/marketing/ga (marketing.js).
// Mirrored for the Worker in worker/src/routes/ga4.js.
//
// Mounted ahead of the app's own JSON reader (app.js): the key is checked
// before any body is read, and the body is read to MAX_BODY at most, counted
// as it arrives — a body sent in pieces, with no length given, too.
const express = require('express');
const crypto = require('node:crypto');
const ga4 = require('../ga4');

// Four reports of a few hundred rows each come to well under this.
const MAX_BODY = 4_000_000;

const constantEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

const push = express.Router();
push.use((req, res, next) => {
  if (!constantEqual(req.get('X-GA-Key'), ga4.scriptKey(false))) return res.status(401).json({ error: 'Bad or missing Google Analytics script key' });
  next();
});
push.use(express.json({ limit: MAX_BODY }));
push.get('/', (req, res) => res.json(ga4.pushRequest()));
push.post('/', (req, res) => res.json(ga4.receive(req.body || {})));
// eslint-disable-next-line no-unused-vars
push.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Too much at once — four reports are a few hundred rows' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Send the reports as JSON' });
  next(err);
});

module.exports = { push, MAX_BODY };
