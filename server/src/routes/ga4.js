// Google Analytics through the Google script (ga4.js): `push`, which the
// script at script.google.com calls with its key — no session, exempt from
// the same-origin check like the Google Ads script. The page's own routes,
// the script's key among them, are on /api/marketing/ga (marketing.js).
// Mirrored for the Worker in worker/src/routes/ga4.js.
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
push.get('/', (req, res) => res.json(ga4.pushRequest()));
push.post('/', (req, res) => {
  if (Number(req.get('Content-Length')) > MAX_BODY) return res.status(413).json({ error: 'Too much at once — four reports are a few hundred rows' });
  res.json(ga4.receive(req.body || {}));
});

module.exports = { push, MAX_BODY };
