// Minimal XLSX writer with no dependencies: an .xlsx file is a zip of XML
// parts, written here with STORED (uncompressed) entries so no deflate
// implementation is needed. Runs on plain Uint8Array + TextEncoder, so the
// identical code works in Node and in Cloudflare Workers (worker/src/xlsx.js
// is the ESM copy — keep them in sync).
//
// buildXlsx({ sheetName, columns: [{width}], rows }) -> Uint8Array
// Each row is an array of cells; a cell is null, a string, a number, or
// { v, style } with style one of: 'text' | 'bold' | 'money' | 'moneyBold'.

const STYLE_IDS = { text: 0, bold: 1, money: 2, moneyBold: 3 };

const xmlEscape = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function cellXml(cell) {
  if (cell === null || cell === undefined || cell === '') return '<c/>';
  const isObj = typeof cell === 'object';
  const value = isObj ? cell.v : cell;
  const style = STYLE_IDS[isObj ? cell.style : undefined] ?? (typeof value === 'number' ? 0 : 0);
  const s = style ? ` s="${style}"` : '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c${s}><v>${value}</v></c>`;
  }
  return `<c${s} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function sheetXml({ columns = [], rows }) {
  const cols = columns.length
    ? `<cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 12}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const body = rows.map((row, i) => `<row r="${i + 1}">${row.map(cellXml).join('')}</row>`).join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${body}</sheetData></worksheet>`
  );
}

const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]\\-#,##0.00"/></numFmts>` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="4">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>` +
  `</cellXfs></styleSheet>`;

function workbookParts(sheetName, sheet) {
  const name = xmlEscape(sheetName || 'Sheet1');
  return [
    {
      path: '[Content_Types].xml',
      xml:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `</Types>`,
    },
    {
      path: '_rels/.rels',
      xml:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
    },
    {
      path: 'xl/workbook.xml',
      xml:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      path: 'xl/_rels/workbook.xml.rels',
      xml:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`,
    },
    { path: 'xl/styles.xml', xml: STYLES_XML },
    { path: 'xl/worksheets/sheet1.xml', xml: sheetXml(sheet) },
  ];
}

// ---- STORED zip -------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Fixed DOS timestamp (2026-01-01 00:00) keeps output deterministic.
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

function zipStored(files) {
  const encoder = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (bytes) => {
    chunks.push(bytes);
    offset += bytes.length;
  };
  const u16 = (v) => new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
  const u32 = (v) => new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);

  for (const file of files) {
    const name = encoder.encode(file.path);
    const data = file.bytes;
    const crc = crc32(data);
    const headerOffset = offset;
    push(u32(0x04034b50)); // local file header
    push(u16(20)); push(u16(0)); push(u16(0)); // version, flags, method=stored
    push(u16(0)); push(u16(DOS_DATE));
    push(u32(crc)); push(u32(data.length)); push(u32(data.length));
    push(u16(name.length)); push(u16(0));
    push(name); push(data);
    central.push({ name, data, crc, headerOffset });
  }

  const centralStart = offset;
  for (const entry of central) {
    push(u32(0x02014b50)); // central directory header
    push(u16(20)); push(u16(20)); push(u16(0)); push(u16(0));
    push(u16(0)); push(u16(DOS_DATE));
    push(u32(entry.crc)); push(u32(entry.data.length)); push(u32(entry.data.length));
    push(u16(entry.name.length)); push(u16(0)); push(u16(0));
    push(u16(0)); push(u16(0)); push(u32(0));
    push(u32(entry.headerOffset));
    push(entry.name);
  }
  const centralSize = offset - centralStart;
  push(u32(0x06054b50)); // end of central directory
  push(u16(0)); push(u16(0));
  push(u16(central.length)); push(u16(central.length));
  push(u32(centralSize)); push(u32(centralStart));
  push(u16(0));

  const out = new Uint8Array(offset);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function buildXlsx({ sheetName, columns, rows }) {
  const encoder = new TextEncoder();
  const files = workbookParts(sheetName, { columns, rows }).map((p) => ({
    path: p.path,
    bytes: encoder.encode(p.xml),
  }));
  return zipStored(files);
}

module.exports = { buildXlsx };
