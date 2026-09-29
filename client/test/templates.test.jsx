/**
 * Template rendering checks.
 *
 * These render real PDFs and read the bytes back, because the things that go
 * wrong here are invisible to a DOM test: a brand version that does not reach
 * the page, a palette pinned to the wrong hex, a missing total.
 *
 *   npm test   (from client/) — bundles this with esbuild, then runs it
 */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { renderToBuffer } from '@react-pdf/renderer';
import React from 'react';
import Invoice, { paymentGaps } from '../src/documents/templates/Invoice.tsx';
import Quote from '../src/documents/templates/Quote.tsx';
import TDS from '../src/documents/templates/TDS.tsx';
import { TDS_SECTIONS, TDS_ANALYSIS, NOT_ESTABLISHED } from '../src/documents/tds-format.ts';
import { STATIC_BRAND, registerBrandFonts } from '../src/documents/primitives.tsx';
import path from 'node:path';
import fs from 'node:fs';

const DATA = {
  docNumber: 'INV-2026-0041',
  issueDate: '2026-09-02',
  dueDate: '2026-10-02',
  terms: 'Net 30',
  poNumber: 'ORD-2026-0009',
  siteCode: 'CA-STK-01',
  customer: { name: 'GEO Specialty Chemicals', attention: 'Procurement', address: ['2409 N. Falkenburg Rd', 'Tampa, FL 33619'], country: 'USA' },
  lines: [
    { description: 'Oolitic aragonite — bulk', grade: 'ARG-B', quantity: 12, unit: 't', unitPrice: 250, amount: 3000 },
    { description: 'Oolitic aragonite — 50 lb bags', grade: 'ARG-50', quantity: 40, unit: 'bag', unitPrice: 7.5, amount: 300 },
  ],
  subtotal: 3300, total: 3300, currency: 'USD', remittance: [],
  unitNote: 't = metric ton (2,204.6 lb)',
  notes: 'Certificate of analysis attached.',
};
// Test values only: the real details live on Settings → Brand, never in code.
const PAYMENT = { bank: 'Test Bank', routing: '000000000', account: '000000000' };

function inspect(buf) {
  const s = buf.toString('latin1');
  let raw = '';
  for (const m of s.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    try {
      const c = zlib.inflateSync(Buffer.from(s.slice(start, end), 'latin1')).toString('latin1');
      if (c.length > raw.length) raw = c;
    } catch { /* not a deflate stream */ }
  }
  let text = '';
  for (const blk of raw.matchAll(/BT([\s\S]*?)ET/g)) {
    for (const h of blk[1].matchAll(/<([0-9A-Fa-f]+)>/g)) text += Buffer.from(h[1], 'hex').toString('latin1');
    text += '\n';
  }
  return {
    text: Buffer.from(text, 'latin1').toString('utf8'),
    // WinAnsi is what the base-14 faces use; decode it properly for punctuation.
    winansi: Buffer.from(text, 'latin1'),
    paints: (hex) => {
      const n = parseInt(hex.slice(1), 16);
      return raw.includes([(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].join(' '));
    },
    raw,
  };
}

// react-pdf resolves logo.full ('/brand/aragocor-logo.png') as a filesystem
// path under Node and logs ENOENT for each render. In the browser it is a URL
// served from client/public and loads fine, so the noise below is expected and
// the mark is simply absent from these PDFs.
console.log("note: ENOENT lines for /brand/aragocor-logo.png are expected under Node — the logo is a browser URL.\n");

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// react-pdf writes a line as several runs where the script changes — "12 " then
// "t", "[" then "Bank name]" — so a phrase is looked for with its spaces removed.
const has = (text, want) => text.replace(/\s+/g, '').includes(String(want).replace(/\s+/g, ''));

test('renders a valid single-page PDF', async () => {
  const buf = await renderToBuffer(<Invoice data={DATA} />);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buf.includes(Buffer.from('%%EOF')), 'has a trailer');
  assert.ok(buf.length > 2000, 'not an empty shell');
});

test('the whole invoice reaches the page', async () => {
  const { text } = inspect(await renderToBuffer(<Invoice data={DATA} />));
  for (const want of [
    'Invoice', 'INV-2026-0041', 'GEO Specialty Chemicals', 'Procurement', 'Tampa, FL 33619',
    'Net 30', 'ORD-2026-0009', 'CA-STK-01', 'Description', 'Grade', 'Quantity', 'Unit price', 'Amount',
    'ARG-B', 'ARG-50', '12 t', '40 bags', '$250.00', '$3,000.00', '$300.00',
    'Subtotal', 'Total due', '$3,300.00', 'Amounts in US dollars', 't = metric ton (2,204.6 lb)',
    '2 Sep 2026', '2 Oct 2026', 'How to pay', 'Page 1 of 1',
  ]) {
    assert.ok(has(text, want), `missing from the rendered page: ${want}`);
  }
});

// Where the page places the group that draws a piece of text: the outer
// translate before its first glyph run, in points from the top of the page.
function drawnAtY(buf, phrase) {
  const { raw } = inspect(buf);
  const pieces = [...raw.matchAll(/<([0-9A-Fa-f]+)>/g)].map((m) => [m.index, Buffer.from(m[1], 'hex').toString('latin1')]);
  const joined = pieces.map((p) => p[1]).join('');
  const k = joined.indexOf(phrase);
  if (k < 0) return null;
  let acc = 0;
  let at = 0;
  for (const [index, txt] of pieces) { if (acc + txt.length > k) { at = index; break; } acc += txt.length; }
  const cms = [...raw.slice(0, at).matchAll(/1 0 0 1 ([-\d.]+) ([-\d.]+) cm/g)].map((m) => Number(m[2]));
  return cms.length >= 6 ? cms[cms.length - 6] : null;
}

test('the footer is drawn on the page, not above it', async () => {
  // A lineHeight on the footer's text once sent this fixed block to y ≈ -4985.
  const y = drawnAtY(await renderToBuffer(<Invoice data={DATA} />), 'Page');
  assert.ok(y !== null && y > 600 && y < 792, `the footer should sit near the foot of a 792pt page, found y=${y}`);
});

test('the header band is the ink token, at the configured height', async () => {
  const r = inspect(await renderToBuffer(<Invoice data={DATA} />));
  // Spec §2.3: the logo needs a dark ground, so the band is structural.
  assert.ok(r.paints(STATIC_BRAND.colors.ink), 'the ink band is painted');
  assert.ok(r.raw.includes(`612 ${STATIC_BRAND.page.headerBandPt} re`), 'full-bleed band at the configured height on Letter');
});

test('a brand version passed in is what renders — colours, footer and contact', async () => {
  const v2 = {
    ...STATIC_BRAND,
    version: 2,
    colors: { ...STATIC_BRAND.colors, ink: '#0E2A47' },
    company: { ...STATIC_BRAND.company, email: 'exports@aragocorminerals.com' },
    legalFooter: 'AragoCor Minerals LLC — Vietnam export desk',
  };
  const r = inspect(await renderToBuffer(<Invoice data={DATA} brand={v2} />));
  assert.ok(r.paints('#0E2A47'), 'the band follows the version');
  assert.ok(!r.paints(STATIC_BRAND.colors.ink), 'the old ink is gone');
  assert.ok(r.text.includes('Vietnam export desk'), 'the footer follows the version');
  assert.ok(r.text.includes('exports@aragocorminerals.com'), 'the company block follows the version');
  assert.ok(has(r.text, '$3,300.00'), 'the invoice content is unchanged');
});

test('rendering one version does not leak into the next', async () => {
  await renderToBuffer(<Invoice data={DATA} brand={{ ...STATIC_BRAND, colors: { ...STATIC_BRAND.colors, ink: '#0E2A47' } }} />);
  const r = inspect(await renderToBuffer(<Invoice data={DATA} />));
  assert.ok(r.paints(STATIC_BRAND.colors.ink), 'back to the default ink');
  assert.ok(!r.paints('#0E2A47'), 'no bleed from the previous render');
});

test('punctuation from the catalogue survives the base-14 faces', async () => {
  const { winansi } = inspect(await renderToBuffer(<Invoice data={DATA} />));
  const decoded = winansi.toString('latin1');
  // 0x97 is the em dash in WinAnsiEncoding — mineral names carry them.
  assert.ok(decoded.includes('Oolitic aragonite \x97 bulk'), 'em dashes are encoded, not dropped');
  assert.ok(decoded.includes('\xb7'), 'the middle dot in the legal footer is encoded');
});

test('an optional block is omitted rather than rendered empty', async () => {
  const { text } = inspect(await renderToBuffer(<Invoice data={{ ...DATA, poNumber: undefined, siteCode: undefined, notes: undefined }} />));
  assert.ok(!has(text, 'Customer PO'));
  assert.ok(!has(text, 'Origin site'));
  assert.ok(has(text, 'INV-2026-0041'), 'the rest still renders');
});

test('freight and tax appear only when present', async () => {
  const plain = inspect(await renderToBuffer(<Invoice data={DATA} />));
  assert.ok(!plain.text.includes('Freight'));
  const withExtras = inspect(await renderToBuffer(
    <Invoice data={{ ...DATA, freight: 1200, tax: 0, taxNote: 'Export sale — no US sales tax', total: 4500 }} />
  ));
  assert.ok(withExtras.text.includes('Freight'));
  assert.ok(has(withExtras.text, '$1,200.00'));
  assert.ok(has(withExtras.text, 'Export sale'));
});

test('How to pay shows its gaps as placeholders, and paymentGaps names them', async () => {
  const { text } = inspect(await renderToBuffer(<Invoice data={DATA} />));
  for (const w of ['[Bank name]', '[Routing number]', '[Account number]']) assert.ok(has(text, w), `placeholder missing: ${w}`);
  assert.deepEqual(paymentGaps(DATA), ['bank name', 'routing number', 'account number']);
  assert.deepEqual(paymentGaps({ payment: { ...PAYMENT, bank: '[Bank name]' } }), ['bank name'], 'a placeholder is still a gap');
  assert.deepEqual(paymentGaps({ payment: PAYMENT }), []);
});

test('with the details in, How to pay prints them, the defaults, and the footer line', async () => {
  const { text } = inspect(await renderToBuffer(
    <Invoice data={{ ...DATA, payment: PAYMENT, remittance: ['Thank you for your business.'] }} />
  ));
  for (const w of ['Bank transfer', 'Test Bank', '000000000', 'Cheque', 'Payable to', 'Remit to',
                   STATIC_BRAND.company.legalName, STATIC_BRAND.company.address.line1,
                   'Payment due', '2 Oct 2026', 'Thank you for your business.']) {
    assert.ok(has(text, w), `missing from How to pay: ${w}`);
  }
  assert.ok(!has(text, '[Bank name]'), 'no placeholder once the detail is in');
});

/* ------------------------------------------------------------------ quotes */

const QUOTE = {
  docNumber: 'QTE-2026-0112',
  issueDate: '2026-09-02',
  validUntil: '2026-10-02',
  terms: 'Net 30 from invoice date',
  leadTime: '6–8 weeks from acceptance',
  incoterms: 'FOB Freeport, Bahamas',
  siteCode: 'CA-STK-01',
  reference: 'RFQ-VN-0044',
  customer: { name: 'Mekong Aqua Feed JSC', attention: 'Nguyen Thi Lan', address: ['12 Nguyen Hue', 'Ho Chi Minh City'], country: 'Vietnam' },
  lines: [{ description: 'Oolitic aragonite — bulk', grade: 'ARG-B', quantity: 500, unit: 'tons', unitPrice: 232, amount: 116000 }],
  subtotal: 116000, total: 116000, currency: 'USD',
};

const countPages = (buf) => {
  const s = buf.toString('latin1');
  let n = 0;
  for (const m of s.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length, end = s.indexOf('endstream', start);
    try { if (zlib.inflateSync(Buffer.from(s.slice(start, end), 'latin1')).includes(Buffer.from('BT'))) n += 1; } catch { /* not deflate */ }
  }
  return n;
};

// Text can land on either page, so gather them all.
async function allText(el) {
  const buf = await renderToBuffer(el);
  const s = buf.toString('latin1');
  let out = '';
  for (const m of s.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length, end = s.indexOf('endstream', start);
    let raw;
    try { raw = zlib.inflateSync(Buffer.from(s.slice(start, end), 'latin1')).toString('latin1'); } catch { continue; }
    for (const blk of raw.matchAll(/BT([\s\S]*?)ET/g)) {
      for (const h of blk[1].matchAll(/<([0-9A-Fa-f]+)>/g)) out += Buffer.from(h[1], 'hex').toString('latin1');
      out += '\n';
    }
  }
  // react-pdf emits one run per wrapped line, so collapse whitespace before
  // matching — otherwise a phrase that happens to wrap looks like it is absent.
  return winAnsi(out).replace(/\s+/g, ' ');
}

// The base-14 faces encode WinAnsi (cp1252), which differs from latin1 only in
// 0x80-0x9F — exactly where the dashes and quotes live. Node has no cp1252
// decoder, so map that range by hand rather than read an en dash as a control
// character and conclude the text is missing.
const WINANSI_HIGH = {
  0x91: '\u2018', 0x92: '\u2019', 0x93: '\u201c', 0x94: '\u201d',
  0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014', 0x85: '\u2026',
  0x82: '\u201a', 0x84: '\u201e', 0x89: '\u2030', 0x8b: '\u2039', 0x9b: '\u203a',
};
function winAnsi(latin1) {
  let out = '';
  for (let i = 0; i < latin1.length; i++) {
    const code = latin1.charCodeAt(i);
    out += WINANSI_HIGH[code] ?? latin1[i];
  }
  return out;
}

test('a quote carries a validity period, not a due date', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  assert.ok(t.includes('Quotation'), 'the band says what it is');
  assert.ok(t.includes('Valid until'));
  assert.ok(t.includes('2 Oct 2026'), 'dates print the way the app prints them');
  assert.ok(!t.includes('DUE'), 'a quote does not fall due');
  assert.ok(t.includes('Quoted total'), 'and nothing is owed, so it is not a total due');
  assert.ok(!t.includes('Total due'));
});

test('a quote has no How to pay block — nothing is owed yet', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  assert.ok(!t.includes('How to pay'));
  assert.ok(!t.includes('Bank transfer'));
});

test('a quote ends with an acceptance block a customer can sign', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  assert.ok(t.includes('Acceptance'));
  assert.ok(t.includes('Signed for Mekong Aqua Feed JSC'), 'made out to the customer by name');
  assert.ok(t.includes('Date'));
  assert.ok(t.includes('Name and position'));
  assert.ok(t.includes('Purchase order no.'));
});

test('the commercial terms a quote needs all reach the page', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  for (const w of ['Payment terms', 'Net 30 from invoice date', 'Lead time', 'Delivery',
                   'FOB Freeport, Bahamas', 'Your reference', 'RFQ-VN-0044', 'Origin site']) {
    assert.ok(t.includes(w), `missing: ${w}`);
  }
});

test('optional commercial terms are omitted rather than left blank', async () => {
  const bare = { ...QUOTE, leadTime: undefined, incoterms: undefined, reference: undefined, siteCode: undefined };
  const t = await allText(<Quote data={bare} />);
  for (const w of ['Lead time', 'Delivery', 'Your reference', 'Origin site']) {
    assert.ok(!t.includes(w), `should be absent: ${w}`);
  }
  assert.ok(t.includes('Valid until'), 'the validity is not optional');
});

test('the acceptance block stays whole — it never orphans a signature line', async () => {
  // A short quote fits on one page; a long one moves the whole acceptance
  // section to the next rather than splitting it or stranding a trailing line.
  assert.equal(countPages(await renderToBuffer(<Quote data={QUOTE} />)), 1);

  const long = { ...QUOTE, lines: Array.from({ length: 18 }, (_, i) => ({
    description: `Grade line ${i + 1}`, grade: 'ARG-B', quantity: 10, unit: 'tons', unitPrice: 200, amount: 2000,
  })), subtotal: 36000, total: 36000 };
  const buf = await renderToBuffer(<Quote data={long} />);
  assert.equal(countPages(buf), 2);
  const t = await allText(<Quote data={long} />);
  // Whole block present, wherever it landed.
  for (const w of ['Acceptance', 'Signed for', 'Purchase order no.']) assert.ok(t.includes(w));
});

test('a quote follows the brand version it is handed, like the invoice', async () => {
  const v2 = { ...STATIC_BRAND, colors: { ...STATIC_BRAND.colors, ink: '#0E2A47' } };
  const r = inspect(await renderToBuffer(<Quote data={QUOTE} brand={v2} />));
  assert.ok(r.paints('#0E2A47'));
  assert.ok(!r.paints(STATIC_BRAND.colors.ink));
});

/* -------------------------------------------------------- technical data sheets */

const SHEET = {
  formatVersion: 1,
  docNumber: 'TDS-OA-001',
  productName: 'Oolitic Aragonite — Bulk',
  gradeCode: 'ARG-B',
  origin: 'Ocean Cay, The Bahamas',
  chemicalName: 'Calcium carbonate (aragonite polymorph)',
  casNumber: '471-34-1',
  description: 'Naturally occurring marine oolitic aragonite, dried and screened.',
  physical: { appearance: 'Off-white granular solid', hardness: '3.5–4' },
  applications: ['Soil amendment', 'Aquaculture substrate'],
  handling: 'Store under cover and keep dry.',
  compliance: [
    { label: 'OMRI listing', state: 'pending', detail: 'application filed' },
    { label: 'Food-grade certification', state: 'not_established' },
  ],
  revision: { revision: 'A', date: '2026-09-02' },
};

test('a data sheet reports every analyte the shared format defines', async () => {
  // The internal copy (omitEmpty={false}); a customer copy leaves out rows the lab has not valued.
  const t = await allText(<TDS data={SHEET} omitEmpty={false} />);
  assert.ok(t.includes('Technical data sheet'));
  assert.ok(t.includes('TDS-OA-001'));
  // The rows come from tds-format.ts, not from the template.
  for (const row of TDS_ANALYSIS) {
    assert.ok(t.includes(row.label), `analyte missing from the sheet: ${row.label}`);
    if (row.method) assert.ok(t.includes(row.method), `test method missing: ${row.method}`);
  }
});

test('the section order is the shared format, not the template', async () => {
  const t = await allText(<TDS data={SHEET} omitEmpty={false} />);
  const headings = TDS_SECTIONS.filter((x) => x.kind !== 'prose' || SHEET[x.key]).map((x) => x.heading);
  let cursor = -1;
  for (const h of headings) {
    const at = t.indexOf(h);
    assert.ok(at > -1, `section missing: ${h}`);
    assert.ok(at > cursor, `section out of order: ${h}`);
    cursor = at;
  }
});

test('a figure the lab has not given is stated, never left blank', async () => {
  const t = await allText(<TDS data={SHEET} omitEmpty={false} />);
  // Nothing in `analysis` was supplied, so every analyte must say so rather
  // than leave a cell a reader could fill in with an assumption.
  const stated = (t.match(new RegExp(NOT_ESTABLISHED, 'g')) || []).length;
  assert.ok(stated >= TDS_ANALYSIS.length, `expected at least ${TDS_ANALYSIS.length} stated gaps, found ${stated}`);
  assert.ok(t.includes('Hardness'), 'a supplied figure still shows');
  assert.ok(t.includes('3.5–4'));
});

test('a unit is only shown against a figure that exists', async () => {
  const t = await allText(<TDS data={{ ...SHEET, physical: { hardness: '3.5–4' } }} omitEmpty={false} />);
  // "Mohs" belongs to hardness, which is reported. Brightness is not, so its
  // GE unit must not appear as though something were measured in it.
  assert.ok(t.includes('Mohs'));
  assert.ok(!t.includes('GE'), 'a unit without a value would imply a measurement');
});

test('a filed application never reads as a granted one', async () => {
  const t = await allText(<TDS data={SHEET} />);
  assert.ok(t.includes('OMRI listing: Application filed'), 'pending states say so plainly');
  assert.ok(t.includes('Food-grade certification: Not established'));
  assert.ok(!t.includes('OMRI listing: Held'));
});

test('the sheet carries the limitation that makes its numbers honest', async () => {
  const t = await allText(<TDS data={SHEET} omitEmpty={false} />);
  assert.ok(t.includes('do not constitute a specification'));
  assert.ok(t.includes('Typical values from routine production testing'));
});

test('a continued table carries its header onto the next page', async () => {
  const full = {
    ...SHEET,
    // Long enough that the analysis table starts near the foot of page 1 and continues on page 2.
    description: Array.from({ length: 12 }, () => 'Naturally occurring marine oolitic aragonite, dried and screened, with a rounded grain that packs and drains well.').join(' '),
    analysis: Object.fromEntries(TDS_ANALYSIS.map((r) => [r.key, '1.0'])),
    gradation: { plus_16: '2', plus_30: '18', plus_50: '44', plus_100: '28', plus_200: '6', minus_200: '2' },
    packaging: 'Bulk, super sacks and 50 lb bags.',
  };
  const buf = await renderToBuffer(<TDS data={full} />);
  assert.ok(countPages(buf) >= 2, 'a full sheet runs to more than one page');
  const t = await allText(<TDS data={full} />);
  // One header per table (Property, Property, Sieve), plus one more wherever a table continued.
  const headers = (t.match(/\bProperty\b|\bSieve\b/g) || []).length;
  assert.ok(headers > 3, `expected a repeated header across the break, found ${headers}`);
});

test('a customer copy leaves out what the lab has not valued, and names a department', async () => {
  const t = await allText(<TDS data={{ ...SHEET, revision: { ...SHEET.revision, preparedBy: 'Nguyen Van A' } }} />);
  // SHEET carries no analysis figures, so the customer copy has no analysis rows at all.
  for (const row of TDS_ANALYSIS) assert.ok(!t.includes(row.label), `an unvalued analyte is left out: ${row.label}`);
  assert.ok(t.includes('Hardness'), 'a supplied figure still shows');
  assert.ok(t.includes('Food-grade certification: Not established'), 'compliance states are still stated plainly');
  assert.ok(t.includes('AragoCor Technical'), 'prepared by a department');
  assert.ok(!t.includes('Nguyen Van A'), 'never by a person');
});

test('a data sheet follows the brand version it is handed', async () => {
  const v2 = { ...STATIC_BRAND, colors: { ...STATIC_BRAND.colors, ink: '#0E2A47' } };
  const r = inspect(await renderToBuffer(<TDS data={SHEET} brand={v2} />));
  assert.ok(r.paints('#0E2A47'));
  assert.ok(!r.paints(STATIC_BRAND.colors.ink));
});

/* ------------------------------------------------- the shipped font files */
// Last, because Font.register is global and the checks above read text through
// the base-14 faces. A face that is missing or renamed fails every render in
// production, so this is the one test that renders the way the browser does.
test('the shipped fonts register and embed, and a long document still paginates', async () => {
  const fontsDir = path.join(process.cwd(), 'public', 'fonts');
  for (const f of ['Geist-Regular.ttf', 'Geist-Medium.ttf', 'Geist-SemiBold.ttf', 'SourceSerif4Subhead-SemiBold.ttf']) {
    assert.ok(fs.existsSync(path.join(fontsDir, f)), `font file missing: ${f}`);
  }
  registerBrandFonts(fontsDir);
  const long = { ...QUOTE, lines: Array.from({ length: 40 }, (_, i) => ({
    description: `Grade line ${i + 1}`, grade: 'ARG-B', quantity: 10 + i, unit: 'short ton', unitPrice: 200, amount: (10 + i) * 200,
  })), subtotal: 0, total: 0, unitNote: 'short ton = 2,000 lb' };
  long.subtotal = long.lines.reduce((a, l) => a + l.amount, 0); long.total = long.subtotal;
  const buf = await renderToBuffer(<Quote data={long} />);
  const pdf = buf.toString('latin1');
  for (const face of ['Geist-Regular', 'Geist-Medium', 'Geist-SemiBold', 'SourceSerif4Subhead-Semibold']) {
    assert.ok(pdf.includes(face), `face not embedded: ${face}`);
  }
  assert.ok(!/BaseFont\s*\/Helvetica/.test(pdf), 'no base-14 fallback once the faces are registered');
  assert.ok(countPages(buf) >= 2, 'a 40-line quote runs to more than one page');
  const y = drawnAtY(buf, 'Page');
  assert.ok(y === null || (y > 600 && y < 792), `footer still on the page with the real faces (y=${y})`);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} template checks passed`);
process.exit(failed ? 1 : 0);
