// Quotes: anyone drafts, a manager issues (the sign-off), then the customer's
// answer — accepted, declined with the reason, expired — with the company's
// stage and timeline following it.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-quote-outcomes-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.RESEND_API_KEY;

const { app } = require('../src/app');
const { all, run } = require('../src/db');

const PDF = Buffer.from('%PDF-1.4\n%fake\n').toString('base64');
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

async function draftQuote(who, customer, total = 1200) {
  const r = await who('POST', '/documents', {
    doc_type: 'quote', title: `Quotation — ${customer.name}`, linked_type: 'customer', linked_id: customer.id,
    payload: { customerId: customer.id, customer: { name: customer.name }, validUntil: '2031-03-01', lines: [{ description: 'Bulk', quantity: 1, unitPrice: total }] },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}
async function issue(who, id) {
  await who('POST', `/documents/${id}/number`);
  const r = await who('POST', `/documents/${id}/issue`, { file_base64: PDF, file_format: 'pdf' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

test('staff draft a quote; a manager issues it with no vote in between; the company hears', async () => {
  const western = (await andrew('GET', '/customers')).body.find((c) => c.name === 'Western Landscape Supply');
  const draft = await draftQuote(andrew, western);
  assert.equal(draft.requirement.count, 0);
  assert.equal((await andrew('POST', `/documents/${draft.id}/issue`, { file_base64: PDF, file_format: 'pdf' })).status, 403, 'staff cannot issue');
  const sent = await issue(shane, draft.id);
  assert.match(sent.doc_number, /^QTE-/);
  await settle();
  const view = (await andrew('GET', `/customers/${western.id}`)).body;
  assert.match(view.activities[0].summary, /Quote QTE-.* sent \(\$1200\.00\)/);
  assert.ok(all(`SELECT id FROM notifications WHERE event = 'quote.sent' AND ref_id = ?`, draft.id).length === 1);
});

test('the answer: declined needs a reason; accepted moves the company to Customer; both go on the timeline', async () => {
  const western = (await andrew('GET', '/customers')).body.find((c) => c.name === 'Western Landscape Supply');
  const list = (await andrew('GET', '/documents?type=quote')).body;
  const sent = list.find((q) => q.linked_id === western.id && q.status === 'issued');
  assert.equal(sent.outcome, null);

  assert.equal((await andrew('POST', `/documents/${sent.id}/outcome`, { outcome: 'declined' })).status, 400, 'a reason is required');
  assert.equal((await andrew('POST', `/documents/${sent.id}/outcome`, { outcome: 'maybe' })).status, 400);
  const declined = await andrew('POST', `/documents/${sent.id}/outcome`, { outcome: 'declined', reason: 'Freight too high' });
  assert.equal(declined.status, 200, JSON.stringify(declined.body));
  assert.equal(declined.body.outcome, 'declined');
  assert.equal(declined.body.outcome_reason, 'Freight too high');
  await settle();
  assert.equal(all(`SELECT id FROM notifications WHERE event = 'quote.declined' AND ref_id = ?`, sent.id).length, 1);

  // A slip: a manager takes it back, then it is accepted after all.
  assert.equal((await andrew('DELETE', `/documents/${sent.id}/outcome`)).status, 403);
  assert.equal((await shane('DELETE', `/documents/${sent.id}/outcome`)).body.outcome, null);
  const accepted = await andrew('POST', `/documents/${sent.id}/outcome`, { outcome: 'accepted' });
  assert.equal(accepted.body.outcome, 'accepted');
  const company = (await andrew('GET', `/customers/${western.id}`)).body;
  assert.equal(company.pipeline_stage, 'customer', 'an accepted quote makes the company a customer');
  assert.match(company.activities[0].summary, /accepted/);
  assert.match(company.activities[1].summary, /declined: Freight too high/);
});

test('a draft has no answer; converting records accepted by itself and raises the invoice once', async () => {
  const geo = (await andrew('GET', '/customers')).body.find((c) => c.name === 'GEO');
  const draft = await draftQuote(andrew, geo, 5000);
  assert.equal((await andrew('POST', `/documents/${draft.id}/outcome`, { outcome: 'accepted' })).status, 409, 'not before it has gone out');
  await issue(shane, draft.id);
  const converted = await shane('POST', `/documents/${draft.id}/convert`, { issue_date: '2031-02-01' });
  assert.equal(converted.status, 200, JSON.stringify(converted.body));
  const row = (await andrew('GET', '/documents?type=quote')).body.find((q) => q.id === draft.id);
  assert.equal(row.outcome, 'accepted');
  assert.equal(row.converted_to_number, converted.body.invoice_number);
  await settle();
  assert.equal(all(`SELECT id FROM notifications WHERE event = 'quote.accepted' AND ref_id = ?`, draft.id).length, 1, 'accepted is raised once');
  const company = (await andrew('GET', `/customers/${geo.id}`)).body;
  assert.match(company.activities[0].summary, /Invoice INV-.* raised from quote/);
});

test('the sweep chases a quote with no answer for a week, and leaves an answered one alone', async () => {
  const notify = require('../src/notify');
  const geo = (await andrew('GET', '/customers')).body.find((c) => c.name === 'GEO');
  const quiet = await draftQuote(andrew, geo, 300);
  await issue(shane, quiet.id);
  const answered = await draftQuote(andrew, geo, 400);
  await issue(shane, answered.id);
  await andrew('POST', `/documents/${answered.id}/outcome`, { outcome: 'declined', reason: 'Went elsewhere' });
  run(`UPDATE documents SET issued_at = datetime('now', '-8 days') WHERE id IN (?, ?)`, quiet.id, answered.id);
  const raised = await notify.sweep();
  const ids = raised.filter((n) => n.event === 'quote.unanswered').map((n) => n.ref_id);
  assert.ok(ids.includes(quiet.id), 'the quiet one is chased');
  assert.ok(!ids.includes(answered.id), 'the answered one is not');
});
