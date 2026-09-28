// The business runs on California time; the server's clock is UTC. These pin
// the evening hours (after 4 or 5pm Pacific, when UTC is already tomorrow) and
// the daylight-saving changeovers, so a date never lands a day ahead. The
// Worker has the same helpers and checks in worker/test/smoke.mjs.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-dates-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app'); // seeds the demo data on the real clock
const { today, businessDate, startOfBusinessDay, addDays } = require('../src/validate');
const svc = require('../src/services');
const { allocateDocNumber } = require('../src/doc-numbering');

// Then a clock the tests can set. It starts at 6:30pm on 28 Feb 2031 in
// California — already 1 March in UTC — far enough from the real date that
// code still reading the real clock cannot pass by accident.
const realNow = Date.now;
let clock = Date.parse('2031-03-01T02:30:00Z');
Date.now = () => clock;

let base, server, manager;

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
}

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  manager = await login('shane');
});
test.after(() => {
  Date.now = realNow;
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

test('today is the date in California', () => {
  assert.equal(today(), '2031-02-28');
  const saved = clock;
  clock = Date.parse('2026-09-28T00:30:00Z'); // 5:30pm, 27 Sep, daylight time
  assert.equal(today(), '2026-09-27');
  clock = Date.parse('2026-09-28T07:00:00Z'); // midnight in California
  assert.equal(today(), '2026-09-28');
  clock = Date.parse('2026-12-02T07:59:00Z'); // 11:59pm, 1 Dec, standard time
  assert.equal(today(), '2026-12-01');
  clock = saved;
});

test('stored values read as California dates', () => {
  assert.equal(businessDate('2026-09-28 00:30:00'), '2026-09-27'); // a UTC timestamp, as SQLite writes it
  assert.equal(businessDate('2026-09-28T00:30:00Z'), '2026-09-27');
  assert.equal(businessDate('2026-09-28'), '2026-09-28'); // a date is already a business date
  assert.equal(businessDate(null), '');

  // The instant each day began there, across both changeovers.
  assert.equal(startOfBusinessDay('2026-09-27'), Date.parse('2026-09-27T07:00:00Z'));
  assert.equal(startOfBusinessDay('2026-12-01'), Date.parse('2026-12-01T08:00:00Z'));
  assert.equal(startOfBusinessDay('2026-03-08'), Date.parse('2026-03-08T08:00:00Z')); // clocks go forward at 2am
  assert.equal(startOfBusinessDay('2026-11-01'), Date.parse('2026-11-01T07:00:00Z')); // clocks go back at 2am
  assert.ok(Number.isNaN(startOfBusinessDay('not a date')));

  assert.equal(addDays('2030-12-30', 3), '2031-01-02');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2031-03-01', -1), '2031-02-28');
});

test('an invoice raised in the evening is dated today, and due from today', async () => {
  const [customers, minerals, warehouses] = await Promise.all(
    ['/customers', '/minerals', '/warehouses'].map((p) => manager('GET', p))
  );
  const order = await manager('POST', '/orders', {
    customer_id: customers.body[0].id,
    warehouse_id: warehouses.body[0].id,
    order_date: '2031-02-28',
    items: [{ mineral_id: minerals.body[0].id, quantity: 2, unit_price: 100 }],
  });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  await manager('POST', `/orders/${order.body.id}/confirm`);
  const made = await manager('POST', `/orders/${order.body.id}/invoice`, { due_days: 30 });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const inv = await manager('GET', `/invoices/${made.body.invoice_id}`);
  assert.equal(inv.body.issue_date, '2031-02-28');
  assert.equal(inv.body.due_date, '2031-03-30');
  assert.equal(inv.body.overdue, false);
});

test('a domain expiring today is due today, not expired', async () => {
  const made = await manager('POST', '/locker/domains', { domain: 'evening-renewal.com', expires_on: '2031-02-28', auto_renew: false });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const list = await manager('GET', '/locker/domains');
  const row = list.body.find((d) => d.domain === 'evening-renewal.com');
  assert.equal(row.renewal, 'due');
  assert.equal(row.days_left, 0);
});

test('the dashboard months end at the current California month', async () => {
  const dash = await manager('GET', '/dashboard');
  const months = dash.body.productionByMonth.map((m) => m.month);
  assert.deepEqual(months, ['2030-09', '2030-10', '2030-11', '2030-12', '2031-01', '2031-02']);
});

test('the dashboard counts overdue invoices exactly as the invoice list flags them', async () => {
  // Due today in California is not overdue tonight, though UTC is already
  // tomorrow; due yesterday is.
  const customers = await manager('GET', '/customers');
  for (const [due_date, overdue] of [['2031-02-28', false], ['2031-02-27', true]]) {
    const made = await manager('POST', '/invoices', {
      customer_id: customers.body[0].id, issue_date: '2031-02-01', due_date,
      items: [{ description: `Due ${due_date}`, quantity: 1, unit_price: 10 }],
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.overdue, overdue, `due ${due_date}`);
  }
  const [dash, list] = await Promise.all([manager('GET', '/dashboard'), manager('GET', '/invoices')]);
  const flagged = list.body.filter((i) => i.overdue);
  assert.ok(flagged.length > 0);
  assert.equal(dash.body.kpis.overdueInvoiceCount, flagged.length);
  const owed = flagged.reduce((sum, i) => sum + i.total - i.paid, 0);
  assert.ok(Math.abs(dash.body.kpis.overdueInvoiceAmount - owed) < 0.005, `${dash.body.kpis.overdueInvoiceAmount} vs ${owed}`);
});

test('a follow-up due tomorrow is not late tonight', () => {
  const shipped = { status: 'shipped', shipped_at: '2031-02-20', next_followup_at: '2031-03-01' };
  assert.equal(svc.sampleFlags(shipped, clock).overdue, false);
  // From midnight in California it is due, as before.
  assert.equal(svc.sampleFlags(shipped, Date.parse('2031-03-01T08:30:00Z')).overdue, true);
});

test('a number taken on New Year’s Eve belongs to the old year', () => {
  const saved = clock;
  clock = Date.parse('2031-01-01T03:00:00Z'); // 7pm, 31 Dec 2030
  try {
    assert.match(allocateDocNumber('quote'), /^QTE-2030-\d{4}$/);
  } finally {
    clock = saved;
  }
});
