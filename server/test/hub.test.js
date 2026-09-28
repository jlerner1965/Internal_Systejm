// The team hub: people and profiles, @mentions, conversations on records,
// the team board, tasks, each person's inbox, the team chat channel and the
// morning digest — who hears about what, and who may change what.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-hub-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.RESEND_API_KEY;

const { app } = require('../src/app');
const { get, all, run } = require('../src/db');
const hub = require('../src/hub');
const { today, addDays } = require('../src/validate');

let base, server;
const as = {};
async function login(username, password = `${username}123`) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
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
const idOf = (username) => get('SELECT id FROM users WHERE username = ?', username).id;
const inboxOf = (username) => all('SELECT * FROM inbox_items WHERE user_id = ? ORDER BY id', idOf(username));

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['admin', 'shane', 'nick', 'andrew']) as[u] = await login(u);
  // A second staff member, to test what staff may not touch.
  const made = await as.admin('POST', '/users', { username: 'priya', full_name: 'Priya Natarajan', role: 'staff', password: 'priya-pass-123' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  as.priya = await login('priya', 'priya-pass-123');
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('the team list, your own profile, and an admin setting anyone’s', async () => {
  const people = (await as.andrew('GET', '/people')).body;
  assert.ok(people.some((p) => p.username === 'shane'));
  assert.equal((await as.andrew('PUT', '/people/me', { email: 'not-an-address' })).status, 400);
  const me = await as.andrew('PUT', '/people/me', { email: 'Andrew@AragoCorMinerals.com', title: 'Marketing', phone: '+1 209 555 0101' });
  assert.equal(me.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.email, 'andrew@aragocorminerals.com');
  assert.equal(me.body.digest, true, 'the digest is on by default');
  assert.equal((await as.andrew('PUT', `/people/${idOf('shane')}`, { email: 'x@y.example' })).status, 403, 'only an admin sets someone else’s');
  for (const [u, email] of [['shane', 'shane@aragocorminerals.com'], ['nick', 'nick@aragocorminerals.com'], ['priya', 'priya@aragocorminerals.com']]) {
    assert.equal((await as.admin('PUT', `/people/${idOf(u)}`, { email })).status, 200);
  }
});

test('mentions: @username, or @Firstname when it is unambiguous; an email address is not one', () => {
  const list = hub.people();
  const ids = hub.mentionedIn('Thanks @Shane. Could @andrew and @NICK look? Not @nobody, and not andrew@example.com', list);
  assert.deepEqual(ids.sort(), [idOf('shane'), idOf('andrew'), idOf('nick')].sort());
  assert.deepEqual(hub.mentionedIn('@priya, over to you.', list), [idOf('priya')]);
});

test('a conversation on a sample: the mentioned are told and mailed; the sample’s people and earlier voices hear', async () => {
  const customers = (await as.andrew('GET', '/customers')).body;
  const bulk = (await as.andrew('GET', '/minerals')).body.find((m) => m.code === 'ARG-B');
  const sample = (await as.andrew('POST', '/samples', { customer_id: customers[0].id, mineral_id: bulk.id, quantity_lb: 50, purpose: 'Trial' })).body;

  const first = await as.shane('POST', '/comments', { entity_type: 'sample', entity_id: sample.id, body: '@nick can you check the freight on this one?' });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.author_name, 'Shane (Site Lead — Stockton)');
  const nickItem = inboxOf('nick').at(-1);
  assert.equal(nickItem.kind, 'mention');
  assert.match(nickItem.title, /Shane .* mentioned you on SMP-/);
  assert.equal(nickItem.link, `/samples?open=${sample.id}`);
  const mailed = all(`SELECT * FROM notifications WHERE event = 'hub.mention' ORDER BY id DESC`)[0];
  assert.deepEqual(JSON.parse(mailed.to_emails), ['nick@aragocorminerals.com'], 'a mention is mailed');
  const andrewItem = inboxOf('andrew').at(-1);
  assert.equal(andrewItem.kind, 'reply', 'whoever requested the sample hears');

  await as.andrew('POST', '/comments', { entity_type: 'sample', entity_id: sample.id, body: 'Freight quote is in the folder.' });
  assert.equal(inboxOf('shane').at(-1).kind, 'reply', 'an earlier voice hears the reply');
  assert.ok(!inboxOf('andrew').some((i) => i.title.includes('Andrew (Marketing) wrote')), 'nobody hears about their own words');

  const thread = (await as.priya('GET', `/comments?entity_type=sample&entity_id=${sample.id}`)).body;
  assert.deepEqual(thread.map((c) => c.author_username), ['shane', 'andrew'], 'a conversation reads top to bottom');

  assert.equal((await as.andrew('POST', '/comments', { entity_type: 'sample', entity_id: 999999, body: 'x' })).status, 404);
  assert.equal((await as.andrew('POST', '/comments', { entity_type: 'nonsense', entity_id: 1, body: 'x' })).status, 400);
  assert.equal((await as.andrew('POST', '/comments', { entity_type: 'sample', entity_id: sample.id, body: '   ' })).status, 400);

  // Only the writer edits; the writer or a manager removes.
  assert.equal((await as.priya('PUT', `/comments/${first.body.id}`, { body: 'hijack' })).status, 403);
  const edited = await as.shane('PUT', `/comments/${first.body.id}`, { body: '@nick can you check the freight?' });
  assert.ok(edited.body.edited_at);
  assert.equal((await as.priya('DELETE', `/comments/${first.body.id}`)).status, 403);
  assert.equal((await as.nick('DELETE', `/comments/${first.body.id}`)).status, 200, 'a manager may remove it');
});

test('the team board: a post reaches everyone; replies reach the poster; removing a post removes its replies', async () => {
  const post = await as.andrew('POST', '/comments', { entity_type: 'team', entity_id: 0, body: 'Trade show booth is booked for March — @priya is coordinating.' });
  assert.equal(post.status, 201);
  for (const u of ['shane', 'nick', 'admin']) assert.equal(inboxOf(u).at(-1).kind, 'post', `${u} sees the post`);
  assert.equal(inboxOf('priya').at(-1).kind, 'mention', 'the mentioned get a mention, not a second post item');
  const reply = await as.shane('POST', '/comments', { entity_type: 'post', entity_id: post.body.id, body: 'Great — I will bring samples.' });
  assert.equal(reply.status, 201);
  const andrewLast = inboxOf('andrew').at(-1);
  assert.equal(andrewLast.kind, 'reply');
  assert.equal(andrewLast.link, `/team?post=${post.body.id}`);
  const board = (await as.priya('GET', '/comments?entity_type=team&entity_id=0')).body;
  assert.equal(board[0].id, post.body.id);
  assert.equal(board[0].reply_count, 1);
  assert.equal((await as.andrew('DELETE', `/comments/${post.body.id}`)).status, 200);
  assert.equal(get(`SELECT COUNT(*) AS c FROM comments WHERE entity_type = 'post' AND entity_id = ?`, post.body.id).c, 0);
});

test('tasks: given to someone (told and mailed), listed for them, finished (the asker hears), and who may change what', async () => {
  const western = (await as.andrew('GET', '/customers')).body.find((c) => c.name === 'Western Landscape Supply');
  assert.equal((await as.andrew('POST', '/tasks', { title: '' })).status, 400);
  assert.equal((await as.andrew('POST', '/tasks', { title: 'x', assignee_id: 99999 })).status, 400);
  assert.equal((await as.andrew('POST', '/tasks', { title: 'x', entity_type: 'customer', entity_id: 99999 })).status, 400);

  const made = await as.andrew('POST', '/tasks', {
    title: 'Call Western about the pallet trial', notes: 'They asked for two pallets', assignee_id: idOf('shane'),
    due_on: today(), entity_type: 'customer', entity_id: western.id,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.entity_label, 'Western Landscape Supply');
  assert.equal(made.body.assignee_name, 'Shane (Site Lead — Stockton)');
  const told = inboxOf('shane').at(-1);
  assert.equal(told.kind, 'task');
  assert.match(told.title, /gave you a task: Call Western/);
  assert.match(told.body, /About Western Landscape Supply/);
  assert.equal(all(`SELECT * FROM notifications WHERE event = 'hub.task'`).length, 1, 'mailed');

  const mine = (await as.shane('GET', '/tasks?scope=mine')).body;
  assert.ok(mine.some((t) => t.id === made.body.id));
  assert.ok((await as.andrew('GET', '/tasks?scope=asked')).body.some((t) => t.id === made.body.id));
  assert.ok((await as.priya('GET', `/tasks?entity_type=customer&entity_id=${western.id}`)).body.some((t) => t.id === made.body.id));

  const own = await as.andrew('POST', '/tasks', { title: 'Draft the October newsletter' });
  assert.equal(own.body.assignee_id, idOf('andrew'), 'no one named: it is yours');
  assert.equal(inboxOf('andrew').filter((i) => i.kind === 'task').length, 0, 'no inbox item for your own task');

  assert.equal((await as.priya('PUT', `/tasks/${made.body.id}`, { title: 'hijack' })).status, 403);
  assert.equal((await as.priya('POST', `/tasks/${made.body.id}/done`)).status, 403);
  const reassigned = await as.nick('PUT', `/tasks/${made.body.id}`, { ...made.body, assignee_id: idOf('priya') });
  assert.equal(reassigned.status, 200, 'a manager may change it');
  assert.equal(inboxOf('priya').at(-1).kind, 'task', 'the new person is told');

  const done = await as.priya('POST', `/tasks/${made.body.id}/done`);
  assert.equal(done.status, 200);
  assert.ok(done.body.done_at);
  assert.equal(done.body.done_by_name, 'Priya Natarajan');
  assert.match(inboxOf('andrew').at(-1).title, /Priya Natarajan finished: Call Western/);
  assert.equal((await as.priya('POST', `/tasks/${made.body.id}/reopen`)).body.done_at, null);
  assert.equal((await as.priya('DELETE', `/tasks/${made.body.id}`)).status, 403, 'only the asker or a manager deletes');
  assert.equal((await as.andrew('DELETE', `/tasks/${made.body.id}`)).status, 200);

  const found = (await as.andrew('GET', '/search?q=newsletter')).body.find((g) => g.kind === 'task');
  assert.ok(found && found.items[0].to === `/tasks?open=${own.body.id}`, 'tasks are searchable');
});

test('the inbox: your own only, a count, read one, read all', async () => {
  const shane = (await as.shane('GET', '/inbox')).body;
  assert.ok(shane.length > 0);
  assert.ok(shane.every((i) => i.user_id === idOf('shane')));
  const before = (await as.shane('GET', '/inbox/count')).body.unread;
  assert.ok(before > 0);
  assert.equal((await as.shane('POST', `/inbox/${shane[0].id}/read`)).body.unread, before - 1);
  // Someone else's item cannot be touched.
  const priyaItem = inboxOf('priya')[0];
  await as.shane('POST', `/inbox/${priyaItem.id}/read`);
  assert.equal(get('SELECT read_at FROM inbox_items WHERE id = ?', priyaItem.id).read_at, null);
  assert.equal((await as.shane('POST', '/inbox/read-all')).body.unread, 0);
  assert.equal((await as.shane('GET', '/inbox?filter=unread')).body.length, 0);
});

test('a company’s timeline: a mention is told and mailed; the lead’s owner hears about notes they did not write', async () => {
  const geo = (await as.andrew('GET', '/customers')).body.find((c) => c.name === 'GEO');
  await as.nick('PUT', `/customers/${geo.id}`, { name: 'GEO', owner_id: idOf('nick') });
  run(`INSERT INTO lead_details (customer_id, owner_id) VALUES (?, ?) ON CONFLICT (customer_id) DO UPDATE SET owner_id = excluded.owner_id`, geo.id, idOf('nick'));
  const r = await as.andrew('POST', `/customers/${geo.id}/activities`, { kind: 'call', summary: 'They want 20 t by November — @shane can we pull that?' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const toShane = inboxOf('shane').at(-1);
  assert.equal(toShane.kind, 'mention');
  assert.equal(toShane.link, `/customers?open=${geo.id}`);
  const toNick = inboxOf('nick').at(-1);
  assert.equal(toNick.kind, 'lead');
  assert.match(toNick.title, /logged a call on GEO/);
});

test('the team chat: known services only, the right shape for each, the events it listens to', async () => {
  assert.equal((await as.andrew('PUT', '/notify/chat', { webhook_url: 'https://hooks.slack.com/services/T0/B0/x' })).status, 403);
  assert.equal((await as.shane('PUT', '/notify/chat', { webhook_url: 'https://evil.example/hook' })).status, 400);
  assert.equal((await as.shane('PUT', '/notify/chat', { webhook_url: 'http://hooks.slack.com/services/x' })).status, 400, 'https only');
  const set = await as.shane('PUT', '/notify/chat', { webhook_url: 'https://hooks.slack.com/services/T0/B0/secret', events: ['lead.new', 'team.post', 'made.up'] });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.chat_configured, true);
  assert.equal(set.body.chat_kind, 'slack');
  assert.deepEqual(set.body.chat_events, ['lead.new', 'team.post']);
  assert.doesNotMatch(JSON.stringify((await as.andrew('GET', '/notify/settings')).body), /secret/, 'the address is never shown back');

  const realFetch = global.fetch;
  const posted = [];
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://hooks.slack.com/') || String(url).includes('webhook.office.com')) {
      posted.push({ url: String(url), body: JSON.parse(opts.body) });
      return new Response('ok', { status: 200 });
    }
    return realFetch(url, opts);
  };
  try {
    assert.equal((await as.shane('POST', '/notify/chat/test')).body.status, 'sent');
    await as.andrew('POST', '/comments', { entity_type: 'team', entity_id: 0, body: 'New brochure is on Assets.' });
    const notify = require('../src/notify');
    await notify.notify('lead.new', { subject: 'New lead from the website: Test Co', body: 'Someone wrote in.' });
    await notify.notify('spend.over', { subject: 'Spend over', body: 'Not a chat event.' });
    await as.shane('PUT', '/notify/chat', { webhook_url: 'https://aragocor.webhook.office.com/webhookb2/abc' });
    await as.shane('POST', '/notify/chat/test');
  } finally {
    global.fetch = realFetch;
  }
  assert.equal(posted.length, 4);
  assert.match(posted[0].body.text, /Test from the AragoCor internal system/);
  assert.match(posted[1].body.text, /on the team board: New brochure/);
  assert.match(posted[2].body.text, /\*New lead from the website: Test Co\*/);
  assert.equal(posted[3].body.type, 'message', 'Teams gets an adaptive card');
  assert.equal(posted[3].body.attachments[0].content.type, 'AdaptiveCard');
  const off = await as.shane('DELETE', '/notify/chat/webhook');
  assert.equal(off.body.chat_configured, false);
  assert.equal((await as.shane('POST', '/notify/chat/test')).status, 400);
});

test('the morning digest: what is yours today, once a day, and nothing when there is nothing', async () => {
  run('DELETE FROM inbox_items');
  run(`DELETE FROM tasks`);
  run(`UPDATE lead_details SET owner_id = NULL`);
  await as.andrew('POST', '/tasks', { title: 'Send Priya the booth plan', assignee_id: idOf('priya'), due_on: addDays(today(), -1) });
  await as.andrew('POST', '/tasks', { title: 'Order banners', assignee_id: idOf('priya'), due_on: today() });
  await as.andrew('POST', '/tasks', { title: 'Next month', assignee_id: idOf('priya'), due_on: addDays(today(), 20) });
  await as.priya('PUT', '/people/me', { email: 'priya@aragocorminerals.com', digest: true });
  await as.andrew('PUT', '/people/me', { email: 'andrew@aragocorminerals.com', digest: false });

  const d = hub.digestFor(hub.person(idOf('priya')), today());
  assert.match(d.subject, /Your AragoCor day: 2 tasks, 3 unread/, 'three tasks given, two due');
  assert.match(d.body, /Send Priya the booth plan — late, was due/);
  assert.match(d.body, /Order banners — due today/);
  assert.doesNotMatch(d.body, /• Next month —/, 'a task due in three weeks is not in today’s list');

  const sent = await hub.digests();
  assert.ok(sent.includes(idOf('priya')));
  assert.ok(!sent.includes(idOf('andrew')), 'turned off');
  const again = await hub.digests();
  assert.ok(!again.includes(idOf('priya')), 'once a day');
  const logged = all(`SELECT * FROM notifications WHERE event = 'digest' AND ref_id = ?`, idOf('priya'));
  assert.equal(logged.length, 1);
  assert.deepEqual(JSON.parse(logged[0].to_emails), ['priya@aragocorminerals.com']);
});

test('going cold: an owner hears about their quiet open leads — once a fortnight — and the digest lists them', async () => {
  run('DELETE FROM inbox_items');
  run('DELETE FROM lead_nudges');
  const priya = idOf('priya');
  // Quiet for three weeks, nothing planned: cold. Quiet but with a call booked ahead: not cold.
  const quiet = (await as.andrew('POST', '/customers', { name: 'Quiet Quarry Co', owner_id: priya, source: 'trade_show' })).body;
  const planned = (await as.andrew('POST', '/customers', { name: 'Planned Pumice LLC', owner_id: priya, next_step: 'Call back', next_step_at: addDays(today(), 3) })).body;
  const touched = (await as.andrew('POST', '/customers', { name: 'Chatty Calcite Inc', owner_id: priya })).body;
  run(`UPDATE customers SET created_at = datetime('now', '-21 days') WHERE id IN (?, ?, ?)`, quiet.id, planned.id, touched.id);
  run(`DELETE FROM customer_activities WHERE customer_id IN (?, ?, ?)`, quiet.id, planned.id, touched.id);
  await as.priya('POST', `/customers/${touched.id}/activities`, { kind: 'call', summary: 'Good chat about glass batch specs' });

  const nudged = hub.goingCold();
  assert.deepEqual(nudged.map((n) => n.id).filter((id) => [quiet.id, planned.id, touched.id].includes(id)), [quiet.id]);
  const item = inboxOf('priya').find((i) => i.entity_id === quiet.id);
  assert.equal(item.title, 'Going cold: Quiet Quarry Co');
  assert.match(item.body, /No call, email or note for 21 days, and no next step planned/);
  assert.equal(item.link, `/customers?open=${quiet.id}`);
  assert.equal(hub.goingCold().filter((n) => n.id === quiet.id).length, 0, 'once a fortnight');
  // A closed lead is not nudged.
  await as.andrew('POST', `/customers/${quiet.id}/close`, { reason: 'Bought elsewhere' });
  run('DELETE FROM lead_nudges');
  assert.equal(hub.goingCold().filter((n) => n.id === quiet.id).length, 0);
  await as.andrew('POST', `/customers/${quiet.id}/reopen`);
  run(`DELETE FROM customer_activities WHERE customer_id = ?`, quiet.id);

  const d = hub.digestFor(hub.person(priya), today());
  assert.match(d.body, /Going cold \(1\) — no contact for two weeks and nothing planned:\n  • Quiet Quarry Co: 21 days quiet/);
  assert.match(d.subject, /1 going cold/);
});
