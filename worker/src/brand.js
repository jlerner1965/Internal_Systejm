// Async port of server/src/brand.js for D1. Same merge rules, same fallback.
//
// The static defaults are the generated artifact the Express server uses
// (server/src/brand-defaults.json, from client/src/brand/brand.config.ts) —
// imported rather than copied so the two deployments cannot drift apart.
// The import attribute is required by Node (the smoke test runs this file on
// Node, not workerd); esbuild honours it when wrangler bundles.
import DEFAULTS from '../../server/src/brand-defaults.json' with { type: 'json' };
import { get } from './db.js';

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

export function staticBrand() {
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
    source: 'defaults',
  };
}

export async function loadActiveBrand() {
  let row;
  try {
    row = await get('SELECT * FROM brand_config WHERE is_active = 1');
  } catch {
    return staticBrand(); // table not created yet
  }
  return row ? fromRow(row) : staticBrand();
}

export async function loadBrandVersion(version) {
  if (version == null) return loadActiveBrand();
  let row;
  try {
    row = await get('SELECT * FROM brand_config WHERE version = ?', version);
  } catch {
    return staticBrand();
  }
  return row ? fromRow(row) : staticBrand();
}

export { DEFAULTS };
