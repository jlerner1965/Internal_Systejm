// Leads — a company from first contact to customer on one list: what makes a
// lead qualified, the timeline, not-a-fit, and the website's way in.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-leads-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.RESEND_API_KEY;

const { app } = require('../src/app');
const { get, all } = require('../src/db');
const { today } = require('../src/validate');

let base, server, shane, andrew;

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
}
const settle = () => new Promise((r) => setTimeout(r, 40));

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  shane = await login('shane');
  andrew = await login('andrew');
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('the list carries each company’s lead details, owner and counts; the demo has leads', async () => {
  const list = (await andrew('GET', '/customers')).body;
  const western = list.find((c) => c.name === 'Western Landscape Supply');
  assert.equal(western.source, 'website');
  assert.equal(western.owner_name, 'Andrew (Marketing)');
  assert.ok(western.next_step);
  assert.ok(western.last_activity_at, 'the form and the call are on its timeline');
  assert.equal(typeof western.sample_count, 'number');
  const summit = list.find((c) => c.name === 'Summit Glass & Optics');
  assert.equal(summit.source, 'sample_request', 'an account made on a sample request is a lead from it');
});

test('anyone adds a company with its lead fields; the owner picker lists people', async () => {
  const owners = (await andrew('GET', '/customers/owners')).body;
  const andrewId = owners.find((u) => u.full_name.startsWith('Andrew')).id;
  const made = await andrew('POST', '/customers', {
    name: 'Blue Reef Aquatics', contact_name: 'Mia Chen', email: 'mia@bluereef.example',
    source: 'trade_show', segment: 'Aquaculture / reef', owner_id: andrewId, ask: 'Reef-safe substrate, 20 pallets a year',
    next_step: 'Send the TDS', next_step_at: today(),
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const view = (await andrew('GET', `/customers/${made.body.id}`)).body;
  assert.equal(view.source, 'trade_show');
  assert.equal(view.owner_id, andrewId);
  assert.equal(view.next_step, 'Send the TDS');
  assert.equal(view.pipeline_stage, null, 'a company added by hand starts as a lead');
  assert.deepEqual(view.activities, []);

  // Editing the company keeps the lead fields that were not sent.
  const edited = await andrew('PUT', `/customers/${made.body.id}`, { name: 'Blue Reef Aquatics', phone: '+1 808 555 0100' });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const again = (await andrew('GET', `/customers/${made.body.id}`)).body;
  assert.equal(again.source, 'trade_show');
  assert.equal(again.next_step, 'Send the TDS');
});

test('the timeline: notes with a next step, removal rules, not a fit and reopen', async () => {
  const list = (await andrew('GET', '/customers')).body;
  const blue = list.find((c) => c.name === 'Blue Reef Aquatics');
  const note = await andrew('POST', `/customers/${blue.id}/activities`, {
    kind: 'call', summary: 'Mia wants a 50 lb bag first', next_step: 'Ship a bag', next_step_at: '2031-01-15',
  });
  assert.equal(note.status, 201, JSON.stringify(note.body));
  assert.equal((await andrew('POST', `/customers/${blue.id}/activities`, { kind: 'call', summary: '' })).status, 400);
  assert.equal((await andrew('POST', `/customers/${blue.id}/activities`, { kind: 'form', summary: 'x' })).status, 400, 'form and system entries are the system’s');
  let view = (await andrew('GET', `/customers/${blue.id}`)).body;
  assert.equal(view.next_step, 'Ship a bag');
  assert.equal(view.next_step_at, '2031-01-15');
  assert.equal(view.activities[0].kind, 'call');

  const nick = await login('nick');
  const nicksNote = (await nick('POST', `/customers/${blue.id}/activities`, { kind: 'email', summary: 'Sent pricing' })).body;
  assert.equal((await andrew('DELETE', `/customers/${blue.id}/activities/${nicksNote.id}`)).status, 403, 'staff remove only their own');
  assert.equal((await shane('DELETE', `/customers/${blue.id}/activities/${nicksNote.id}`)).status, 200, 'a manager removes any');

  assert.equal((await andrew('POST', `/customers/${blue.id}/close`, { reason: '' })).status, 400, 'a reason is required');
  const closed = await andrew('POST', `/customers/${blue.id}/close`, { reason: 'Freight to Hawaii makes it uneconomic' });
  assert.equal(closed.status, 200);
  assert.equal(closed.body.closed_reason, 'Freight to Hawaii makes it uneconomic');
  assert.equal(closed.body.next_step, null, 'closing clears the next step');
  view = (await andrew('GET', `/customers/${blue.id}`)).body;
  assert.equal(view.activities[0].kind, 'system');
  assert.match(view.activities[0].summary, /not a fit/i);
  const reopened = await andrew('POST', `/customers/${blue.id}/reopen`, {});
  assert.equal(reopened.body.closed_reason, null);
});

test('a sample request against a new account makes it a lead from the request, with a timeline entry', async () => {
  const bulk = (await andrew('GET', '/minerals')).body.find((m) => m.code === 'ARG-B');
  const r = await andrew('POST', '/samples', {
    new_account: { name: 'Delta Hydroponics', contact_name: 'Sam Ortiz' }, mineral_id: bulk.id, quantity_lb: 20,
    purpose: 'pH buffering in recirculating systems', segment: 'aquaculture',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const delta = (await andrew('GET', '/customers')).body.find((c) => c.name === 'Delta Hydroponics');
  assert.equal(delta.source, 'sample_request');
  assert.equal(delta.owner_name, 'Andrew (Marketing)');
  assert.equal(delta.pipeline_stage, 'sampling');
  const view = (await andrew('GET', `/customers/${delta.id}`)).body;
  assert.equal(view.samples.length, 1);
  assert.match(view.activities[0].summary, /Sample SMP-.* requested: 20 lb/);
});

test('the website form: key required, creates or updates the lead, logs what they said, tells the team', async () => {
  const { url, key } = (await shane('GET', '/notify/inbound')).body;
  assert.equal(url, '/api/inbound/lead');
  assert.equal((await andrew('GET', '/notify/inbound')).status, 403, 'the key is a manager’s to see');
  await shane('POST', '/notify/recipients', { name: 'Nick', email: 'nick@example.com', events: ['lead.new'] });

  const post = (body, headers = {}) => fetch(`${base}/api/inbound/lead`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const noKey = await post({ company: 'Nope Inc', email: 'a@nope.example' });
  assert.equal(noKey.status, 401);
  const wrongKey = await post({ company: 'Nope Inc' }, { 'X-Inbound-Key': 'wrong' });
  assert.equal(wrongKey.status, 401);
  assert.ok(!get('SELECT id FROM customers WHERE name = ?', 'Nope Inc'));

  const first = await post({
    company: 'Coastal Cement Co', name: 'Lee Park', email: 'lee@coastalcement.example', phone: '+1 562 555 0199',
    segment: 'Cement', message: 'Looking at aragonite as a calcium source — can you send a spec and pricing per ton?',
  }, { 'X-Inbound-Key': key });
  const firstText = await first.text();
  assert.equal(first.status, 201, firstText);
  const made = JSON.parse(firstText);
  assert.equal(made.created, true);
  const coastal = (await andrew('GET', `/customers/${made.id}`)).body;
  assert.equal(coastal.source, 'website');
  assert.equal(coastal.segment, 'Cement');
  assert.match(coastal.ask, /calcium source/);
  assert.equal(coastal.next_step, 'Reply to their enquiry');
  assert.equal(coastal.next_step_at, today());
  assert.equal(coastal.contacts.length, 1);
  assert.equal(coastal.contacts[0].name, 'Lee Park');
  assert.equal(coastal.activities[0].kind, 'form');
  assert.match(coastal.activities[0].summary, /Lee Park <lee@coastalcement.example>/);
  await settle();
  const raised = all(`SELECT * FROM notifications WHERE event = 'lead.new' ORDER BY id DESC`)[0];
  assert.match(raised.subject, /New lead from the website: Coastal Cement Co/);
  assert.deepEqual(JSON.parse(raised.to_emails), ['nick@example.com']);
  assert.match(raised.body, /\/customers\?open=\d+/);

  // The same company again: no duplicate, another timeline entry, the same lead.
  const again = await post({ company: 'coastal cement co', name: 'Lee Park', message: 'Following up' }, { 'X-Inbound-Key': key });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).created, false);
  assert.equal(get('SELECT COUNT(*) AS c FROM customers WHERE lower(name) = ?', 'coastal cement co').c, 1);
  assert.equal((await andrew('GET', `/customers/${made.id}`)).body.activities.length, 2);

  // A plain form post, matched by email, with only a person's name.
  const form = await fetch(`${base}/api/inbound/lead?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: 'lee@coastalcement.example', name: 'Lee Park', message: 'Any update?' }).toString(),
  });
  assert.equal(form.status, 200, `form post → ${form.status}`);
  assert.equal((await andrew('GET', `/customers/${made.id}`)).body.activities.length, 3, 'matched by email');

  // Nothing to go on is refused.
  const empty = await post({ message: 'hello' }, { 'X-Inbound-Key': key });
  assert.equal(empty.status, 400);

  // A new key retires the old one.
  const rotated = (await shane('POST', '/notify/inbound/rotate', {})).body;
  assert.notEqual(rotated.key, key);
  assert.equal((await post({ company: 'X' }, { 'X-Inbound-Key': key })).status, 401);
  assert.equal((await post({ company: 'Rotated Co' }, { 'X-Inbound-Key': rotated.key })).status, 201);
});

test('the website’s attribution: an ad click makes a Google Ads lead; first touch is kept, a newer click replaces the old', async () => {
  const { key } = (await shane('GET', '/notify/inbound')).body;
  const post = (body) => fetch(`${base}/api/inbound/lead`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inbound-Key': key }, body: JSON.stringify(body),
  });
  const clickAt = new Date(Date.now() - 2 * 864e5).toISOString();
  const r = await post({
    company: 'Reef Farms Hawaii', name: 'Kai Aukai', email: 'kai@reeffarms.example', message: 'Bulk quote — PL-CAL',
    utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'aquaculture-q4', utm_term: 'aragonite sand bulk',
    gclid: 'Cj0KCQjw_first_click_1', click_at: clickAt, landing_page: '/aragonite-sand', referrer: 'https://www.google.com/',
  });
  const made = JSON.parse(await r.text());
  const view = (await andrew('GET', `/customers/${made.id}`)).body;
  assert.equal(view.source, 'ads', 'an ad click makes it a Google Ads lead');
  assert.equal(view.attribution.gclid, 'Cj0KCQjw_first_click_1');
  assert.equal(view.attribution.utm_campaign, 'aquaculture-q4');
  assert.equal(view.attribution.landing_page, '/aragonite-sand');
  assert.equal(view.attribution.click_at, clickAt.slice(0, 19).replace('T', ' '));
  assert.match(view.activities[0].summary, /Came from Google Ads — campaign aquaculture-q4, searched “aragonite sand bulk”, landed on \/aragonite-sand/);

  // Later, from an email campaign with no click: first touch stays, so does the click.
  await post({ company: 'Reef Farms Hawaii', message: 'Following up', utm_source: 'newsletter', utm_campaign: 'october' });
  let a = (await andrew('GET', `/customers/${made.id}`)).body.attribution;
  assert.equal(a.utm_source, 'google');
  assert.equal(a.utm_campaign, 'aquaculture-q4');
  assert.equal(a.gclid, 'Cj0KCQjw_first_click_1');

  // A newer ad click replaces the old one; malformed ids and foreign landing pages are dropped.
  await post({ company: 'Reef Farms Hawaii', message: 'Again', gbraid: 'GBRAID_newer_click_2' });
  a = (await andrew('GET', `/customers/${made.id}`)).body.attribution;
  assert.equal(a.gbraid, 'GBRAID_newer_click_2');
  assert.equal(a.gclid, null, 'the newer click replaces the older one');
  assert.ok(a.click_at, 'a click without a time is stamped now');
  const bad = await post({ company: 'Odd Inputs Ltd', gclid: '<script>alert(1)</script>', landing_page: 'https://evil.example', referrer: 'javascript:alert(1)' });
  const odd = (await andrew('GET', `/customers/${JSON.parse(await bad.text()).id}`)).body;
  assert.equal(odd.source, 'website');
  assert.equal(odd.attribution, null, 'nothing valid, nothing stored');
});


test('the lead score: points for who they are and what they have done, taken off for going quiet — with the reasons', async () => {
  const { leadScore } = require('../src/leads');
  const day = '2031-06-30';
  const fresh = leadScore({ source: 'website', email: 'lee@coastalcement.example', contact_name: 'Lee', ask: 'Pricing per ton', touches_14d: 1, last_touch_at: '2031-06-29', created_at: '2031-06-29 10:00:00', next_step: 'Reply', next_step_at: '2031-07-02' }, day);
  assert.equal(fresh.score, 40);
  assert.equal(fresh.band, 'warm');
  assert.deepEqual(fresh.reasons.map((r) => r.text), ['Came through the website form', 'A company email address', 'A named contact', 'Said what they need', 'In touch this fortnight', 'A dated next step']);
  const gmail = leadScore({ source: 'outreach', email: 'someone@gmail.com', created_at: '2031-06-29 10:00:00' }, day);
  assert.equal(gmail.score, 3, 'a free mailbox counts for little');
  const hot = leadScore({ source: 'referral', email: 'a@b.example', sample_count: 1, samples_shipped: 1, samples_passed: 1, open_quote_value: 5000, touches_14d: 3, last_touch_at: '2031-06-28', created_at: '2031-05-01 10:00:00' }, day);
  assert.equal(hot.band, 'hot');
  assert.ok(hot.score >= 80, String(hot.score));
  const cold = leadScore({ source: 'website', email: 'a@b.example', last_touch_at: '2031-03-01', created_at: '2031-03-01 10:00:00', next_step: 'Call', next_step_at: '2031-04-01' }, day);
  assert.ok(cold.reasons.some((r) => r.points === -20 && /No contact for 121 days/.test(r.text)));
  assert.ok(cold.reasons.some((r) => r.points === -5 && /overdue/.test(r.text)));
  assert.equal(cold.score, 0, 'never below nothing');

  // The list carries the score; the company view carries the reasons.
  const list = (await andrew('GET', '/customers')).body;
  assert.ok(list.every((c) => Number.isInteger(c.score) && ['hot', 'warm', 'cool'].includes(c.score_band)));
  const western = list.find((c) => c.name === 'Western Landscape Supply');
  const view = (await andrew('GET', `/customers/${western.id}`)).body;
  assert.equal(view.score, western.score);
  assert.equal(view.score_reasons.reduce((s, r) => s + r.points, 0) >= view.score, true);
  assert.ok(view.score_reasons.length > 0);
});

test('what turns into business: win rate, loss reasons sorted by their words, sources that convert — and plain words', async () => {
  const { shapeInsights } = require('../src/leads');
  const q = (outcome, reason, amount = 1000, issued = '2031-05-01', decided = '2031-05-08') => ({ amount, issued_at: `${issued} 10:00:00`, outcome, reason, decided_at: decided });
  const r = shapeInsights(365, {
    quotes: [
      q('accepted', null, 5000), q('accepted', null, 3000),
      q('declined', 'Price too high vs their current supplier’s'), q('declined', 'Too expensive delivered'), q('declined', 'Freight to Texas kills it'),
      q('expired', null), q(null, null, 2500, '2031-06-01', null),
    ],
    closed: [{ reason: 'Went with a competitor' }, { reason: 'Not now — next season' }],
    samples: [{ outcome: 'spec_approved' }, { outcome: 'trial_order' }, { outcome: 'rejected', rejection_reason: 'spec' }],
    sources: [
      { k: 'referral', leads: 4, sampled: 3, customers: 2, lost: 0 },
      { k: 'ads', leads: 6, sampled: 1, customers: 0, lost: 2 },
      { k: 'website', leads: 3, sampled: 2, customers: 1, lost: 1 },
    ],
    segments: [{ k: 'Aquaculture', leads: 5, sampled: 3, customers: 2, lost: 0 }],
    speed: [{ created_at: '2031-01-01 09:00:00', first_invoice: '2031-02-15' }, { created_at: '2031-03-01 09:00:00', first_invoice: '2031-03-31' }],
  }, '2031-06-30');
  assert.equal(r.quotes.decided, 6);
  assert.equal(r.quotes.accepted, 2);
  assert.equal(r.quotes.win_rate, 2 / 6);
  assert.equal(r.quotes.won_value, 8000);
  assert.equal(r.quotes.open_value, 2500);
  assert.equal(r.quotes.open_waiting_long, 1, 'issued 1 June, no answer by 30 June');
  assert.equal(r.quotes.median_days_to_answer, 7);
  assert.deepEqual(r.decline_reasons.map((g) => [g.key, g.count]), [['price', 2], ['freight', 1]]);
  assert.deepEqual(r.not_fit_reasons.map((g) => g.key).sort(), ['competitor', 'timing']);
  assert.equal(r.samples.positive, 2);
  assert.deepEqual(r.samples.reasons.map((g) => g.label), ['Spec or quality']);
  assert.equal(r.median_days_to_first_invoice, 38);
  const words = r.insights.map((i) => i.text).join('\n');
  assert.match(words, /You win 33% of the quotes that get an answer — 2 of 6, \$8,000 in all/);
  assert.match(words, /Price is the most common reason quotes are declined \(2 of 3\)/);
  assert.match(words, /A quote has waited over two weeks/);
  assert.match(words, /Referral leads become customers most often: 50% \(2 of 4\)/);
  assert.match(words, /Google Ads brought 6 leads and no customer yet/);
  assert.match(words, /67% of samples with an outcome led to a spec approval or an order/);

  const live = await andrew('GET', '/customers/insights?days=90');
  assert.equal(live.status, 200);
  assert.equal(live.body.days, 90);
  assert.ok(Array.isArray(live.body.by_source) && Array.isArray(live.body.insights));
});
