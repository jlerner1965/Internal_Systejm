// Regenerates the server-side artifacts derived from the delivered document
// system files:
//
//   client/src/brand/brand.config.ts    -> server/src/brand-defaults.json
//   client/src/documents/numbering.ts   -> server/src/doc-numbering.json
//   client/src/documents/tds-format.ts  -> server/src/tds-format.json
//
// client/src/brand/brand.config.ts is the single source of truth for the brand
// (spec §2). It is TypeScript, and it lives in the client because that is where
// the react-pdf templates consume it — but the server needs the same values to
// seed brand_config version 1, and the Worker needs them as its static
// fallback. Rather than transcribing them (which drifts), this script reads the
// config and writes a committed JSON artifact both backends load at runtime.
//
// Runtime never parses TypeScript: only this script does, so the deployed
// server keeps its Node >= 22.5 floor. Node >= 22.18 (type stripping) is
// needed to RUN this script.
//
//   node scripts/make-defaults.js          -> writes the JSON
//   node scripts/make-defaults.js --check  -> exits 1 if it is stale
//
// `npm test` runs --check, so an edit to either source that forgets the
// regenerate fails the build instead of silently shipping stale letterhead or a
// stale prefix table.

const fs = require('node:fs');
const path = require('node:path');

const SRC_DIR = path.join(__dirname, '..', '..', 'client', 'src');
const OUT_DIR = path.join(__dirname, '..', 'src');

const BRAND_OUT = path.join(OUT_DIR, 'brand-defaults.json');
const BRAND_SRC = path.join(SRC_DIR, 'brand', 'brand.config.ts');
const NUM_OUT = path.join(OUT_DIR, 'doc-numbering.json');
const NUM_SRC = path.join(SRC_DIR, 'documents', 'numbering.ts');
const TDS_OUT = path.join(OUT_DIR, 'tds-format.json');
const TDS_SRC = path.join(SRC_DIR, 'documents', 'tds-format.ts');

const load = async (file) => {
  if (!fs.existsSync(file)) throw new Error(`source not found at ${file}`);
  return import(require('node:url').pathToFileURL(file).href);
};

// Node gained TypeScript stripping in 22.18; the server's floor is 22.5. In
// --check mode an older runtime skips rather than fails, so `npm test` stays
// green on a supported-but-older Node. CI runs 22, so the check still bites
// where it matters.
function canReadTypeScript() {
  return !!process.features.typescript;
}

async function buildBrand() {
  const m = await load(BRAND_SRC);
  return {
    _generated: 'server/scripts/make-defaults.js — do not edit by hand',
    _source: 'client/src/brand/brand.config.ts',
    version: m.brandConfig.version,
    effectiveFrom: m.brandConfig.effectiveFrom,
    colors: m.colors,
    type: m.type,
    logo: m.logo,
    wordmarkLockup: m.wordmarkLockup,
    company: m.company,
    legalFooter: m.legalFooter,
    legalFooterInternal: m.legalFooterInternal,
    page: m.page,
  };
}

/**
 * The technical data sheet format, as the artifact the website resources
 * library consumes (spec §5). Emitting it rather than describing it is what
 * makes "byte-for-byte the same document" mechanical instead of aspirational:
 * both renderers read the same sections, units and test methods.
 */
async function buildTdsFormat() {
  const m = await load(TDS_SRC);
  return {
    _generated: 'server/scripts/make-defaults.js — do not edit by hand',
    _source: 'client/src/documents/tds-format.ts',
    _note: 'Shared with the aragocorminerals.com resources library. Format only — it carries no measured values.',
    ...m.TDS_FORMAT,
  };
}

// The prefix table and the site-scoped list belong to the spec (§3.1) and are
// authored in numbering.ts. The server allocates real numbers, so it needs them
// too — generated rather than retyped, for the same reason as the brand values.
async function buildNumbering() {
  const m = await load(NUM_SRC);
  return {
    _generated: 'server/scripts/make-defaults.js — do not edit by hand',
    _source: 'client/src/documents/numbering.ts',
    PREFIX: m.PREFIX,
    SITE_SCOPED: m.SITE_SCOPED,
  };
}

if (process.argv.includes('--check') && !canReadTypeScript()) {
  console.log(
    `brand-defaults.json check skipped — Node ${process.version} cannot read ` +
    'TypeScript (needs >= 22.18). The committed JSON is used as-is.'
  );
  process.exit(0);
}

Promise.all([
  buildBrand().then((data) => ({ out: BRAND_OUT, src: 'client/src/brand/brand.config.ts', data })),
  buildNumbering().then((data) => ({ out: NUM_OUT, src: 'client/src/documents/numbering.ts', data })),
  buildTdsFormat().then((data) => ({ out: TDS_OUT, src: 'client/src/documents/tds-format.ts', data })),
])
  .then((artifacts) => {
    const check = process.argv.includes('--check');
    let stale = false;
    for (const { out, src, data } of artifacts) {
      const text = JSON.stringify(data, null, 2) + '\n';
      const name = path.basename(out);
      if (check) {
        const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
        if (current !== text) {
          console.error(`${name} is stale — ${src} changed. Run:\n  npm run generate --prefix server`);
          stale = true;
        } else {
          console.log(`${name} is up to date with ${path.basename(src)}`);
        }
        continue;
      }
      fs.writeFileSync(out, text);
      console.log(`wrote ${path.relative(process.cwd(), out)}`);
    }
    if (stale) process.exit(1);
  })
  .catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
