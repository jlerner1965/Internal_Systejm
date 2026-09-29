// Async port of server/src/doc-numbering.js for D1. Same rules, same messages.
//
// Numbers are allocated at ISSUE, never at draft (spec §3.1), and allocation
// skips any number the Sales module has already minted into
// invoices.invoice_number — the two number spaces overlap, and the priming
// done when the documents module went live (deploy run 26) was only a
// snapshot. See docs/document-system-integration.md.
import DEFAULTS from '../../server/src/doc-numbering.json' with { type: 'json' };
import { get, run } from './db.js';
import { today } from './validate.js';

const { PREFIX, SITE_SCOPED } = DEFAULTS;
const MAX_ATTEMPTS = 5;

/**
 * Technical data sheets keep the scheme they already have: TDS-OA-001, no year,
 * three digits (spec §3.1, "existing scheme, keep"). A sheet is a long-lived
 * reference document — revised, not reissued annually. The delivered
 * formatDocNumber() would produce TDS-OA-2026-0001; that file is left as
 * delivered and the divergence lives here.
 */
const UNSCOPED_BY_YEAR = { tds: { pad: 3 } };

// Sequences are keyed (doc_type, year); year 0 means "does not restart annually".
const seqYear = (docType, year) => (UNSCOPED_BY_YEAR[docType] ? 0 : year);

function baseNumber(docType, year, seq) {
  const unscoped = UNSCOPED_BY_YEAR[docType];
  if (unscoped) return `${PREFIX[docType]}-${String(seq).padStart(unscoped.pad, '0')}`;
  return `${PREFIX[docType]}-${year}-${String(seq).padStart(4, '0')}`;
}

export function formatDocNumber(docType, year, seq, siteCode) {
  const base = baseNumber(docType, year, seq);
  return SITE_SCOPED.includes(docType) && siteCode ? `${base}-${siteCode}` : base;
}

async function seqTaken(docType, year, seq, siteCode) {
  if (await get('SELECT 1 AS x FROM documents WHERE doc_number = ?', formatDocNumber(docType, year, seq, siteCode))) {
    return true;
  }
  const base = baseNumber(docType, year, seq);
  if (await get('SELECT 1 AS x FROM documents WHERE doc_number = ? OR doc_number LIKE ?', base, `${base}-%`)) {
    return true;
  }
  if (docType === 'invoice' && await get('SELECT 1 AS x FROM invoices WHERE invoice_number = ?', base)) {
    return true;
  }
  return false;
}

/**
 * Claim the next number for a type. D1 has no interactive transactions, so the
 * claim relies on the conditional UPDATE matching the value that was read: two
 * concurrent issues cannot both succeed. On a miss, retry.
 */
export async function allocateDocNumber(docType, { siteCode, year } = {}) {
  if (!PREFIX[docType]) {
    throw new Error(`No number format is defined for document type "${docType}"`);
  }
  const yr = year ?? Number(today().slice(0, 4));
  const key = seqYear(docType, yr);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    await run('INSERT OR IGNORE INTO doc_sequences (doc_type, year, next_seq) VALUES (?, ?, 1)', docType, key);
    const row = await get('SELECT next_seq FROM doc_sequences WHERE doc_type = ? AND year = ?', docType, key);
    if (!row) continue;

    const read = row.next_seq;
    let seq = read;
    while (await seqTaken(docType, yr, seq, siteCode)) seq++;

    // WHERE next_seq = read, not = seq: the claim has to be against the value
    // this attempt observed, or a concurrent allocation could slip past.
    const claimed = await run(
      'UPDATE doc_sequences SET next_seq = ? WHERE doc_type = ? AND year = ? AND next_seq = ?',
      seq + 1, docType, key, read
    );
    if (claimed.changes !== 1) continue; // lost the race, retry

    return formatDocNumber(docType, yr, seq, siteCode);
  }
  throw new Error(`Could not allocate a ${docType} number after ${MAX_ATTEMPTS} attempts`);
}

export { PREFIX, SITE_SCOPED };
