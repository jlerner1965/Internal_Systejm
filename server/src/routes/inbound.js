// The way in for the website. POST /api/inbound/lead with a JSON or form body:
// company, name, email, phone, message, segment, website. Creates or updates
// the lead, logs what they said, and tells whoever ticked "a new lead".
// No session: it is called by the website (or Wix, Webflow, Zapier, a
// WordPress plugin — anything that can POST), not by a signed-in person.
//
// The website proves who it is with the token Vercel signs for each of its
// requests ("Authorization: Bearer …", see website-token.js), so it needs no
// key. Other form tools send the key from Settings → Notify (header
// X-Inbound-Key, or ?key=). POST /api/inbound/check takes either and makes
// nothing: the website's daily health check, so Setup sees it gets through
// without a test lead. Only a signed check is noted (leads.js).
const express = require('express');
const leads = require('../leads');
const { verifyWebsiteToken } = require('../website-token');

const router = express.Router();

// Form tools post either JSON or a classic form body.
router.use(express.urlencoded({ extended: false, limit: '64kb' }));

const constantEqual = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && require('node:crypto').timingSafeEqual(x, y);
};

// How the caller proved itself — 'vercel' or 'key' — or null. A refusal does
// not say which check failed. The website sending the key beside its token is
// 'vercel+key': INTERNAL_LEADS_KEY is still set on Vercel, where any preview
// deployment can read it, and Setup asks for it to go.
async function caller(req) {
  const bearer = /^Bearer +(\S+)$/i.exec(req.get('Authorization') || '');
  const given = req.get('X-Inbound-Key') || req.query.key || req.body?.key;
  const keyOk = () => constantEqual(given, leads.inboundKey());
  if (bearer && (await verifyWebsiteToken(bearer[1]))) return given && keyOk() ? 'vercel+key' : 'vercel';
  return keyOk() ? 'key' : null;
}
const REFUSED = 'Bad or missing inbound key';

router.post('/lead', async (req, res) => {
  const via = await caller(req);
  if (!via) return res.status(401).json({ error: REFUSED });
  try {
    const { customer, created } = await leads.inboundLead(req.body || {}, { sourceLabel: String(req.body?.source || 'website') });
    leads.noteInboundArrival(via);
    res.status(created ? 201 : 200).json({ ok: true, id: customer.id, company: customer.name, created });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

router.post('/check', async (req, res) => {
  const via = await caller(req);
  if (!via) return res.status(401).json({ error: REFUSED });
  leads.noteInboundCheck(via);
  res.json({ ok: true, via });
});

module.exports = router;
