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
const { get, all, run, tx } = require('./db');
const { today } = require('./validate');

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

/* ------------------------------------------------------------- versioning */

// What the Brand screen may change. Page geometry and the logo size cap are
// deliberately absent: the 1.2in raster cap is a property of the asset
// (spec §2.3) and margins are a layout decision, neither of which belongs to
// whoever edits the brand. Both keep coming from the static defaults.
const EDITABLE = ['colors', 'type', 'company', 'legalFooter', 'legalFooterInternal', 'logo'];

const HEX = /^#[0-9a-fA-F]{6}$/;

// Rejects what would render badly rather than storing it and finding out on a
// customer's invoice.
function validate(patch) {
  const errors = [];
  if (patch.colors) {
    if (typeof patch.colors !== 'object') errors.push('colors must be an object of token: hex');
    else for (const [token, value] of Object.entries(patch.colors)) {
      if (!(token in DEFAULTS.colors)) errors.push(`"${token}" is not a brand color token`);
      else if (!HEX.test(String(value))) errors.push(`${token} must be a 6-digit hex color (got "${value}")`);
    }
  }
  if (patch.company) {
    if (typeof patch.company !== 'object') errors.push('company must be an object');
    else {
      if ('legalName' in patch.company && !String(patch.company.legalName || '').trim()) {
        errors.push('The legal entity name cannot be empty — it goes on every document');
      }
      for (const k of Object.keys(patch.company)) {
        if (!(k in DEFAULTS.company)) errors.push(`"${k}" is not part of the company block`);
      }
    }
  }
  if (patch.type) {
    if (typeof patch.type !== 'object') errors.push('type must be an object of role: definition');
    else for (const [role, def] of Object.entries(patch.type)) {
      if (!(role in DEFAULTS.type)) errors.push(`"${role}" is not a type role`);
      else if (!def || typeof def !== 'object') errors.push(`type.${role} must be an object`);
      else if ('fallback' in def && !String(def.fallback || '').trim()) {
        // react-pdf only ships Helvetica, Times-Roman and Courier; the fallback
        // is what actually renders if the primary face is not registered.
        errors.push(`type.${role}.fallback cannot be empty — it is what renders when the face is missing`);
      }
    }
  }
  if ('legalFooter' in patch && !String(patch.legalFooter || '').trim()) {
    errors.push('The legal footer cannot be empty');
  }
  for (const k of Object.keys(patch)) {
    if (!EDITABLE.includes(k)) errors.push(`"${k}" is not editable from the Brand screen`);
  }
  return errors;
}

function listVersions() {
  return all(
    `SELECT b.version, b.effective_from, b.is_active, b.updated_at, u.full_name AS updated_by_name
       FROM brand_config b LEFT JOIN users u ON u.id = b.updated_by
      ORDER BY b.version DESC`
  );
}

// How many documents were generated under each version — a version with
// documents behind it can never be tidied away.
function versionUsage() {
  return all(
    `SELECT brand_version AS version, COUNT(*) AS documents
       FROM documents GROUP BY brand_version`
  );
}

/**
 * Save a change as a NEW version. Never an UPDATE in place: documents point at
 * the version they were generated under, so rewriting one would silently
 * restyle invoices that have already gone out.
 *
 * The patch is merged over the CURRENT active config, so the screen can send
 * only what changed.
 */
function saveBrandVersion(patch, userId, { effectiveFrom } = {}) {
  const errors = validate(patch || {});
  if (errors.length) {
    const err = new Error(errors.join('; '));
    err.status = 400;
    throw err;
  }

  const current = loadActiveBrand();
  const next = {
    colors: mergeSection(current.colors, patch.colors),
    type: mergeSection(current.type, patch.type),
    company: mergeSection(current.company, patch.company),
    logo: { ...current.logo, ...(patch.logo || {}) },
    legalFooter: patch.legalFooter ?? current.legalFooter,
    legalFooterInternal: patch.legalFooterInternal ?? current.legalFooterInternal,
  };

  return tx(() => {
    const maxRow = get('SELECT MAX(version) AS v FROM brand_config');
    const version = (maxRow?.v || 0) + 1;
    // Deactivate first: idx_brand_config_active allows only one active row, so
    // the order is not optional.
    run('UPDATE brand_config SET is_active = 0 WHERE is_active = 1');
    run(
      `INSERT INTO brand_config
         (version, effective_from, is_active, logo_full_url, logo_knockout_url, logo_mark_url,
          colors_json, type_json, company_json, legal_footer_text, legal_footer_internal,
          updated_by, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      version,
      effectiveFrom || today(),
      next.logo.full, next.logo.knockout, next.logo.markOnly,
      JSON.stringify(next.colors), JSON.stringify(next.type), JSON.stringify(next.company),
      next.legalFooter, next.legalFooterInternal, userId
    );
    return loadActiveBrand();
  });
}

/**
 * Make an earlier version active again. Also a new row rather than a flag flip
 * on the old one, so the history reads forwards and the restored version gets
 * its own effective_from.
 */
function restoreBrandVersion(version, userId) {
  const row = get('SELECT * FROM brand_config WHERE version = ?', version);
  if (!row) {
    const err = new Error(`Brand version ${version} does not exist`);
    err.status = 404;
    throw err;
  }
  const source = fromRow(row);
  return saveBrandVersion({
    colors: source.colors, type: source.type, company: source.company,
    logo: { full: source.logo.full, knockout: source.logo.knockout, markOnly: source.logo.markOnly },
    legalFooter: source.legalFooter, legalFooterInternal: source.legalFooterInternal,
  }, userId);
}

module.exports = {
  loadActiveBrand, loadBrandVersion, listVersions, versionUsage,
  saveBrandVersion, restoreBrandVersion, EDITABLE, DEFAULTS,
};
