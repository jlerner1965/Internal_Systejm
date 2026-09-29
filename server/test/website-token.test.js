// The website proves who it is with the token Vercel signs for each of its
// requests: website-token.js checks it against Vercel's keys and fails closed,
// and the way in takes it in place of the key. Keys are made here and tokens
// signed by hand; the keys are served by a stand-in fetch, the clock is set.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-website-token-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.RESEND_API_KEY;
for (const k of ['WEBSITE_OIDC_ISSUER', 'WEBSITE_OIDC_AUDIENCE', 'WEBSITE_OIDC_SUBJECTS', 'WEBSITE_OIDC_OWNER_ID', 'WEBSITE_OIDC_PROJECT_IDS']) delete process.env[k];

const { app } = require('../src/app');
const { get, run } = require('../src/db');
const { DEFAULTS, websiteConfig, createVerifier, useVerifier } = require('../src/website-token');
const { KID, pair, publicKey, b64, jwkOf, claims, sign, jwksFetch } = require('./vercel-oidc');

const NOW = Date.parse('2031-06-05T12:00:00Z');
const S = NOW / 1000;
const good = (over) => claims(over, NOW);
// A verifier on a clock the test moves, with Vercel's keys from `fetch`.
function verifier(fetch = jwksFetch()) {
  const clock = { t: NOW };
  return { fetch, clock, v: createVerifier({ fetch, now: () => clock.t, config: () => websiteConfig({}) }) };
}

// ---- the verifier -------------------------------------------------------------

test('a production token from the website is verified, and the keys are fetched once from the issuer’s own address', async () => {
  const { v, fetch } = verifier();
  const c = await v.verify(sign(good()));
  assert.equal(c?.sub, 'owner:arp-roject:project:aragocor-buddy-finder:environment:production');
  assert.equal(c.environment, 'production');
  assert.deepEqual(fetch.calls, ['https://oidc.vercel.com/arp-roject/.well-known/jwks']);
  assert.ok(await v.verify(sign(good({ aud: ['https://example.com', DEFAULTS.audience] }))), 'an audience list that includes it');
  assert.ok(await v.verify(sign(good({ exp: S - 30, nbf: S + 30, iat: S + 30 }))), 'a minute of clock skew either way');
  assert.equal(fetch.calls.length, 1, 'the keys are kept');
});

test('only the production deployments of the website’s own project, in its own team', async () => {
  const { v } = verifier();
  const refused = {
    'a preview deployment': good({ sub: 'owner:arp-roject:project:aragocor-buddy-finder:environment:preview', environment: 'preview' }),
    'a development token': good({ sub: 'owner:arp-roject:project:aragocor-buddy-finder:environment:development' }),
    'another project in the team': good({ sub: 'owner:arp-roject:project:someone-else:environment:production', project: 'someone-else' }),
    'another team': good({ iss: 'https://oidc.vercel.com/other-team', aud: 'https://vercel.com/other-team', sub: 'owner:other-team:project:aragocor-buddy-finder:environment:production' }),
    'another team’s subject under ours': good({ sub: 'owner:other-team:project:aragocor-buddy-finder:environment:production' }),
    'a subject that only starts right': good({ sub: `${DEFAULTS.subjects[0]}:extra` }),
    'no subject': good({ sub: undefined }),
    // The names can be renamed and taken by someone else; the ids cannot.
    'another team that took our name': good({ owner_id: 'team_SomeoneElse0000000000000' }),
    'no team id': good({ owner_id: undefined }),
    'another project that took our name': good({ project_id: 'prj_SomeoneElse00000000000000000' }),
    'no project id': good({ project_id: undefined }),
    'a project id that is not a string': good({ project_id: ['prj_5EXwKBXExUpEgWC3IpAWGQaUjtZj'] }),
    'the wrong issuer': good({ iss: 'https://oidc.vercel.com/arp-roject/' }),
    'the global issuer': good({ iss: 'https://oidc.vercel.com' }),
    'the wrong audience': good({ aud: 'https://vercel.com/other-team' }),
    'an audience list without it': good({ aud: ['https://vercel.com/other-team'] }),
    'no audience': good({ aud: undefined }),
    'expired': good({ exp: S - 61 }),
    'no expiry': good({ exp: undefined }),
    'an expiry that is not a number': good({ exp: String(S + 3600) }),
    'not valid yet': good({ nbf: S + 120 }),
    'issued in the future': good({ iat: S + 120 }),
    'a not-before that is not a number': good({ nbf: 'now' }),
  };
  for (const [what, c] of Object.entries(refused)) assert.equal(await v.verify(sign(c)), null, what);
});

test('RS256 and nothing else, whatever the token asks for', async () => {
  const { v } = verifier();
  const c = b64(good());
  const withHeader = (header, sig) => `${b64(header)}.${c}.${sig}`;
  const realSig = sign(good()).split('.')[2];
  assert.equal(await v.verify(`${b64({ alg: 'none', kid: KID })}.${c}.`), null, 'alg none, unsigned');
  assert.equal(await v.verify(withHeader({ alg: 'none', kid: KID }, realSig)), null, 'alg none, with a signature');
  // Key confusion: HMAC with the public key's own bytes as the secret.
  for (const secret of [publicKey.export({ type: 'spki', format: 'pem' }), publicKey.export({ type: 'spki', format: 'der' }), JSON.stringify(jwkOf())]) {
    const h = b64({ typ: 'JWT', alg: 'HS256', kid: KID });
    const mac = crypto.createHmac('sha256', secret).update(`${h}.${c}`).digest('base64url');
    assert.equal(await v.verify(`${h}.${c}.${mac}`), null, 'HS256 signed with the public key');
  }
  for (const alg of ['rs256', 'RS384', 'RS512', 'PS256', 'ES256', undefined]) {
    assert.equal(await v.verify(sign(good(), { header: { alg } })), null, `alg ${alg}`);
  }
  assert.equal(await v.verify(sign(good(), { header: { kid: undefined } })), null, 'no kid');
  assert.equal(await v.verify(sign(good(), { header: { kid: '' } })), null, 'an empty kid');
  assert.equal(await v.verify(sign(good(), { header: { kid: 7 } })), null, 'a kid that is not a string');
  assert.equal(await v.verify(sign(good(), { header: { crit: ['exp'] } })), null, 'critical headers it does not know');
});

test('the signature has to be the key’s, over exactly what was sent', async () => {
  const { v } = verifier();
  const token = sign(good());
  const [h, , sig] = token.split('.');
  assert.equal(await v.verify(`${h}.${b64(good({ sub: DEFAULTS.subjects[0], project: 'tampered' }))}.${sig}`), null, 'a changed payload');
  assert.equal(await v.verify(sign(good(), { key: pair().privateKey })), null, 'signed with another key');
  const flipped = Buffer.from(sig, 'base64url');
  flipped[flipped.length - 1] ^= 1;
  assert.equal(await v.verify(`${h}.${token.split('.')[1]}.${flipped.toString('base64url')}`), null, 'one bit of the signature');
  assert.equal(await v.verify(`${h}.${token.split('.')[1]}.${sig.slice(0, 40)}`), null, 'a short signature');
  assert.equal(await v.verify(sign(good(), { header: { kid: 'not-a-kid' } })), null, 'a kid Vercel does not list');
  assert.ok(await v.verify(token), 'the real one still passes');
});

test('malformed tokens are refused, never thrown on', async () => {
  const { v, fetch } = verifier();
  const [h, p, s] = sign(good()).split('.');
  const bad = [
    undefined, null, 42, {}, '', 'abc', `${h}.${p}`, `${h}.${p}.${s}.${s}`, `${h}..${s}`, `.${p}.${s}`,
    `${h}.${p}.${s}=`, `${h}.${p}.${s.replace(/.$/, '+')}`, `${h} .${p}.${s}`,
    `${b64('not json')}.${p}.${s}`, `${b64([1, 2])}.${p}.${s}`, `${h}.${b64('null')}.${s}`, `${h}.${b64('"a string"')}.${s}`,
    `${h}.${p}.${s}${'A'.repeat(9000)}`,
  ];
  for (const token of bad) assert.equal(await v.verify(token), null, String(token).slice(0, 60));
  assert.equal(await v.verify(sign(good({ pad: 'x'.repeat(8200) }))), null, 'over 8 KB, however well signed');
  assert.equal(fetch.calls.length, 0, 'none of them cost a fetch');
});

test('a key Vercel lists has to be an RSA signing key for RS256, big enough', async () => {
  const listing = (extra, key) => verifier(jwksFetch(() => [jwkOf(key, extra)])).v;
  assert.equal(await listing({ alg: 'RS512' }).verify(sign(good())), null, 'a key for another algorithm');
  assert.equal(await listing({ alg: 'HS256' }).verify(sign(good())), null, 'a key marked for HMAC');
  assert.equal(await listing({ use: 'enc' }).verify(sign(good())), null, 'a key for encryption');
  assert.equal(await listing({ kty: 'EC' }).verify(sign(good())), null, 'not RSA');
  const small = pair(1024);
  assert.equal(await listing({}, small.publicKey).verify(sign(good(), { key: small.privateKey })), null, 'a 1024-bit key');
  assert.ok(await listing({ alg: undefined, use: undefined }).verify(sign(good())), 'a key that does not say is fine');
});

test('when Vercel’s keys cannot be had, nothing is verified, and nothing is thrown', async () => {
  const failing = {
    'the network fails': async () => { throw new Error('offline'); },
    'Vercel answers 503': async () => new Response('down', { status: 503 }),
    'the answer is not JSON': async () => new Response('<html>'),
    'no keys in it': async () => Response.json({ nope: true }),
    'keys that are not keys': async () => Response.json({ keys: [null, 'x', { kid: KID }] }),
  };
  for (const [what, fetch] of Object.entries(failing)) {
    assert.equal(await createVerifier({ fetch, now: () => NOW }).verify(sign(good())), null, what);
  }
});

test('a kid it has not seen fetches the keys again, at most once a minute; they are kept an hour', async () => {
  let keys = [jwkOf()];
  const { v, fetch, clock } = verifier(jwksFetch(() => keys));
  assert.ok(await v.verify(sign(good())));
  assert.equal(await v.verify(sign(good(), { header: { kid: 'made-up' } })), null);
  assert.equal(fetch.calls.length, 1, 'the keys were fetched a moment ago');
  // Made-up kids: one refetch, then none for a minute.
  clock.t += 61e3;
  for (let i = 0; i < 20; i++) assert.equal(await v.verify(sign(good(), { header: { kid: `made-up-${i}` } })), null);
  assert.equal(fetch.calls.length, 2, 'one fetch for twenty unknown kids');
  assert.ok(await v.verify(sign(good())), 'the known key still works meanwhile');
  // Vercel rotates in a new key: found once the minute is up.
  const next = pair();
  keys = [jwkOf(), jwkOf(next.publicKey, { kid: 'next-kid' })];
  clock.t += 30e3;
  const rotated = claims({}, clock.t);
  assert.equal(await v.verify(sign(rotated, { key: next.privateKey, header: { kid: 'next-kid' } })), null, 'within the minute');
  assert.equal(fetch.calls.length, 2);
  clock.t += 31e3;
  assert.ok(await v.verify(sign(claims({}, clock.t), { key: next.privateKey, header: { kid: 'next-kid' } })), 'after it');
  assert.equal(fetch.calls.length, 3);
  // An hour on, the keys are fetched fresh; a key Vercel has dropped stops working.
  keys = [jwkOf(next.publicKey, { kid: 'next-kid' })];
  clock.t += 59 * 60e3;
  assert.ok(await v.verify(sign(claims({}, clock.t))), 'still kept at 59 minutes');
  clock.t += 2 * 60e3;
  assert.equal(await v.verify(sign(claims({}, clock.t))), null, 'dropped');
  assert.equal(fetch.calls.length, 4);
});

test('requests that come in while the keys are fetched wait for them: one fetch serves them all', async () => {
  const vercel = jwksFetch();
  const slow = async (...a) => { await new Promise((r) => setTimeout(r, 30)); return vercel(...a); };
  const { v, clock } = verifier(slow);
  // A cold start: three at once.
  const cold = await Promise.all([1, 2, 3].map(() => v.verify(sign(good()))));
  assert.ok(cold.every(Boolean), 'none refused while the first fetch was under way');
  assert.equal(vercel.calls.length, 1);
  // An hour on the keys are fetched again, and the same holds.
  clock.t += 61 * 60e3;
  const later = await Promise.all([1, 2, 3].map(() => v.verify(sign(claims({}, clock.t)))));
  assert.ok(later.every(Boolean));
  assert.equal(vercel.calls.length, 2);
  // So do made-up kids that arrive while a fetch is under way: they wait, and are refused after it.
  clock.t += 61e3;
  const mixed = await Promise.all([v.verify(sign(claims({}, clock.t), { header: { kid: 'made-up' } })), v.verify(sign(claims({}, clock.t), { header: { kid: 'made-up-2' } }))]);
  assert.deepEqual(mixed, [null, null]);
  assert.equal(vercel.calls.length, 3, 'one fetch for both');
});

test('a fetch that failed does not keep the website out for a minute: it tries again in seconds', async () => {
  let down = true;
  const vercel = jwksFetch();
  const flaky = async (...a) => { if (down) throw new Error('offline'); return vercel(...a); };
  const { v, clock } = verifier(flaky);
  assert.equal(await v.verify(sign(good())), null);
  down = false;
  clock.t += 5e3;
  assert.ok(await v.verify(sign(good())), 'five seconds on, with no minute to wait');
});

test('while Vercel fails, made-up tokens cannot become a stream of fetches: 5 s after a failure, twice as long each time, to a minute', async () => {
  const down = async (url) => { down.calls.push(String(url)); return new Response('down', { status: 503 }); };
  down.calls = [];
  const { v, clock } = verifier(down);
  // Claims anyone can write, with any kid; only the signature is out of reach.
  const forged = (i) => `${b64({ typ: 'JWT', alg: 'RS256', kid: `forged-${i}` })}.${b64(claims({}, clock.t))}.${'A'.repeat(342)}`;
  for (let i = 0; i < 100; i++) assert.equal(await v.verify(forged(i)), null);
  assert.equal(down.calls.length, 1, 'one fetch for a hundred');
  for (const [gap, calls] of [[4e3, 1], [1e3, 2], [9e3, 2], [1e3, 3], [20e3, 4], [40e3, 5], [59e3, 5], [1e3, 6], [60e3, 7]]) {
    clock.t += gap;
    for (let i = 0; i < 20; i++) assert.equal(await v.verify(forged(i)), null);
    assert.equal(down.calls.length, calls, `${calls} fetches by ${(clock.t - NOW) / 1e3} s`);
  }
});

test('nor once the keys it had are an hour old: the website’s own tokens cost one fetch while Vercel is down', async () => {
  let down = false;
  const vercel = jwksFetch();
  const calls = [];
  const flaky = async (...a) => { calls.push(a[0]); return down ? new Response('down', { status: 503 }) : vercel(...a); };
  const { v, clock } = verifier(flaky);
  assert.ok(await v.verify(sign(good())));
  down = true;
  clock.t += 61 * 60e3;
  const token = sign(claims({}, clock.t));
  for (let i = 0; i < 100; i++) assert.equal(await v.verify(token), null);
  assert.equal(calls.length, 2, 'one fetch for a hundred');
  down = false;
  clock.t += 5e3;
  assert.ok(await v.verify(token), 'and in again seconds after Vercel is back');
  assert.equal(calls.length, 3);
});

test('a fetch that hangs gives up in two seconds, well inside the website’s own five', async () => {
  const hanging = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const { v } = verifier(hanging);
  const started = Date.now();
  assert.equal(await v.verify(sign(good())), null);
  const took = Date.now() - started;
  assert.ok(took >= 1500 && took < 3000, `gave up after ${took} ms`);
});

test('WEBSITE_OIDC_* change who is trusted; unset, the production site only', () => {
  assert.deepEqual(websiteConfig({}), DEFAULTS);
  assert.deepEqual(websiteConfig({ WEBSITE_OIDC_SUBJECTS: ' , ' }), DEFAULTS);
  const c = websiteConfig({
    WEBSITE_OIDC_ISSUER: 'https://oidc.vercel.com/new-team', WEBSITE_OIDC_AUDIENCE: 'https://vercel.com/new-team',
    WEBSITE_OIDC_SUBJECTS: 'owner:new-team:project:site:environment:production, owner:new-team:project:site:environment:preview',
  });
  assert.equal(c.issuer, 'https://oidc.vercel.com/new-team');
  assert.equal(c.audience, 'https://vercel.com/new-team');
  assert.deepEqual(c.subjects, ['owner:new-team:project:site:environment:production', 'owner:new-team:project:site:environment:preview']);
  assert.equal(c.ownerId, DEFAULTS.ownerId, 'a renamed team keeps its id');
  assert.deepEqual(c.projectIds, DEFAULTS.projectIds);
  const moved = websiteConfig({ WEBSITE_OIDC_OWNER_ID: ' team_New ', WEBSITE_OIDC_PROJECT_IDS: 'prj_A, prj_B,' });
  assert.equal(moved.ownerId, 'team_New');
  assert.deepEqual(moved.projectIds, ['prj_A', 'prj_B']);
  assert.equal(websiteConfig({ WEBSITE_OIDC_PROJECT_IDS: ' , ' }).projectIds, DEFAULTS.projectIds);
});

// ---- the way in ---------------------------------------------------------------

let base, server, shane;
const vercel = jwksFetch();
test.before(async () => {
  useVerifier(createVerifier({ fetch: vercel }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'shane', password: 'shane123' }),
  });
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  shane = async (method, urlPath) => (await fetch(`${base}/api${urlPath}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie } })).json();
});
test.after(() => {
  useVerifier(null);
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const post = (urlPath, body, headers = {}) => fetch(`${base}/api/inbound/${urlPath}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const bearer = (c = claims()) => ({ Authorization: `Bearer ${sign(c)}` });
const setting = (key) => get('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
const customers = () => get('SELECT COUNT(*) AS c FROM customers').c;

test('the website’s lead comes in on its Vercel token, with no key', async () => {
  const r = await post('lead', { company: 'Signed Site Co', name: 'Ana Ruiz', email: 'ana@signedsite.example', message: 'Price per ton?' }, bearer());
  const text = await r.text();
  assert.equal(r.status, 201, text);
  assert.equal(JSON.parse(text).company, 'Signed Site Co');
  assert.equal(setting('inbound_last_via'), 'vercel');
  assert.match(setting('inbound_last_at'), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
});

test('a token that is not the live site’s is refused like a wrong key, and makes nothing', async () => {
  const before = customers();
  const refused = [
    bearer(claims({ sub: 'owner:arp-roject:project:aragocor-buddy-finder:environment:preview' })),
    bearer(claims({ exp: Math.floor(Date.now() / 1000) - 3600 })),
    { Authorization: `Bearer ${sign(claims(), { key: pair().privateKey })}` },
    { Authorization: 'Bearer not-a-token' },
    { Authorization: `Basic ${sign(claims())}` },
  ];
  const noKey = await (await post('lead', { company: 'Nope Inc' })).json();
  for (const headers of refused) {
    const r = await post('lead', { company: 'Nope Inc' }, headers);
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), noKey, 'the same answer as no key at all');
  }
  assert.equal(customers(), before);
  assert.ok(!get('SELECT id FROM customers WHERE name = ?', 'Nope Inc'));
});

test('the key still works for other form tools, and says so', async () => {
  const { key } = await shane('GET', '/notify/inbound');
  const r = await post('lead', { company: 'Wix Form Co', email: 'hi@wixform.example' }, { 'X-Inbound-Key': key });
  assert.equal(r.status, 201);
  assert.equal(setting('inbound_last_via'), 'key');
  const both = await post('lead', { company: 'Wix Form Co' }, { 'X-Inbound-Key': key, Authorization: 'Bearer junk' });
  assert.equal(both.status, 200, 'a stray bearer does not stop a good key');
});

test('the website’s daily check makes nothing, and notes that it got through', async () => {
  const before = customers();
  assert.equal(setting('inbound_checked_at'), null);
  assert.equal((await post('check')).status, 401);
  assert.equal((await post('check', undefined, bearer(claims({ environment: 'preview', sub: 'owner:arp-roject:project:aragocor-buddy-finder:environment:preview' })))).status, 401);
  assert.equal(setting('inbound_checked_at'), null, 'a refused check notes nothing');

  const r = await post('check', undefined, bearer());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, via: 'vercel' });
  assert.match(setting('inbound_checked_at'), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(setting('inbound_checked_via'), 'vercel');
  assert.equal(customers(), before, 'no customer, no lead');

  // The key alone gets an answer, and is noted nowhere: anyone who read it on
  // Vercel could send it, and must not speak for the website.
  run(`UPDATE settings SET value = datetime('now', '-1 hours') WHERE key = 'inbound_checked_at'`);
  const at = setting('inbound_checked_at');
  const { key } = await shane('GET', '/notify/inbound');
  assert.deepEqual(await (await post('check', {}, { 'X-Inbound-Key': key })).json(), { ok: true, via: 'key' });
  assert.deepEqual([setting('inbound_checked_at'), setting('inbound_checked_via')], [at, 'vercel']);
  assert.equal(customers(), before);
});

test('with Vercel’s keys out of reach the website is refused, not answered with an error', async () => {
  useVerifier(createVerifier({ fetch: async () => { throw new Error('offline'); } }));
  try {
    const r = await post('check', undefined, bearer());
    assert.equal(r.status, 401);
  } finally {
    useVerifier(createVerifier({ fetch: vercel }));
  }
});

test('the website’s token with the key beside it says the key is still on Vercel', async () => {
  const { key } = await shane('GET', '/notify/inbound');
  assert.deepEqual(await (await post('check', undefined, { ...bearer(), 'X-Inbound-Key': key })).json(), { ok: true, via: 'vercel+key' });
  assert.equal(setting('inbound_checked_via'), 'vercel+key');
  assert.equal((await post('lead', { company: 'Signed Site Co' }, { ...bearer(), 'X-Inbound-Key': key })).status, 200);
  assert.equal(setting('inbound_last_via'), 'vercel+key');
  // A key that no longer works is no risk: only the token counts.
  assert.deepEqual(await (await post('check', undefined, { ...bearer(), 'X-Inbound-Key': 'an-old-key' })).json(), { ok: true, via: 'vercel' });
  assert.match(setting('inbound_signed_since'), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, 'when it first came in signed');
});

test('with Vercel’s keys hanging, the key still answers before the website gives up', async () => {
  useVerifier(createVerifier({ fetch: (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) }));
  try {
    const { key } = await shane('GET', '/notify/inbound');
    const was = setting('inbound_checked_via');
    const started = Date.now();
    const r = await post('check', undefined, { ...bearer(), 'X-Inbound-Key': key });
    const took = Date.now() - started;
    assert.deepEqual(await r.json(), { ok: true, via: 'key' });
    assert.ok(took < 3500, `answered after ${took} ms; the website waits 5 s`);
    assert.equal(setting('inbound_checked_via'), was, 'in on the key alone, it says nothing of how the website comes in');
  } finally {
    useVerifier(createVerifier({ fetch: vercel }));
  }
});
