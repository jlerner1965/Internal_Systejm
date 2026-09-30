// The spreadsheet reader and the import's column matching, value matching and
// reading (client/src/components/sheet.js, importKinds.js). Plain Node: no browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, parseCsvRows, parseXlsx, readSheet, decodeText, MAX_ROWS } from '../src/components/sheet.js';
import {
  parseMoney, parseDate, dateOrderOf, matchCategory, matchSource, matchStage, matchSite, matchPerson,
  guessColumns, monthColumns, valuesToMatch, startingChoices, readRows, templateCsv, IMPORT_KINDS, LEAVE_OUT,
} from '../src/components/importKinds.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(here, 'fixtures', name));
const asFile = (name, bytes) => ({
  name, size: bytes.length,
  arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
});
const text = (s) => new TextEncoder().encode(s);
let passed = 0;
const check = async (what, fn) => { await fn(); passed += 1; console.log(`ok   ${what}`); };
const SITES = [{ code: 'CA-STK-01', name: 'Stockton Processing Facility' }, { code: 'TX-HOU-01', name: 'Houston Processing' }];
const ctxFor = (extra = {}) => ({ sites: SITES, people: [], site: 'CA-STK-01', dateOrder: 'mdy', choices: {}, rowNumber: (i) => i + 2, ...extra });

await check('CSV: quotes, doubled quotes, line breaks in a cell, CRLF, a BOM, a space before a quote', () => {
  const rows = parseCsv('﻿Name,Note\r\n"Acme, Inc.","said ""hi""\nthen left"\r\nBeta, "x, y"\r\n');
  assert.deepEqual(rows, [['Name', 'Note'], ['Acme, Inc.', 'said "hi"\nthen left'], ['Beta', 'x, y']]);
});

await check('CSV: semicolons and tabs are found as the separator', () => {
  assert.deepEqual(parseCsv('a;b;c\n1;2,5;3'), [['a', 'b', 'c'], ['1', '2,5', '3']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
});

await check('CSV text: Windows-1252 from Excel on Windows, UTF-16 with its mark, UTF-8', () => {
  const cp1252 = Uint8Array.from([...'Company\r\nNestl', 0xe9, ...' Purina', 0x92, 's\r\n'].flatMap((c) => (typeof c === 'number' ? [c] : [...c].map((ch) => ch.charCodeAt(0)))));
  assert.equal(decodeText(cp1252), 'Company\r\nNestlé Purina’s\r\n');
  const utf16 = new Uint8Array([0xff, 0xfe, ...[...'Café'].flatMap((ch) => [ch.charCodeAt(0), 0])]);
  assert.equal(decodeText(utf16), 'Café');
  assert.equal(decodeText(text('Crème brûlée')), 'Crème brûlée');
});

await check('XLSX: the first sheet with anything, dates as dates, rich text, booleans, gaps kept', async () => {
  const { sheet, rows, numbers } = await parseXlsx(fixture('spend.xlsx'));
  assert.equal(sheet, 'Spend');
  assert.deepEqual(numbers, [1, 3, 4, 5, 7, 8], 'rows with something in them, with their numbers');
  assert.equal(rows[0][0], 'Spend log 2026');
  assert.deepEqual(rows[1], ['Date', 'Vendor', 'Category', 'Amount ($)', 'Memo', 'Site', 'Bought outright']);
  assert.deepEqual(rows[2], ['2026-09-03', 'Harbor Freight', 'equipment', '1234.5', 'Pallet jack', 'CA-STK-01', 'yes']);
  assert.equal(rows[3][1], 'Acme & Sons "Supply"');
  assert.equal(rows[4][0], '2026-09-20', 'a date and time is its date');
  assert.equal(rows[4][1], 'Delta Air', 'rich text reads as one');
  assert.equal(rows[5][0], '46000', 'a number with no date format stays a number');
  assert.equal(rows[5][4], 'TRUE');
});

await check('XLSX: a workbook dated from 1904 (older Mac Excel)', async () => {
  const { rows } = await parseXlsx(fixture('mac1904.xlsx'));
  assert.deepEqual(rows[1], ['2026-01-01', '5']);
});

await check('XLSX: shared strings with an empty one, an empty row written <row/>, prefixed tags, a hidden sheet, the sheet Excel opens on', async () => {
  const got = await parseXlsx(fixture('crafted.xlsx'));
  assert.equal(got.sheet, 'Spend', 'the active sheet, not the hidden one before it');
  assert.deepEqual(got.sheets, ['Notes', 'Spend'], 'hidden sheets are not offered');
  assert.deepEqual([got.rows, got.numbers], [[['Company', 'Email'], ['Acme Farms', 'a@b.co'], ['Nestlé & Co', '']], [1, 3, 4]], 'row numbers kept; an empty shared string shifts nothing');
  const read = await readSheet(asFile('crafted.xlsx', fixture('crafted.xlsx')));
  assert.deepEqual([read.header, read.lines], [['Company', 'Email'], [3, 4]]);
  const notes = await readSheet(asFile('crafted.xlsx', fixture('crafted.xlsx')), 'Notes');
  assert.deepEqual([notes.sheet, notes.header, notes.rows], ['Notes', ['Note A', 'Note B'], [['1', '2']]], 'another sheet, chosen');
});

await check('readSheet: the header under a title line, blank rows dropped, row numbers as in the file, what it cannot read', async () => {
  const read = await readSheet(asFile('Spend.XLSX', fixture('spend.xlsx')));
  assert.equal(read.header[0], 'Date');
  assert.equal(read.rows.length, 4);
  assert.deepEqual(read.lines, [4, 5, 7, 8]);
  assert.equal(read.more, false);
  const csv = await readSheet(asFile('x.csv', text('Company,Email\n\nAcme,a@b.co\n')));
  assert.deepEqual([csv.header, csv.rows, csv.lines], [['Company', 'Email'], [['Acme', 'a@b.co']], [3]]);
  await assert.rejects(readSheet(asFile('old.xls', new Uint8Array(4))), /old Excel format/);
  await assert.rejects(readSheet(asFile('notes.pdf', new Uint8Array(4))), /Excel \(\.xlsx\) or CSV/);
  await assert.rejects(readSheet(asFile('bad.xlsx', text('not a zip'))), /not an Excel/);
  await assert.rejects(readSheet(asFile('locked.xlsx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))), /password-protected/);
  await assert.rejects(readSheet(asFile('e.csv', text('\n\n'))), /empty/);
});

await check('a file past 5,000 rows says so: the first 5,000 are read and "more" is set', async () => {
  const lines = ['Company,Email', ...Array.from({ length: 6000 }, (_, i) => `Co ${i},c${i}@x.co`)].join('\n');
  const read = await readSheet(asFile('big.csv', text(lines)));
  assert.deepEqual([read.rows.length, read.more, read.lines[MAX_ROWS - 1]], [MAX_ROWS, true, MAX_ROWS + 1]);
  assert.equal(parseCsvRows(lines).truncated, true);
  const exact = await readSheet(asFile('exact.csv', text(['Company,Email', ...Array.from({ length: MAX_ROWS }, (_, i) => `Co ${i},c${i}@x.co`)].join('\n'))));
  assert.equal(exact.more, false);
  const blanks = await readSheet(asFile('blanks.csv', text(`Company,Email\nAcme,a@b.co\n${',\n'.repeat(8000)}`)));
  assert.deepEqual([blanks.rows.length, blanks.more], [1, false], 'empty lines are not rows');
});

await check('money: symbols, thousands, brackets for minus, European commas', () => {
  const cases = { '$1,234.50': 1234.5, '1234.5': 1234.5, '(250.00)': -250, 'USD 90': 90, '1.234,50': 1234.5, '12,5': 12.5, '-7': -7, '1.5E+3': 1500 };
  for (const [s, n] of Object.entries(cases)) assert.equal(parseMoney(s), n, s);
  for (const s of ['', 'abc', '12 apples']) assert.ok(Number.isNaN(parseMoney(s)), s);
});

await check('dates: the ways people write them; one order for the column; impossible and out-of-range ones refused', () => {
  const cases = {
    '2026-09-30': '2026-09-30', '2026/9/3': '2026-09-03', '9/30/2026': '2026-09-30', '9/3/26': '2026-09-03',
    '30-Sep-2026': '2026-09-30', 'Sep 30, 2026': '2026-09-30', 'September 3rd 2026': '2026-09-03',
    '2026-09-30T10:00:00Z': '2026-09-30', '9/30/2026 14:05': '2026-09-30', '46295': '2026-09-30',
    '2026-02-30': null, '13/13/2026': null, 'soon': null, '': null, '1899-12-31': null, '1/5/99': '1999-01-05', '1/5/89': null,
  };
  for (const [s, d] of Object.entries(cases)) assert.equal(parseDate(s), d, s);
  assert.equal(parseDate('03/04/2026', 'dmy'), '2026-04-03');
  assert.equal(parseDate('03/04/2026', 'mdy'), '2026-03-04');
  assert.equal(parseDate('13/04/2026', 'mdy'), null, 'a day-first date in a month-first column is not read as another date');
  assert.deepEqual(dateOrderOf(['03/04/2026', '13/04/2026']), { order: 'dmy', ambiguous: false, conflict: false, numeric: 2 }, 'any first part over 12: day first');
  assert.deepEqual(dateOrderOf(['03/04/2026', '04/23/2026']), { order: 'mdy', ambiguous: false, conflict: false, numeric: 2 });
  assert.deepEqual(dateOrderOf(['03.04.2026']).order, 'dmy', 'dots: day first');
  assert.deepEqual(dateOrderOf(['03/04/2026', '2026-05-01']), { order: 'mdy', ambiguous: true, conflict: false, numeric: 1 }, 'not settled: US, and said so');
  assert.equal(dateOrderOf(['13/04/2026', '04/23/2026']).conflict, true);
});

await check('categories, sources and stages: whole values only, nothing guessed from part of a value', () => {
  assert.equal(matchCategory('FOB & Freight'), 'FOB & Freight');
  assert.equal(matchCategory('shipping'), 'FOB & Freight');
  assert.equal(matchCategory('T&E'), 'Travel & Entertainment');
  assert.equal(matchCategory('Advertising'), 'Marketing');
  assert.equal(matchCategory('misc'), 'Other Operating');
  for (const v of ['Office Supplies', 'Marketing materials', 'Promotional materials', 'Car rental', 'Capital One', 'Travel - flights', 'Snacks']) assert.equal(matchCategory(v), null, v);
  assert.equal(matchSource('Google Ads'), 'ads');
  assert.equal(matchSource('Trade show'), 'trade_show');
  for (const v of ['Google organic', 'Google search', 'LinkedIn Ads', 'Inbound call', 'Information request', 'Conference call', 'Billboard', '']) assert.equal(matchSource(v), null, v);
  assert.equal(matchStage('Client'), 'customer');
  for (const v of ['Active', 'Lost', 'Frozen', '']) assert.equal(matchStage(v), null, v);
});

await check('sites and people, by code, name or part of a name when only one fits', () => {
  assert.equal(matchSite('tx-hou-01', SITES), 'TX-HOU-01');
  assert.equal(matchSite('Houston processing', SITES), 'TX-HOU-01');
  assert.equal(matchSite('stockton', SITES), 'CA-STK-01');
  assert.equal(matchSite('Processing', SITES), null, 'two sites have it');
  assert.equal(matchSite('Paris', SITES), null);
  const people = [{ id: 1, full_name: 'Shane Carter' }, { id: 2, full_name: 'Andrew Lim' }, { id: 3, full_name: 'Andrew Park' }];
  assert.equal(matchPerson('shane carter', people), 1);
  assert.equal(matchPerson('Shane', people), 1);
  assert.equal(matchPerson('Andrew', people), null, 'two Andrews: nobody guessed');
  assert.equal(matchPerson('', people), null);
});

await check('columns by name; each once; never an annual figure for the monthly budget, nor "Email opt out" for the email', () => {
  assert.deepEqual(guessColumns('expenses', ['Date', 'Vendor', 'Category', 'Amount ($)', 'Memo', 'Site', 'Bought outright']),
    { date: 0, vendor: 1, category: 2, amount: 3, purpose: 4, site_code: 5, is_capital: 6 });
  assert.deepEqual(guessColumns('customers', ['Contact Name', 'Business Name', 'E-mail', 'Lead Source']),
    { contact_name: 0, name: 1, email: 2, source: 3 });
  assert.equal(guessColumns('customers', ['Company', 'First Name']).contact_name, undefined, 'a first name alone is not the contact');
  assert.equal(guessColumns('customers', ['Company', 'Email Opt Out']).email, undefined);
  for (const header of [['Category', 'Jan', 'Feb', 'Mar', 'Total'], ['Category', 'Annual Budget'], ['Category', 'Budget 2026']]) {
    assert.equal(guessColumns('budgets', header).amount, undefined, header.join());
  }
  assert.equal(guessColumns('budgets', ['Category', 'Monthly budget', 'Annual budget']).amount, 1);
  assert.deepEqual(monthColumns(['Category', 'Jan', 'Feb', 'March', 'Sept 2026', 'Total']), ['Jan', 'Feb', 'March', 'Sept 2026']);
  assert.deepEqual(monthColumns(['Marketing', 'Market', 'Decision', 'Junior', 'Mayor']), [], 'words that start like a month are not months');
  for (const kind of Object.keys(IMPORT_KINDS)) {
    const [header] = parseCsv(templateCsv(kind));
    const map = guessColumns(kind, header);
    assert.deepEqual(Object.keys(map).sort(), IMPORT_KINDS[kind].fields.map((f) => f.key).sort(), `${kind} template`);
    assert.equal(new Set(Object.values(map)).size, header.length);
  }
  assert.deepEqual(parseCsv(templateCsv('budgets')).slice(1).map((r) => r[0]), IMPORT_KINDS.expenses.fields[2].choice.options().map((o) => o.value), 'the budgets template lists the six categories');
});

await check('match the values: every different value listed, exact ones filled in, the rest to choose; rows follow the choices', async () => {
  const read = await readSheet(asFile('spend.xlsx', fixture('spend.xlsx')));
  const map = guessColumns('expenses', read.header);
  const ctx = ctxFor({ rowNumber: (i) => read.lines[i] });
  const lists = valuesToMatch('expenses', read.rows, map, ctx);
  const categories = lists.find((l) => l.field.key === 'category').values;
  assert.deepEqual(categories.map((v) => [v.value, v.guess, v.count]), [['Supplies', undefined, 1], ['equipment', 'Equipment', 1], ['travel', 'Travel & Entertainment', 1]], 'the one to choose first');
  const sites = lists.find((l) => l.field.key === 'site_code').values;
  assert.deepEqual(sites.map((v) => [v.value, v.guess]), [['CA-STK-01', 'CA-STK-01'], ['Stockton', 'CA-STK-01']]);
  let choices = startingChoices(lists);
  let rows = readRows('expenses', read.rows, map, { ...ctx, choices });
  assert.deepEqual(rows[0].values, { date: '2026-09-03', vendor: 'Harbor Freight', category: 'Equipment', amount: 1234.5, purpose: 'Pallet jack', site_code: 'CA-STK-01', receipt_ref: '', is_capital: true });
  assert.match(rows[1].error, /Choose what “Supplies” is/);
  assert.equal(rows[1].raw.category, 'Supplies');
  assert.equal(rows[3].error, 'No category');
  assert.deepEqual(rows[3].raw, { category: '', amount: '(25.00)' }, 'what could not be read is kept to show (a refund is not spend)');
  choices = { ...choices, category: { ...choices.category, supplies: 'Other Operating' } };
  rows = readRows('expenses', read.rows, map, { ...ctx, choices });
  assert.deepEqual([rows[1].error, rows[1].values.category, rows[1].values.site_code], [null, 'Other Operating', 'CA-STK-01'], 'chosen; no site: the page’s');
  choices = { ...choices, category: { ...choices.category, travel: LEAVE_OUT } };
  assert.match(readRows('expenses', read.rows, map, { ...ctx, choices })[2].error, /^Left out: “travel”/);
});

await check('rows: the same purchase twice, the same company twice, a budget twice, a missing column', () => {
  const dup = [['2026-09-01', 'Acme', 'Marketing', '10', 'Ads'], ['2026-09-01', 'ACME', 'Marketing', '10.00', 'ads'], ['2026-09-01', 'Acme', 'Marketing', '10', 'Flyers']];
  const spend = readRows('expenses', [...dup, ['2026-09-01', 'Acme', 'Marketing', '10', 'Ads, flyers'], ['2026-09-01', 'Acme', 'Marketing', '10', 'Ads flyers']],
    { date: 0, vendor: 1, category: 2, amount: 3, purpose: 4 }, ctxFor({ choices: { category: { marketing: 'Marketing' } } }));
  assert.deepEqual(spend.map((r) => r.error && r.error.slice(0, 15)), [null, 'The same as an ', null, null, null], 'a different purpose is a different purchase, as the server sees it');
  assert.equal(readRows('budgets', [['constructor', '5']], { category: 0, amount: 1 }, ctxFor({ choices: { category: {} } }))[0].error.slice(0, 11), 'Choose what', 'only values of the file count as chosen');
  const people = [{ id: 7, full_name: 'Shane Carter' }];
  const map = { name: 0, owner_id: 1, stage: 2 };
  const cells = [['Acme', 'shane', 'Client'], ['acme ', '', ''], ['', 'x', ''], ['Beta', 'Zed', 'Frozen']];
  const choices = startingChoices(valuesToMatch('customers', cells, map, { sites: [], people }));
  assert.deepEqual([choices.owner_id.shane, choices.owner_id.zed, choices.stage.client, choices.stage.frozen], [7, '', 'customer', 'prospect'], 'unknown owner: nobody; unknown stage: a lead, both on screen');
  const companies = readRows('customers', cells, map, { sites: [], people, choices, rowNumber: (i) => i + 2 });
  assert.deepEqual([companies[0].values.owner_id, companies[0].values.stage, companies[0].error], [7, 'customer', null]);
  assert.match(companies[1].error, /more than once.*row 2/);
  assert.equal(companies[2].error, 'No company name');
  assert.deepEqual([companies[3].error, companies[3].values.owner_id, companies[3].values.stage], [null, '', 'prospect']);
  const budgets = readRows('budgets', [['Marketing', '1,200'], ['marketing', '5'], ['Travel', ''], ['Snacks', '5']], { category: 0, amount: 1 },
    ctxFor({ choices: { category: { marketing: 'Marketing', travel: 'Travel & Entertainment' } } }));
  assert.deepEqual(budgets.map((b) => b.error && b.error.split(' ').slice(0, 3).join(' ')), [null, 'Marketing is in', 'No amount', 'Choose what “Snacks”']);
  assert.deepEqual(budgets[0].values, { category: 'Marketing', amount: 1200, site_code: 'CA-STK-01' });
  const unmapped = readRows('budgets', [['Marketing']], { category: 0 }, ctxFor({ choices: { category: { marketing: 'Marketing' } } }));
  assert.equal(unmapped[0].error, 'No column for Amount a month');
});

console.log(`\n${passed}/${passed} import checks passed`);
