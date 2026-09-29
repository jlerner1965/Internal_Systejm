// Async port of server/src/brand.js for D1. Same merge rules, same fallback.
//
// The static defaults are the generated artifact the Express server uses
// (server/src/brand-defaults.json, from client/src/brand/brand.config.ts) —
// imported rather than copied so the two deployments cannot drift apart.
// The import attribute is required by Node (the smoke test runs this file on
// Node, not workerd); esbuild honours it when wrangler bundles.
import DEFAULTS from '../../server/src/brand-defaults.json' with { type: 'json' };
import { get, all, run, batch } from './db.js';
import { ApiError } from './services.js';
import { today } from './validate.js';
import { UNITS, unitFor } from './units.js';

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

// "How to pay" on invoices (WP-11). Empty until finance fills it in on
// Settings → Brand: never a real value in code or tests. terms is the payment
// terms a new quote offers; taxNote and invoiceFooter print on the invoice
// when set; chequePayee and remitTo fall back to the legal name and address.
export const PAYMENT_FIELDS = ['bank', 'routing', 'account', 'chequePayee', 'remitTo', 'terms', 'taxNote', 'invoiceFooter'];
const EMPTY_PAYMENT = Object.fromEntries(PAYMENT_FIELDS.map((k) => [k, '']));
function paymentFrom(json) {
  const stored = parse(json, null) || {};
  const out = { ...EMPTY_PAYMENT };
  for (const k of PAYMENT_FIELDS) if (stored[k] != null) out[k] = String(stored[k]);
  return out;
}

/**
 * What stops an invoice document being issued: the bank details "How to pay"
 * needs, missing or still a bracketed placeholder. The same three the
 * template's paymentGaps() checks, so the screen and the server agree.
 */
export function paymentGaps(payment) {
  const gap = (v) => !v || !String(v).trim() || /^\[.*\]$/.test(String(v).trim());
  return [
    gap(payment?.bank) && 'bank name',
    gap(payment?.routing) && 'routing number',
    gap(payment?.account) && 'account number',
  ].filter(Boolean);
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
    payment: paymentFrom(row.payment_json),
    units: unitFor(row.sales_unit),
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
    payment: { ...EMPTY_PAYMENT },
    units: unitFor('metric'),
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

/* ------------------------------------------------------------- versioning */

// Page geometry and the logo size cap are deliberately not editable: the 1.2in
// raster cap is a property of the asset (spec §2.3), and margins are a layout
// decision. Both keep coming from the static defaults.
export const EDITABLE = ['colors', 'type', 'company', 'legalFooter', 'legalFooterInternal', 'logo', 'payment', 'units'];

const HEX = /^#[0-9a-fA-F]{6}$/;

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
        errors.push(`type.${role}.fallback cannot be empty — it is what renders when the face is missing`);
      }
    }
  }
  if ('legalFooter' in patch && !String(patch.legalFooter || '').trim()) {
    errors.push('The legal footer cannot be empty');
  }
  if (patch.payment) {
    if (typeof patch.payment !== 'object' || Array.isArray(patch.payment)) errors.push('payment must be an object of field: text');
    else for (const [k, v] of Object.entries(patch.payment)) {
      if (!PAYMENT_FIELDS.includes(k)) errors.push(`"${k}" is not a payment field`);
      else if (v != null && typeof v !== 'string') errors.push(`payment.${k} must be text`);
    }
  }
  if (patch.units) {
    if (typeof patch.units !== 'object' || Array.isArray(patch.units)) errors.push('units must be an object');
    else {
      for (const k of Object.keys(patch.units)) if (k !== 'sales') errors.push(`"${k}" is not a unit setting`);
      if ('sales' in patch.units && !(patch.units.sales in UNITS)) errors.push('We sell by the metric ton or the short ton');
    }
  }
  for (const k of Object.keys(patch)) {
    if (!EDITABLE.includes(k)) errors.push(`"${k}" is not editable from the Brand screen`);
  }
  return errors;
}

export function listVersions() {
  return all(
    `SELECT b.version, b.effective_from, b.is_active, b.updated_at, u.full_name AS updated_by_name
       FROM brand_config b LEFT JOIN users u ON u.id = b.updated_by
      ORDER BY b.version DESC`
  );
}

export function versionUsage() {
  return all('SELECT brand_version AS version, COUNT(*) AS documents FROM documents GROUP BY brand_version');
}

/**
 * Save a change as a NEW version. Never an UPDATE in place: documents point at
 * the version they were generated under.
 *
 * D1 has no interactive transactions, so the deactivate and the insert go in
 * one batch — and in that order, because idx_brand_config_active allows only
 * one active row.
 */
export async function saveBrandVersion(patch, userId, { effectiveFrom } = {}) {
  const errors = validate(patch || {});
  if (errors.length) throw new ApiError(400, errors.join('; '));

  const current = await loadActiveBrand();
  const next = {
    colors: mergeSection(current.colors, patch.colors),
    type: mergeSection(current.type, patch.type),
    company: mergeSection(current.company, patch.company),
    logo: { ...current.logo, ...(patch.logo || {}) },
    legalFooter: patch.legalFooter ?? current.legalFooter,
    legalFooterInternal: patch.legalFooterInternal ?? current.legalFooterInternal,
    payment: { ...current.payment, ...Object.fromEntries(Object.entries(patch.payment || {}).map(([k, v]) => [k, String(v ?? '').trim()])) },
    units: unitFor(patch.units?.sales ?? current.units.sales),
  };

  const maxRow = await get('SELECT MAX(version) AS v FROM brand_config');
  const version = (maxRow?.v || 0) + 1;
  await batch([
    { sql: 'UPDATE brand_config SET is_active = 0 WHERE is_active = 1', params: [] },
    {
      sql: `INSERT INTO brand_config
              (version, effective_from, is_active, logo_full_url, logo_knockout_url, logo_mark_url,
               colors_json, type_json, company_json, legal_footer_text, legal_footer_internal,
               payment_json, sales_unit, updated_by, updated_at)
            VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      params: [
        version, effectiveFrom || today(),
        next.logo.full, next.logo.knockout, next.logo.markOnly,
        JSON.stringify(next.colors), JSON.stringify(next.type), JSON.stringify(next.company),
        next.legalFooter, next.legalFooterInternal,
        JSON.stringify(next.payment), next.units.sales, userId,
      ],
    },
  ]);
  return loadActiveBrand();
}

/** Make an earlier version active again — as a new row, so history reads forwards. */
export async function restoreBrandVersion(version, userId) {
  const row = await get('SELECT * FROM brand_config WHERE version = ?', version);
  if (!row) throw new ApiError(404, `Brand version ${version} does not exist`);
  const source = fromRow(row);
  // A version saved before the bank details were entered has none; bringing
  // its colours back must not blank "How to pay" and stop invoices issuing,
  // so the active details stay unless the restored version has its own.
  const current = await loadActiveBrand();
  return saveBrandVersion({
    colors: source.colors, type: source.type, company: source.company,
    logo: { full: source.logo.full, knockout: source.logo.knockout, markOnly: source.logo.markOnly },
    legalFooter: source.legalFooter, legalFooterInternal: source.legalFooterInternal,
    payment: paymentGaps(source.payment).length ? current.payment : source.payment,
    units: { sales: source.units.sales },
  }, userId);
}

/** The unit the business sells by (units.js), from the active brand. */
export async function salesUnit() {
  return (await loadActiveBrand()).units;
}

export { DEFAULTS };
