// Brand config loader.
//
// The active brand_config row is the source of truth at runtime; the static
// defaults (brand-defaults.json, generated from client/src/brand/
// brand.config.ts) are the fallback, so the Documents module works before the
// seed lands and keeps working if someone empties the table.
//
// The row is MERGED over the defaults rather than replacing them. Two reasons:
//   * page geometry and the logo size cap are code decisions, not Brand-screen
//     fields — margins and the 1.2in raster cap (spec §2.3) do not belong to
//     whoever edits the brand;
//   * a column added later reads through to its default instead of arriving as
//     undefined in a template that already shipped.
//
// loadBrand(version) pins a specific version. Documents record the version they
// were generated under, so reissuing a March 2027 invoice reproduces March
// 2027's letterhead rather than today's (spec §3).

const DEFAULTS = require('./brand-defaults.json');
const { get } = require('./db');

// Whatever the row does not carry keeps the default. Nested one level deep,
// which is as deep as the JSON columns go.
function mergeSection(base, override) {
  if (!override || typeof override !== 'object') return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object'
      ? { ...base[k], ...v }
      : v;
  }
  return out;
}

function parse(json, fallback) {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    // A corrupt column must not take document generation down with it.
    console.warn('[brand] unreadable JSON column, using the static default');
    return fallback;
  }
}

function fromRow(row) {
  return {
    version: row.version,
    effectiveFrom: row.effective_from,
    isActive: !!row.is_active,
    colors: mergeSection(DEFAULTS.colors, parse(row.colors_json, null)),
    type: mergeSection(DEFAULTS.type, parse(row.type_json, null)),
    company: mergeSection(DEFAULTS.company, parse(row.company_json, null)),
    logo: {
      ...DEFAULTS.logo,
      full: row.logo_full_url || DEFAULTS.logo.full,
      knockout: row.logo_knockout_url ?? DEFAULTS.logo.knockout,
      markOnly: row.logo_mark_url ?? DEFAULTS.logo.markOnly,
    },
    wordmarkLockup: DEFAULTS.wordmarkLockup,
    page: DEFAULTS.page,
    legalFooter: row.legal_footer_text || DEFAULTS.legalFooter,
    legalFooterInternal: row.legal_footer_internal || DEFAULTS.legalFooterInternal,
    updatedBy: row.updated_by ?? null,
    updatedAt: row.updated_at ?? null,
    source: 'db',
  };
}

function staticBrand() {
  return {
    version: DEFAULTS.version,
    effectiveFrom: DEFAULTS.effectiveFrom,
    isActive: true,
    colors: DEFAULTS.colors,
    type: DEFAULTS.type,
    company: DEFAULTS.company,
    logo: DEFAULTS.logo,
    wordmarkLockup: DEFAULTS.wordmarkLockup,
    page: DEFAULTS.page,
    legalFooter: DEFAULTS.legalFooter,
    legalFooterInternal: DEFAULTS.legalFooterInternal,
    updatedBy: null,
    updatedAt: null,
    // The caller can tell a seeded config from an unseeded one — the Brand
    // screen says so, and it keeps a missing seed from looking like a saved
    // brand nobody can edit.
    source: 'defaults',
  };
}

// The active config, or the static defaults when the table is empty.
function loadActiveBrand() {
  let row;
  try {
    row = get('SELECT * FROM brand_config WHERE is_active = 1');
  } catch {
    return staticBrand(); // table not created yet
  }
  return row ? fromRow(row) : staticBrand();
}

// A specific version, for reproducing the letterhead a document was issued
// under. Falls back to the defaults so an old document still renders if its
// version row was lost.
function loadBrandVersion(version) {
  if (version == null) return loadActiveBrand();
  let row;
  try {
    row = get('SELECT * FROM brand_config WHERE version = ?', version);
  } catch {
    return staticBrand();
  }
  return row ? fromRow(row) : staticBrand();
}

module.exports = { loadActiveBrand, loadBrandVersion, DEFAULTS };
