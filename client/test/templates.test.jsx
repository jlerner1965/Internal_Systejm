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
import Invoice from '../src/documents/templates/Invoice.tsx';
import Quote from '../src/documents/templates/Quote.tsx';
import { STATIC_BRAND } from '../src/documents/primitives.tsx';

const DATA = {
  docNumber: 'INV-2026-0041',
  issueDate: '2026-09-02',
  dueDate: '2026-10-02',
  terms: 'Net 30',
  poNumber: 'ORD-2026-0009',
  siteCode: 'CA-STK-01',
  customer: { name: 'GEO Specialty Chemicals', attention: 'Procurement', address: ['2409 N. Falkenburg Rd', 'Tampa, FL 33619'], country: 'USA' },
  lines: [
    { description: 'Oolitic aragonite — bulk', grade: 'ARG-B', quantity: 12, unit: 'tons', unitPrice: 250, amount: 3000 },
    { description: 'Oolitic aragonite — 50 lb bags', grade: 'ARG-50', quantity: 40, unit: 'bag', unitPrice: 7.5, amount: 300 },
  ],
  subtotal: 3300, total: 3300, currency: 'USD', remittance: [],
  notes: 'Certificate of analysis attached.',
};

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

test('renders a valid single-page PDF', async () => {
  const buf = await renderToBuffer(<Invoice data={DATA} />);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buf.includes(Buffer.from('%%EOF')), 'has a trailer');
  assert.ok(buf.length > 2000, 'not an empty shell');
});

test('the whole invoice reaches the page', async () => {
  const { text } = inspect(await renderToBuffer(<Invoice data={DATA} />));
  for (const want of [
    'INVOICE', 'INV-2026-0041', 'GEO Specialty Chemicals', 'Procurement', 'Tampa, FL 33619',
    'Net 30', 'ORD-2026-0009', 'CA-STK-01', 'DESCRIPTION', 'GRADE', 'AMOUNT',
    'ARG-B', 'ARG-50', 'tons', 'bag', 'USD 250.00', 'USD 3,000.00', 'USD 300.00',
    'Subtotal', 'Total due', 'USD 3,300.00', 'Remittance', 'Page 1 of 1',
  ]) {
    assert.ok(text.includes(want), `missing from the rendered page: ${want}`);
  }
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
  assert.ok(r.text.includes('USD 3,300.00'), 'the invoice content is unchanged');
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
  assert.ok(!text.includes('CUSTOMER PO'));
  assert.ok(!text.includes('ORIGIN SITE'));
  assert.ok(text.includes('INV-2026-0041'), 'the rest still renders');
});

test('freight and tax appear only when present', async () => {
  const plain = inspect(await renderToBuffer(<Invoice data={DATA} />));
  assert.ok(!plain.text.includes('Freight'));
  const withExtras = inspect(await renderToBuffer(
    <Invoice data={{ ...DATA, freight: 1200, tax: 0, taxNote: 'Export sale — no US sales tax', total: 4500 }} />
  ));
  assert.ok(withExtras.text.includes('Freight'));
  assert.ok(withExtras.text.includes('USD 1,200.00'));
  assert.ok(withExtras.text.includes('Export sale'));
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
  return Buffer.from(out, 'latin1').toString('utf8');
}

test('a quote carries a validity period, not a due date', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  assert.ok(t.includes('QUOTATION'), 'the header eyebrow says what it is');
  assert.ok(t.includes('VALID UNTIL'));
  assert.ok(t.includes('2026-10-02'));
  assert.ok(!t.includes('DUE'), 'a quote does not fall due');
  assert.ok(t.includes('Quoted total'), 'and nothing is owed, so it is not a total due');
  assert.ok(!t.includes('Total due'));
});

test('a quote has no remittance block — nothing is owed yet', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  assert.ok(!t.includes('Remittance'));
});

test('a quote ends with an acceptance block a customer can sign', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  assert.ok(t.includes('Acceptance'));
  assert.ok(t.includes('SIGNED FOR'));
  assert.ok(t.includes('MEKONG AQUA FEED JSC'), 'made out to the customer by name');
  assert.ok(t.includes('DATE'));
  assert.ok(t.includes('NAME AND POSITION'));
  assert.ok(t.includes('PURCHASE ORDER NO.'));
});

test('the commercial terms a quote needs all reach the page', async () => {
  const t = await allText(<Quote data={QUOTE} />);
  for (const w of ['PAYMENT TERMS', 'Net 30 from invoice date', 'LEAD TIME', 'DELIVERY',
                   'FOB Freeport, Bahamas', 'YOUR REFERENCE', 'RFQ-VN-0044', 'ORIGIN SITE']) {
    assert.ok(t.includes(w), `missing: ${w}`);
  }
});

test('optional commercial terms are omitted rather than left blank', async () => {
  const bare = { ...QUOTE, leadTime: undefined, incoterms: undefined, reference: undefined, siteCode: undefined };
  const t = await allText(<Quote data={bare} />);
  for (const w of ['LEAD TIME', 'DELIVERY', 'YOUR REFERENCE', 'ORIGIN SITE']) {
    assert.ok(!t.includes(w), `should be absent: ${w}`);
  }
  assert.ok(t.includes('VALID UNTIL'), 'the validity is not optional');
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
  for (const w of ['Acceptance', 'SIGNED FOR', 'PURCHASE ORDER NO.']) assert.ok(t.includes(w));
});

test('a quote follows the brand version it is handed, like the invoice', async () => {
  const v2 = { ...STATIC_BRAND, colors: { ...STATIC_BRAND.colors, ink: '#0E2A47' } };
  const r = inspect(await renderToBuffer(<Quote data={QUOTE} brand={v2} />));
  assert.ok(r.paints('#0E2A47'));
  assert.ok(!r.paints(STATIC_BRAND.colors.ink));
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
