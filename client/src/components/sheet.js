// Reading a spreadsheet someone picked (Excel .xlsx, or CSV) in the browser,
// into rows of text, with no library: an .xlsx file is a zip of XML files,
// which the browser can unzip (DecompressionStream) and a few regular
// expressions can read. Dates Excel stores as day numbers come back as
// YYYY-MM-DD. The old binary .xls format is not read: save it as .xlsx.
//
// Nothing is sent anywhere from here; the import screen shows what was read
// before anything is saved.

export const MAX_ROWS = 5000;
// Read a little past the limit, so a title line or two above the header does
// not hide that the file is longer than the limit.
const READ_ROWS = MAX_ROWS + 50;

// ---- text ---------------------------------------------------------------------
/**
 * A text file's bytes as text. UTF-8 (with or without its mark) and UTF-16
 * ("Unicode Text") by their marks; otherwise UTF-8 if it is valid, else
 * Windows-1252, which is what Excel on Windows writes for "CSV (Comma
 * delimited)": "Nestlé" stays "Nestlé".
 */
export function decodeText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

// ---- CSV ----------------------------------------------------------------------
/**
 * The rows of a CSV (or semicolon- or tab-separated) text that have anything
 * in them, quotes respected, with each one's row number; `truncated` when
 * rows with something in them go on past what is read.
 */
export function parseCsvRows(text) {
  const s = String(text).replace(/^﻿/, '');
  const firstLine = s.slice(0, s.search(/\r?\n/) >>> 0 || s.length);
  const count = (ch) => {
    let n = 0;
    let quoted = false;
    for (const c of firstLine) {
      if (c === '"') quoted = !quoted;
      else if (c === ch && !quoted) n++;
    }
    return n;
  };
  const delim = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  const numbers = [];
  let record = 0;
  let row = [];
  let cell = '';
  let quoted = false;
  const keep = (r) => {
    record += 1;
    if (r.some((v) => v.trim() !== '')) { rows.push(r); numbers.push(record); }
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell.trim() === '') { cell = ''; quoted = true; } // a space before the quote is not part of the cell
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); keep(row); row = []; cell = '';
      if (rows.length >= READ_ROWS) return { rows, numbers, truncated: /[^\s,;"]/.test(s.slice(i + 1)) };
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); keep(row); }
  return { rows, numbers, truncated: false };
}
export const parseCsv = (text) => parseCsvRows(text).rows;

// ---- XLSX ---------------------------------------------------------------------
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** The files in a zip (name → bytes, inflated on demand). */
function unzip(bytes) {
  // A password-protected workbook, or an old .xls renamed, is an OLE file.
  if (u32(bytes, 0) === 0xe011cfd0) throw new Error('This file is password-protected, or in the old Excel format: open it in Excel, take the password off, and save it as .xlsx (or CSV)');
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(bytes, i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('This is not an Excel (.xlsx) file');
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  const files = new Map();
  const names = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (u32(bytes, at) !== 0x02014b50) throw new Error('The Excel file is damaged');
    const method = u16(bytes, at + 10);
    const size = u32(bytes, at + 20);
    const nameLen = u16(bytes, at + 28);
    const extraLen = u16(bytes, at + 30);
    const commentLen = u16(bytes, at + 32);
    const local = u32(bytes, at + 42);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    files.set(name, { method, size, local });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return {
    has: (name) => files.has(name),
    async text(name) {
      const f = files.get(name);
      if (!f) return null;
      const start = f.local + 30 + u16(bytes, f.local + 26) + u16(bytes, f.local + 28);
      const raw = bytes.subarray(start, start + f.size);
      // Tags written with a namespace prefix (<x:row>, which some tools
      // write) read like plain ones.
      const plain = (xml) => xml.replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g, '<$1');
      if (f.method === 0) return plain(new TextDecoder().decode(raw));
      if (f.method !== 8) throw new Error('The Excel file uses a kind of compression this cannot read');
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open Excel files: use a current Chrome, Edge, Safari or Firefox, or save the file as CSV');
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return plain(await new Response(stream).text());
    },
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const xmlText = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? xmlText(m[2] ?? m[3]) : null;
};
// The text of every <t> in a piece of XML (rich text has several); <t/> is empty.
const texts = (xml) => [...String(xml).matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => xmlText(m[1] || '')).join('');

// Number formats that are dates: Excel's built-in ones, and any custom one
// with day, month or year letters outside quotes and brackets.
const DATE_BUILTINS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const isDateFormat = (code) => /[dmy]/i.test(String(code).replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));

function excelDate(serial, date1904) {
  const days = Math.floor(Number(serial)) + (date1904 ? 1462 : 0);
  // Excel's day 60 is 29 Feb 1900, which never was; days before it are one off.
  const ms = Date.UTC(1899, 11, days < 61 ? 31 : 30) + days * 86400000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? String(serial) : d.toISOString().slice(0, 10);
}

const colIndex = (ref) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/**
 * A sheet of an .xlsx as rows of text: the one named, or else the sheet
 * Excel opens on (if it has anything on it), or else the first visible one
 * with anything on it. Hidden sheets are passed over; `sheets` lists the
 * visible ones, so another can be chosen.
 */
export async function parseXlsx(buffer, wanted = null) {
  const zip = unzip(new Uint8Array(buffer));
  const workbook = (await zip.text('xl/workbook.xml')) || '';
  const date1904 = /date1904\s*=\s*"(1|true)"/i.test(workbook);
  const rels = (await zip.text('xl/_rels/workbook.xml.rels')) || '';
  const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const all = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const target = targets.get(attr(m[0], 'r:id') ?? attr(m[0], 'id')) || '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    return { name: attr(m[0], 'name'), path, hidden: /^(hidden|veryHidden)$/.test(attr(m[0], 'state') || '') };
  });
  const visible = all.filter((s) => !s.hidden);
  const active = Number(attr(/<workbookView\b[^>]*>/.exec(workbook)?.[0] || '', 'activeTab') || 0);
  const shared = [...String((await zip.text('xl/sharedStrings.xml')) || '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => texts(m[1] || ''));
  const styles = (await zip.text('xl/styles.xml')) || '';
  const custom = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode')]));
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const dateStyle = [...cellXfs.matchAll(/<xf\b[^>]*\/?>/g)].map((m) => {
    const id = Number(attr(m[0], 'numFmtId') || 0);
    return DATE_BUILTINS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)));
  });

  const read = async (sheet) => {
    const xml = await zip.text(sheet.path);
    if (!xml) return null;
    // Only rows with something in them, each with its row number: a sheet
    // formatted down to row 200,000 costs nothing.
    const rows = [];
    const numbers = [];
    let truncated = false;
    for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const cells = [];
      for (const c of String(r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const tag = `<c ${c[1]}>`;
        const ref = attr(tag, 'r');
        const type = attr(tag, 't');
        const style = Number(attr(tag, 's') || 0);
        const inner = c[2] || '';
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let value = '';
        if (type === 's') value = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') value = texts(inner);
        else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') value = '';
        else if (v != null) value = type === 'str' ? xmlText(v) : dateStyle[style] ? excelDate(v, date1904) : xmlText(v);
        const i = ref ? colIndex(ref) : cells.length;
        while (cells.length < i) cells.push('');
        cells[i] = value;
      }
      if (!cells.some((v) => String(v).trim() !== '')) continue;
      if (rows.length >= READ_ROWS) { truncated = true; break; }
      rows.push(cells);
      numbers.push(Number(attr(`<row ${r[1] || ''}>`, 'r')) || (numbers.length ? numbers[numbers.length - 1] + 1 : 1));
    }
    return { rows, numbers, truncated };
  };
  const filled = (got) => got && got.rows.length > 0;
  const names = visible.map((s) => s.name);
  const order = wanted != null
    ? all.filter((s) => s.name === wanted)
    : [all[active], ...visible].filter((s, i, list) => s && !s.hidden && list.indexOf(s) === i);
  for (const sheet of order.length ? order : [{ name: 'Sheet1', path: 'xl/worksheets/sheet1.xml' }]) {
    const got = await read(sheet);
    if (filled(got)) return { sheet: sheet.name, sheets: names, ...got };
  }
  return { sheet: wanted, sheets: names, rows: [], numbers: [], truncated: false };
}

/**
 * The picked file, read: its header row and the rows under it, each cell
 * trimmed, with each row's number in the file. `more` says the file went on
 * past MAX_ROWS rows, which are all that is read. Throws a plain-English
 * error for a file it cannot read.
 */
export async function readSheet(file, wantedSheet = null) {
  const name = String(file.name || '').toLowerCase();
  let got;
  if (/\.(csv|tsv|txt)$/.test(name)) got = { sheet: null, sheets: [], ...parseCsvRows(decodeText(await file.arrayBuffer())) };
  else if (/\.xls[xm]$/.test(name)) got = await parseXlsx(await file.arrayBuffer(), wantedSheet);
  else if (/\.xls$/.test(name)) throw new Error('That is the old Excel format (.xls): open it in Excel and save it as .xlsx, or as CSV');
  else throw new Error('Choose an Excel (.xlsx) or CSV file');
  const clean = got.rows.map((r) => r.map((v) => String(v ?? '').trim()));
  const filled = (r) => r.filter((v) => v !== '').length;
  if (!clean.some((r) => filled(r))) throw new Error(got.sheet ? `The sheet “${got.sheet}” is empty` : 'The file is empty');
  // The header is the first row naming two or more columns, so a title line
  // above it ("Spend log 2026") is passed over; failing that, the first row.
  let first = clean.findIndex((r, i) => i < 20 && filled(r) >= 2);
  if (first < 0) first = clean.findIndex((r) => filled(r));
  const header = clean[first];
  const body = clean.map((r, i) => [r, got.numbers[i]]).slice(first + 1).filter(([r]) => r.some((v) => v !== ''));
  if (!body.length) throw new Error('The file has a header row and nothing under it');
  return {
    sheet: got.sheet, sheets: got.sheets, header,
    rows: body.slice(0, MAX_ROWS).map(([r]) => r),
    lines: body.slice(0, MAX_ROWS).map(([, n]) => n),
    more: got.truncated || body.length > MAX_ROWS,
  };
}
