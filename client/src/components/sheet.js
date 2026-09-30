// Reading a spreadsheet someone picked (Excel .xlsx, or CSV) in the browser,
// into rows of text, with no library: an .xlsx file is a zip of XML
// files, which the browser can unzip (DecompressionStream) and a few regular
// expressions can read. Dates Excel stores as day numbers come back as
// YYYY-MM-DD. The old binary .xls format is not read: save it as .xlsx.
//
// Nothing is sent anywhere from here; the import screen shows what was read
// before anything is saved.

const MAX_ROWS = 5000;

// ---- CSV ----------------------------------------------------------------------
/** Rows of a CSV (or semicolon- or tab-separated) text, quotes respected. */
export function parseCsv(text) {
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
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
      if (rows.length > MAX_ROWS) break;
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---- XLSX ---------------------------------------------------------------------
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** The files in a zip (name → bytes, inflated on demand). */
function unzip(bytes) {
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
      if (f.method === 0) return new TextDecoder().decode(raw);
      if (f.method !== 8) throw new Error('The Excel file uses a kind of compression this cannot read');
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(stream).text();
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
// The text of every <t> in a piece of XML (rich text has several).
const texts = (xml) => [...String(xml).matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => xmlText(m[1] || '')).join('');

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

/** The first sheet of an .xlsx that has anything on it, as rows of text. */
export async function parseXlsx(buffer) {
  const zip = unzip(new Uint8Array(buffer));
  const workbook = (await zip.text('xl/workbook.xml')) || '';
  const date1904 = /date1904\s*=\s*"(1|true)"/i.test(workbook);
  const rels = (await zip.text('xl/_rels/workbook.xml.rels')) || '';
  const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const target = targets.get(attr(m[0], 'r:id')) || '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    return { name: attr(m[0], 'name'), path };
  });
  const shared = [...String((await zip.text('xl/sharedStrings.xml')) || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const styles = (await zip.text('xl/styles.xml')) || '';
  const custom = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode')]));
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const dateStyle = [...cellXfs.matchAll(/<xf\b[^>]*\/?>/g)].map((m) => {
    const id = Number(attr(m[0], 'numFmtId') || 0);
    return DATE_BUILTINS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)));
  });

  for (const sheet of sheets.length ? sheets : [{ name: 'Sheet1', path: 'xl/worksheets/sheet1.xml' }]) {
    const xml = await zip.text(sheet.path);
    if (!xml) continue;
    const rows = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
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
      const at = Number(attr(`<row ${r[1] || ''}>`, 'r')) || rows.length + 1;
      while (rows.length < at - 1) rows.push([]);
      rows.push(cells);
      if (rows.length > MAX_ROWS) break;
    }
    if (rows.some((row) => row.some((v) => String(v).trim() !== ''))) return { sheet: sheet.name, rows };
  }
  return { sheet: null, rows: [] };
}

/**
 * The picked file, read: its header row and the rows under it, each cell
 * trimmed, with each row's number in the file. Throws a plain-English error for a
 * file it cannot read.
 */
export async function readSheet(file) {
  const name = String(file.name || '').toLowerCase();
  let rows;
  let sheet = null;
  if (/\.(csv|tsv|txt)$/.test(name)) rows = parseCsv(await file.text());
  else if (/\.xlsx$/.test(name)) ({ rows, sheet } = await parseXlsx(await file.arrayBuffer()));
  else if (/\.xls$/.test(name)) throw new Error('That is the old Excel format (.xls): open it in Excel and save it as .xlsx, or as CSV');
  else throw new Error('Choose an Excel (.xlsx) or CSV file');
  const clean = rows.map((r) => r.map((v) => String(v ?? '').trim()));
  const filled = (r) => r.filter((v) => v !== '').length;
  if (!clean.some((r) => filled(r))) throw new Error('The file is empty');
  // The header is the first row naming two or more columns, so a title line
  // above it ("Spend log 2026") is passed over; failing that, the first row.
  let first = clean.findIndex((r, i) => i < 20 && filled(r) >= 2);
  if (first < 0) first = clean.findIndex((r) => filled(r));
  const header = clean[first];
  // Each row with its row number in the file, as the spreadsheet shows it.
  const body = clean.map((r, i) => [r, i + 1]).slice(first + 1).filter(([r]) => r.some((v) => v !== ''));
  if (!body.length) throw new Error('The file has a header row and nothing under it');
  return {
    sheet, header,
    rows: body.slice(0, MAX_ROWS).map(([r]) => r),
    lines: body.slice(0, MAX_ROWS).map(([, n]) => n),
    more: body.length > MAX_ROWS,
  };
}
