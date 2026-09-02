// Regenerates server/src/brand-defaults.json from the brand config.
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
//   node scripts/make-brand-defaults.js          -> writes the JSON
//   node scripts/make-brand-defaults.js --check  -> exits 1 if it is stale
//
// `npm test` runs --check, so a brand.config.ts edit that forgets the
// regenerate fails the build instead of silently shipping stale letterhead.

const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'src', 'brand-defaults.json');
const SRC = path.join(__dirname, '..', '..', 'client', 'src', 'brand', 'brand.config.ts');

// Node gained TypeScript stripping in 22.18; the server's floor is 22.5. In
// --check mode an older runtime skips rather than fails, so `npm test` stays
// green on a supported-but-older Node. CI runs 22, so the check still bites
// where it matters.
function canReadTypeScript() {
  return !!process.features.typescript;
}

async function build() {
  if (!fs.existsSync(SRC)) throw new Error(`brand config not found at ${SRC}`);
  const m = await import(require('node:url').pathToFileURL(SRC).href);
  return {
    _generated: 'server/scripts/make-brand-defaults.js — do not edit by hand',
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

if (process.argv.includes('--check') && !canReadTypeScript()) {
  console.log(
    `brand-defaults.json check skipped — Node ${process.version} cannot read ` +
    'TypeScript (needs >= 22.18). The committed JSON is used as-is.'
  );
  process.exit(0);
}

build()
  .then((next) => {
    const text = JSON.stringify(next, null, 2) + '\n';
    if (process.argv.includes('--check')) {
      const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
      if (current !== text) {
        console.error(
          'brand-defaults.json is stale.\n' +
          'client/src/brand/brand.config.ts changed — run:\n' +
          '  node server/scripts/make-brand-defaults.js'
        );
        process.exit(1);
      }
      console.log('brand-defaults.json is up to date with brand.config.ts');
      return;
    }
    fs.writeFileSync(OUT, text);
    console.log(`wrote ${path.relative(process.cwd(), OUT)} (brand version ${next.version})`);
  })
  .catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
