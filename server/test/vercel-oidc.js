// Stand-ins for Vercel's OIDC, for the tests only: a key pair made here, its
// JWKS served by a fetch that counts its calls, and tokens signed by hand the
// way Vercel signs the website's. No network.
const crypto = require('node:crypto');
const { DEFAULTS } = require('../src/website-token');

const KID = 'test-kid-1';
const pair = (modulusLength = 2048) => crypto.generateKeyPairSync('rsa', { modulusLength });
const { publicKey, privateKey } = pair();
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** The public key as Vercel lists it. */
const jwkOf = (key = publicKey, extra = {}) => ({ ...key.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig', ...extra });

/** What a production token from the website says, issued a minute before `nowMs`. */
function claims(over = {}, nowMs = Date.now()) {
  const s = Math.floor(nowMs / 1000);
  return {
    iss: DEFAULTS.issuer, aud: DEFAULTS.audience, sub: DEFAULTS.subjects[0],
    owner: 'arp-roject', owner_id: 'team_YIUQCFkyUZRJ2ARZbiA04PJC',
    project: 'aragocor-buddy-finder', project_id: 'prj_5EXwKBXExUpEgWC3IpAWGQaUjtZj', environment: 'production',
    iat: s - 60, nbf: s - 60, exp: s + 3600, ...over,
  };
}

function sign(payload, { header = {}, key = privateKey } = {}) {
  const h = b64({ typ: 'JWT', alg: 'RS256', kid: KID, ...header });
  const p = b64(payload);
  return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
}

/** A fetch that serves the keys `keys()` returns, and remembers each address asked for. */
function jwksFetch(keys = () => [jwkOf()]) {
  const f = async (url) => {
    f.calls.push(String(url));
    return Response.json({ keys: keys() });
  };
  f.calls = [];
  return f;
}

module.exports = { KID, pair, publicKey, privateKey, b64, jwkOf, claims, sign, jwksFetch };
