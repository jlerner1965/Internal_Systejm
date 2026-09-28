// Sending an issued document to a customer from the system: the file as it
// was issued, from the sender's name, replies to them, logged on the
// document and on the company's timeline — and nothing pretends to go when
// mail is not connected or the mail service refuses it.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-docmail-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.RESEND_API_KEY;

const { app } = require('../src/app');
const { all } = require('../src/db');

const PDF_BYTES = Buffer.from('%PDF-1.4\n%quote for the customer\n');
let base, server;
const as = {};
async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: `${username}123` }),
  });
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
}

// The mail service, stood in for: what it was sent, and what it answers.
const realFetch = global.fetch;
const mailed = [];
let mailAnswer = { status: 200, body: '{"id":"re_123"}' };
global.fetch = async (url, opts) => {
  if (String(url).startsWith('https://api.resend.com/')) {
    mailed.push(JSON.parse(opts.body));
    return new Response(mailAnswer.body, { status: mailAnswer.status });
  }
  return realFetch(url, opts);
};

let quote, customer;
test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['shane', 'andrew']) as[u] = await login(u);
  customer = (await as.andrew('POST', '/customers', { name: 'Tidewater Aquafarms', email: 'office@tidewater.example', contact_name: 'Office' })).body;
  await as.andrew('POST', `/customers/${customer.id}/contacts`, { name: 'Mara Lin', title: 'Buyer', email: 'mara@tidewater.example' });
  quote = (await as.andrew('POST', '/documents', {
    doc_type: 'quote', title: 'Quotation — Tidewater', linked_type: 'customer', linked_id: customer.id,
    payload: { customerId: customer.id, customer: { name: 'Tidewater Aquafarms' }, validUntil: '2031-03-01', lines: [{ description: 'Bulk', quantity: 2, unitPrice: 900 }] },
  })).body;
});
test.after(() => {
  global.fetch = realFetch;
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('only an issued document goes out; the form knows the company’s people and who it comes from', async () => {
  const draft = await as.andrew('POST', `/documents/${quote.id}/email`, { to: ['mara@tidewater.example'], subject: 'Quote', message: 'Hi' });
  assert.equal(draft.status, 409);
  assert.match(draft.body.error, /issue it first/);
  await as.shane('POST', `/documents/${quote.id}/number`);
  const issued = await as.shane('POST', `/documents/${quote.id}/issue`, { file_base64: PDF_BYTES.toString('base64'), file_format: 'pdf' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  quote = issued.body;

  const ctx = (await as.andrew('GET', `/documents/${quote.id}/email`)).body;
  assert.deepEqual(ctx.recipients.map((r) => r.email), ['mara@tidewater.example', 'office@tidewater.example']);
  assert.equal(ctx.recipients[1].name, 'Office', 'the company address is greeted by its contact name');
  assert.equal(ctx.mail_ready, false);
  assert.equal(ctx.file.filename, `${quote.doc_number}.pdf`);
  assert.equal(ctx.sender.name, 'Andrew at AragoCor Minerals', 'the person’s name, without the note in brackets');
  assert.deepEqual(ctx.history, []);

  const notConnected = await as.andrew('POST', `/documents/${quote.id}/email`, { to: ['mara@tidewater.example'], subject: 'Quote', message: 'Hi' });
  assert.equal(notConnected.status, 409);
  assert.match(notConnected.body.error, /Mail is not connected yet/);
  assert.equal(mailed.length, 0);
});

test('sent from the person’s name with the file attached; replies go to them; logged twice over', async () => {
  process.env.RESEND_API_KEY = 're_test_key';
  await as.andrew('PUT', '/people/me', { email: 'andrew@aragocorminerals.com' });
  const bad = await as.andrew('POST', `/documents/${quote.id}/email`, { to: 'mara@tidewater', subject: 'Quote', message: 'Hi' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /not an email address/);
  assert.equal((await as.andrew('POST', `/documents/${quote.id}/email`, { to: 'mara@tidewater.example', subject: ' ', message: 'Hi' })).status, 400);

  const sent = await as.andrew('POST', `/documents/${quote.id}/email`, {
    to: 'Mara@Tidewater.example; office@tidewater.example', cc_me: true,
    subject: `Quotation ${quote.doc_number} from AragoCor Minerals`, message: 'Hello Mara,\n\nPlease find our quotation attached.\n\nAndrew',
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.status, 'sent');
  assert.deepEqual(sent.body.to_emails, ['mara@tidewater.example', 'office@tidewater.example']);
  const m = mailed.at(-1);
  assert.equal(m.from, 'Andrew at AragoCor Minerals <system@aragocorminerals.com>');
  assert.equal(m.reply_to, 'andrew@aragocorminerals.com');
  assert.deepEqual(m.cc, ['andrew@aragocorminerals.com']);
  assert.equal(m.attachments[0].filename, `${quote.doc_number}.pdf`);
  assert.deepEqual(Buffer.from(m.attachments[0].content, 'base64'), PDF_BYTES, 'the file exactly as it was issued');

  const timeline = (await as.andrew('GET', `/customers/${customer.id}`)).body.activities;
  assert.equal(timeline[0].kind, 'email');
  assert.match(timeline[0].summary, new RegExp(`Emailed quote ${quote.doc_number} to mara@tidewater.example, office@tidewater.example`));
  const history = (await as.shane('GET', `/documents/${quote.id}/email`)).body.history;
  assert.equal(history.length, 1);
  assert.equal(history[0].sent_by_name, 'Andrew (Marketing)');
});

test('when the mail service refuses it, nothing is said to have gone', async () => {
  mailAnswer = { status: 422, body: '{"message":"The domain is not verified"}' };
  try {
    const r = await as.andrew('POST', `/documents/${quote.id}/email`, { to: 'mara@tidewater.example', subject: 'Again', message: 'Hi' });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /did not take it, so nothing went: .*domain is not verified/);
    const rows = all('SELECT status FROM document_emails WHERE document_id = ? ORDER BY id', quote.id).map((e) => e.status);
    assert.deepEqual(rows, ['sent', 'failed']);
    const emails = (await as.andrew('GET', `/customers/${customer.id}`)).body.activities.filter((a) => a.kind === 'email');
    assert.equal(emails.length, 1, 'no timeline line for a mail that did not go');
  } finally {
    mailAnswer = { status: 200, body: '{"id":"re_123"}' };
    delete process.env.RESEND_API_KEY;
  }
});
