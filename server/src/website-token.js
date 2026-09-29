// The website's proof of who it is. Vercel signs a short-lived token for every
// run of the website's functions (OIDC — the site reads it from the
// x-vercel-oidc-token request header) and the site sends it here as
// "Authorization: Bearer …". It is checked against the keys Vercel publishes
// for the team, so there is no shared key to copy into the website. The key on
// Settings → Notify stays, for other form tools (routes/inbound.js).
//
// It fails closed: a malformed token, any algorithm but RS256, a key it cannot
// fetch — each is "not verified", never an error and never a pass. No
// libraries, only node:crypto. The Worker port is worker/src/website-token.js;
// keep the checks the same.
const crypto = require('node:crypto');

// Who is trusted unless WEBSITE_OIDC_ISSUER, WEBSITE_OIDC_AUDIENCE,
// WEBSITE_OIDC_SUBJECTS, WEBSITE_OIDC_OWNER_ID and WEBSITE_OIDC_PROJECT_IDS
// (lists comma-separated) say otherwise: the Vercel team, and the website's
// project in production only. A preview deployment is built from any branch
// anyone pushes, so its token proves only that some code ran on Vercel, not
// that it is the live site. The names in the first three can be renamed and
// then taken by someone else; the team and project ids never are.
const DEFAULTS = {
  issuer: 'https://oidc.vercel.com/arp-roject',
  audience: 'https://vercel.com/arp-roject',
  subjects: ['owner:arp-roject:project:aragocor-buddy-finder:environment:production'],
  ownerId: 'team_YIUQCFkyUZRJ2ARZbiA04PJC',
  projectIds: ['prj_5EXwKBXExUpEgWC3IpAWGQaUjtZj'],
};

const MAX_TOKEN = 8192;
const SKEW_S = 60; // clocks may disagree by a minute
const KEYS_KEPT_MS = 60 * 60e3; // Vercel's keys are kept an hour,
const REFETCH_MS = 60e3; // and fetched again for a kid they lack at most once a minute
const RETRY_MS = 5e3; // after a fetch that failed; twice as long after each one in a row, up to the minute
const FETCH_TIMEOUT_MS = 2e3; // well inside the website's own 5 s, so the key can still answer
const MIN_RSA_BITS = 2048;
const SEGMENTS = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

function websiteConfig(env = process.env) {
  const subjects = list(env.WEBSITE_OIDC_SUBJECTS);
  const projectIds = list(env.WEBSITE_OIDC_PROJECT_IDS);
  return {
    issuer: String(env.WEBSITE_OIDC_ISSUER || '').trim() || DEFAULTS.issuer,
    audience: String(env.WEBSITE_OIDC_AUDIENCE || '').trim() || DEFAULTS.audience,
    subjects: subjects.length ? subjects : DEFAULTS.subjects,
    ownerId: String(env.WEBSITE_OIDC_OWNER_ID || '').trim() || DEFAULTS.ownerId,
    projectIds: projectIds.length ? projectIds : DEFAULTS.projectIds,
  };
}

const segmentJson = (segment) => {
  const value = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
};

// Issuer, audience, subject, team id and project id exactly; a time, when
// there is one, a number and not in the future; an expiry, always, and not past.
function claimsOk(c, cfg, nowS) {
  const audiences = Array.isArray(c.aud) ? c.aud : [c.aud];
  const notAhead = (t) => t === undefined || (Number.isFinite(t) && t <= nowS + SKEW_S);
  return c.iss === cfg.issuer
    && audiences.includes(cfg.audience)
    && typeof c.sub === 'string' && cfg.subjects.includes(c.sub)
    && c.owner_id === cfg.ownerId
    && typeof c.project_id === 'string' && cfg.projectIds.includes(c.project_id)
    && Number.isFinite(c.exp) && c.exp > nowS - SKEW_S
    && notAhead(c.nbf) && notAhead(c.iat);
}

// A key it will verify with: RSA, for signing with RS256 if it says, and big
// enough. A kid whose key is not is kept as null — known, and never usable.
function usableKey(jwk) {
  if (jwk.kty !== 'RSA' || (jwk.alg !== undefined && jwk.alg !== 'RS256') || (jwk.use !== undefined && jwk.use !== 'sig')) return null;
  try {
    const key = crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
    return key.asymmetricKeyDetails?.modulusLength >= MIN_RSA_BITS ? key : null;
  } catch {
    return null;
  }
}

function readKeys(jwks) {
  const keys = new Map();
  for (const jwk of Array.isArray(jwks?.keys) ? jwks.keys : []) {
    if (jwk && typeof jwk.kid === 'string' && jwk.kid && !keys.has(jwk.kid)) keys.set(jwk.kid, usableKey(jwk));
  }
  return keys;
}

/**
 * A verifier with its own copy of Vercel's keys. `fetch` and `now` are there
 * for the tests, which hand in keys of their own and a clock, with no network.
 */
function createVerifier({ fetch: fetchFn = (...a) => fetch(...a), now = Date.now, config = () => websiteConfig() } = {}) {
  let jwks = null; // { issuer, at, keys: Map(kid → KeyObject | null) }
  let fetchedAt = -Infinity; // when a fetch last went out
  let failures = 0; // and how many in a row have not come back with keys
  let inflight = null; // the fetch under way, which every request waiting on the keys shares

  // From the configured issuer's own address, never one the token names.
  async function fetchKeys(issuer) {
    try {
      const res = await fetchFn(`${issuer.replace(/\/+$/, '')}/.well-known/jwks`, {
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      return res.ok ? readKeys(await res.json()) : null;
    } catch {
      return null;
    }
  }

  const fresh = (issuer) => (jwks && jwks.issuer === issuer && now() - jwks.at < KEYS_KEPT_MS ? jwks : null);
  const wait = (kept) => (kept ? REFETCH_MS : failures ? Math.min(RETRY_MS * 2 ** (failures - 1), REFETCH_MS) : 0);

  async function keyFor(issuer, kid) {
    const kept = fresh(issuer);
    if (kept?.keys.has(kid)) return kept.keys.get(kid);
    if (!inflight) {
      // None yet, or an hour old: fetch them. Kept, but not this kid (Vercel
      // rotates its keys): fetch again — once a minute at most, so made-up kids
      // cannot become a stream of requests to Vercel. Nor can they while
      // Vercel fails: after a fetch that did, the next waits 5 s, then longer.
      const t = now();
      if (t - fetchedAt < wait(kept)) return null;
      fetchedAt = t;
      failures += 1; // until it comes back with keys
      inflight = fetchKeys(issuer)
        .then((keys) => { if (keys) { jwks = { issuer, at: t, keys }; failures = 0; } })
        .finally(() => { inflight = null; });
    }
    // A request that comes in while they are fetched waits for them too.
    await inflight;
    return fresh(issuer)?.keys.get(kid) || null;
  }

  /** The token's claims when it is the website's, otherwise null. Never throws. */
  async function verify(token) {
    try {
      if (typeof token !== 'string' || token.length > MAX_TOKEN) return null;
      const m = SEGMENTS.exec(token);
      if (!m) return null;
      const header = segmentJson(m[1]);
      const claims = segmentJson(m[2]);
      // RS256 and nothing else, whatever the token asks for; a kid to find the key by.
      if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.crit !== undefined) return null;
      const cfg = config();
      if (!claimsOk(claims, cfg, Math.floor(now() / 1000))) return null;
      const key = await keyFor(cfg.issuer, header.kid);
      if (!key) return null;
      const signature = Buffer.from(m[3], 'base64url');
      return crypto.verify('RSA-SHA256', Buffer.from(`${m[1]}.${m[2]}`, 'ascii'), key, signature) ? claims : null;
    } catch {
      return null;
    }
  }

  return { verify };
}

// The one the way in uses; a test puts in its own with useVerifier.
let current = null;
const verifyWebsiteToken = (token) => (current ||= createVerifier()).verify(token);
const useVerifier = (verifier) => { current = verifier; };

module.exports = { DEFAULTS, websiteConfig, createVerifier, verifyWebsiteToken, useVerifier };
