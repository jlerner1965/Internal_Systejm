// The way in for the website. POST /api/inbound/lead with the key from
// Settings → Notify (header X-Inbound-Key, or ?key=) and a JSON or form body:
// company, name, email, phone, message, segment, website. Creates or updates
// the lead, logs what they said, and tells whoever ticked "a new lead".
// No session: it is called by the website (or Wix, Webflow, Zapier, a
// WordPress plugin — anything that can POST), not by a signed-in person.
const express = require('express');
const leads = require('../leads');

const router = express.Router();

// Form tools post either JSON or a classic form body.
router.use(express.urlencoded({ extended: false, limit: '64kb' }));

const constantEqual = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && require('node:crypto').timingSafeEqual(x, y);
};

router.post('/lead', async (req, res) => {
  const given = req.get('X-Inbound-Key') || req.query.key || req.body?.key;
  if (!constantEqual(given, leads.inboundKey())) return res.status(401).json({ error: 'Bad or missing inbound key' });
  try {
    const { customer, created } = await leads.inboundLead(req.body || {}, { sourceLabel: String(req.body?.source || 'website') });
    leads.noteInboundArrival();
    res.status(created ? 201 : 200).json({ ok: true, id: customer.id, company: customer.name, created });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

module.exports = router;
