// The spreadsheet reader and the import's column matching and value reading
// (client/src/components/sheet.js, importKinds.js). Plain Node: no browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, parseXlsx, readSheet } from '../src/components/sheet.js';
import {
  parseMoney, parseDate, matchCategory, matchSource, matchStage, matchSite, matchPerson,
  guessColumns, readRows, templateCsv, IMPORT_KINDS,
} from '../src/components/importKinds.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(here, 'fixtures', name));
const asFile = (name, bytes) => ({
  name, size: bytes.length,
  text: async () => new TextDecoder().decode(bytes),
  arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
});
let passed = 0;
const check = async (what, fn) => { await fn(); passed += 1; console.log(`ok   ${what}`); };

await check('CSV: quotes, doubled quotes, line breaks in a cell, CRLF, a BOM', () => {
  const rows = parseCsv('﻿Name,Note\r\n"Acme, Inc.","said ""hi""\nthen left"\r\nBeta,\r\n');
  assert.deepEqual(rows, [['Name', 'Note'], ['Acme, Inc.', 'said "hi"\nthen left'], ['Beta', '']]);
});

await check('CSV: semicolons and tabs are found as the separator', () => {
  assert.deepEqual(parseCsv('a;b;c\n1;2,5;3'), [['a', 'b', 'c'], ['1', '2,5', '3']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
});

await check('XLSX: the first sheet with anything, dates as dates, rich text, booleans, gaps kept', async () => {
  const { sheet, rows } = await parseXlsx(fixture('spend.xlsx'));
  assert.equal(sheet, 'Spend');
  assert.equal(rows[0][0], 'Spend log 2026');
  assert.deepEqual(rows[2], ['Date', 'Vendor', 'Category', 'Amount ($)', 'Memo', 'Site', 'Bought outright']);
  assert.deepEqual(rows[3], ['2026-09-03', 'Harbor Freight', 'equipment', '1234.5', 'Pallet jack', 'CA-STK-01', 'yes']);
  assert.equal(rows[4][1], 'Acme & Sons "Supply"');
  assert.equal(rows[6][0], '2026-09-20', 'a date and time is its date');
  assert.equal(rows[6][1], 'Delta Air', 'rich text reads as one');
  assert.equal(rows[7][0], '46000', 'a number with no date format stays a number');
  assert.equal(rows[7][4], 'TRUE');
});

await check('XLSX: a workbook dated from 1904 (older Mac Excel)', async () => {
  const { rows } = await parseXlsx(fixture('mac1904.xlsx'));
  assert.deepEqual(rows[1], ['2026-01-01', '5']);
});

await check('readSheet: the header under a title line, blank rows dropped, row numbers as in the file', async () => {
  const read = await readSheet(asFile('Spend.XLSX', fixture('spend.xlsx')));
  assert.equal(read.header[0], 'Date');
  assert.equal(read.rows.length, 4);
  assert.deepEqual(read.lines, [4, 5, 7, 8]);
  const csv = await readSheet(asFile('x.csv', new TextEncoder().encode('Company,Email\n\nAcme,a@b.co\n')));
  assert.deepEqual([csv.header, csv.rows, csv.lines], [['Company', 'Email'], [['Acme', 'a@b.co']], [3]]);
  await assert.rejects(readSheet(asFile('old.xls', new Uint8Array(4))), /old Excel format/);
  await assert.rejects(readSheet(asFile('notes.pdf', new Uint8Array(4))), /Excel \(\.xlsx\) or CSV/);
  await assert.rejects(readSheet(asFile('bad.xlsx', new TextEncoder().encode('not a zip'))), /not an Excel/);
  await assert.rejects(readSheet(asFile('e.csv', new TextEncoder().encode('\n\n'))), /empty/);
});

await check('money: symbols, thousands, brackets for minus, European commas', () => {
  const cases = { '$1,234.50': 1234.5, '1234.5': 1234.5, '(250.00)': -250, 'USD 90': 90, '1.234,50': 1234.5, '12,5': 12.5, '-7': -7, '1.5E+3': 1500, '': NaN, 'abc': NaN, '12 apples': NaN };
  for (const [s, n] of Object.entries(cases)) assert.ok(Object.is(parseMoney(s), n) || parseMoney(s) === n, `${s} → ${parseMoney(s)}`);
});

await check('dates: the ways people write them; impossible ones refused', () => {
  const cases = {
    '2026-09-30': '2026-09-30', '2026/9/3': '2026-09-03', '9/30/2026': '2026-09-30', '9/3/26': '2026-09-03',
    '30/9/2026': '2026-09-30', '30-Sep-2026': '2026-09-30', 'Sep 30, 2026': '2026-09-30', 'September 3rd 2026': '2026-09-03',
    '2026-09-30T10:00:00Z': '2026-09-30', '9/30/2026 14:05': '2026-09-30', '46295': '2026-09-30',
    '2026-02-30': null, '13/13/2026': null, 'soon': null, '': null,
  };
  for (const [s, d] of Object.entries(cases)) assert.equal(parseDate(s), d, s);
});

await check('categories, sources and stages from the words people use', () => {
  assert.equal(matchCategory('FOB & Freight'), 'FOB & Freight');
  assert.equal(matchCategory('shipping'), 'FOB & Freight');
  assert.equal(matchCategory('T&E'), 'Travel & Entertainment');
  assert.equal(matchCategory('Travel - flights'), 'Travel & Entertainment');
  assert.equal(matchCategory('Advertising'), 'Marketing');
  assert.equal(matchCategory('misc'), 'Other Operating');
  assert.equal(matchCategory('Snacks'), null);
  assert.equal(matchSource('Google Ads'), 'ads');
  assert.equal(matchSource('Trade show 2025'), 'trade_show');
  assert.equal(matchSource(''), '');
  assert.equal(matchSource('Billboard'), 'other');
  assert.equal(matchStage('Client'), 'customer');
  assert.equal(matchStage(''), '');
  assert.equal(matchStage('Frozen'), null);
});

await check('sites and people, by code, name or first name', () => {
  const sites = [{ code: 'CA-STK-01', name: 'Stockton' }, { code: 'TX-HOU-01', name: 'Houston Processing' }];
  assert.equal(matchSite('tx-hou-01', sites), 'TX-HOU-01');
  assert.equal(matchSite('Houston processing', sites), 'TX-HOU-01');
  assert.equal(matchSite('', sites, 'TX-HOU-01'), 'TX-HOU-01');
  assert.equal(matchSite('', sites), 'CA-STK-01');
  assert.equal(matchSite('Paris', sites), null);
  assert.equal(matchSite('houston', sites), 'TX-HOU-01', 'part of a name, when only one site has it');
  assert.equal(matchSite('Proc', [...sites, { code: 'CA-PRC-01', name: 'Processing West' }]), null, 'too short to guess from');
  const people = [{ id: 1, full_name: 'Shane Carter' }, { id: 2, full_name: 'Andrew Lim' }, { id: 3, full_name: 'Andrew Park' }];
  assert.deepEqual(matchPerson('shane carter', people), { id: 1 });
  assert.deepEqual(matchPerson('Shane', people), { id: 1 });
  assert.equal(matchPerson('Andrew', people).id, null, 'two Andrews: nobody guessed');
  assert.ok(matchPerson('Andrew', people).note);
  assert.deepEqual(matchPerson('', people), { id: null });
});

await check('columns are matched by name; each column once; the template reads back whole', () => {
  assert.deepEqual(guessColumns('expenses', ['Date', 'Vendor', 'Category', 'Amount ($)', 'Memo', 'Site', 'Bought outright']),
    { date: 0, vendor: 1, category: 2, amount: 3, purpose: 4, site_code: 5, is_capital: 6 });
  assert.deepEqual(guessColumns('customers', ['Contact Name', 'Business Name', 'E-mail', 'Lead Source']),
    { contact_name: 0, name: 1, email: 2, source: 3 });
  for (const kind of Object.keys(IMPORT_KINDS)) {
    const header = parseCsv(templateCsv(kind))[0];
    const map = guessColumns(kind, header);
    assert.deepEqual(Object.keys(map).sort(), IMPORT_KINDS[kind].fields.map((f) => f.key).sort(), `${kind} template`);
    assert.equal(new Set(Object.values(map)).size, header.length);
  }
});

await check('rows: values as the forms send them, the reason a row cannot go, a word where one helps', async () => {
  const read = await readSheet(asFile('spend.xlsx', fixture('spend.xlsx')));
  const ctx = { sites: [{ code: 'CA-STK-01', name: 'Stockton' }], people: [], site: 'CA-STK-01', rowNumber: (i) => read.lines[i] };
  const rows = readRows('expenses', read.rows, guessColumns('expenses', read.header), ctx);
  assert.deepEqual(rows[0].values, { date: '2026-09-03', vendor: 'Harbor Freight', category: 'Equipment', amount: 1234.5, purpose: 'Pallet jack', site_code: 'CA-STK-01', receipt_ref: '', is_capital: true });
  assert.equal(rows[0].error, null);
  assert.deepEqual([rows[1].values.category, rows[1].values.site_code, rows[1].values.is_capital], ['Processing Supplies', 'CA-STK-01', false]);
  assert.equal(rows[2].values.site_code, 'CA-STK-01', 'a site by its name');
  assert.equal(rows[2].values.amount, 412.08);
  assert.equal(rows[3].line, 8);
  assert.equal(rows[3].error, 'No category');
  assert.deepEqual(rows[3].raw, { category: '', amount: '(25.00)' }, 'what could not be read is kept to show (a refund is not spend)');

  const people = [{ id: 7, full_name: 'Shane Carter' }];
  const companies = readRows('customers', [['Acme', 'shane', 'Client'], ['acme ', '', ''], ['', 'x', ''], ['Beta', 'Zed', 'Frozen']],
    { name: 0, owner_id: 1, stage: 2 }, { sites: [], people, rowNumber: (i) => i + 2 });
  assert.deepEqual([companies[0].values.owner_id, companies[0].values.stage, companies[0].error], [7, 'customer', null]);
  assert.match(companies[1].error, /more than once.*row 2/, 'the same company twice');
  assert.equal(companies[2].error, 'No company name');
  assert.equal(companies[3].error, null);
  assert.deepEqual(companies[3].notes.length, 2, 'an unknown owner and stage are words, not reasons to drop the row');

  const budgets = readRows('budgets', [['Marketing', '1,200'], ['marketing', '5'], ['Travel', ''], ['Snacks', '5']],
    { category: 0, amount: 1 }, { sites: [{ code: 'CA-STK-01', name: 'Stockton' }], people: [], site: 'CA-STK-01', rowNumber: (i) => i + 2 });
  assert.deepEqual(budgets.map((b) => b.error && b.error.split(' ').slice(0, 3).join(' ')), [null, 'Marketing is in', 'No amount', '“Snacks” is not']);
  assert.deepEqual(budgets[0].values, { category: 'Marketing', amount: 1200, site_code: 'CA-STK-01' });
  const unmapped = readRows('budgets', [['Marketing']], { category: 0 }, { sites: [], people: [], site: 'CA-STK-01', rowNumber: () => 2 });
  assert.equal(unmapped[0].error, 'No column for Amount a month');
});

console.log(`\n${passed}/${passed} import checks passed`);
