// Document number allocation for the register.
//
// Numbers are allocated at ISSUE, never at draft, so abandoned drafts don't
// burn sequence numbers and leave gaps an auditor has to ask about (spec §3.1).
//
// The prefix table and the site-scoped list are generated from
// client/src/documents/numbering.ts — see scripts/make-defaults.js.
//
// One wrinkle this has to carry: the Sales module has been minting
// INV-YYYY-NNNN into invoices.invoice_number since long before the register
// existed, from its own counter (nextDocNumber in services.js). The two number
// spaces overlap. seedDocumentsModule primes doc_sequences past everything
// Sales has already used, but that is a snapshot taken at boot — Sales keeps
// issuing invoices while the process runs. So allocation ALSO skips any number
// already taken, which closes the gap for good and holds whichever way the
// overlap is finally resolved (see docs/document-system-integration.md).

const { PREFIX, SITE_SCOPED } = require('./doc-numbering.json');
const { get, run } = require('./db');

const MAX_ATTEMPTS = 5;

function baseNumber(docType, year, seq) {
  return `${PREFIX[docType]}-${year}-${String(seq).padStart(4, '0')}`;
}

// Site-scoped types append the originating site, so the model stays
// transferable when the second site opens: INV-2026-0041-CA-STK-01.
function formatDocNumber(docType, year, seq, siteCode) {
  const base = baseNumber(docType, year, seq);
  return SITE_SCOPED.includes(docType) && siteCode ? `${base}-${siteCode}` : base;
}

// A sequence value is taken if the register already issued it, or — for
// invoices — if Sales already minted it. The base form is what is compared
// against invoices: INV-2026-0006-CA-STK-01 and INV-2026-0006 are both the
// sixth invoice of 2026, and only one document may be.
function seqTaken(docType, year, seq, siteCode) {
  if (get('SELECT 1 AS x FROM documents WHERE doc_number = ?', formatDocNumber(docType, year, seq, siteCode))) {
    return true;
  }
  const base = baseNumber(docType, year, seq);
  if (get('SELECT 1 AS x FROM documents WHERE doc_number = ? OR doc_number LIKE ?', base, `${base}-%`)) {
    return true;
  }
  if (docType === 'invoice' && get('SELECT 1 AS x FROM invoices WHERE invoice_number = ?', base)) {
    return true;
  }
  return false;
}

/**
 * Claim the next number for a type. Returns the formatted number.
 *
 * node:sqlite has no SELECT ... FOR UPDATE, so the claim relies on the
 * conditional UPDATE matching the value that was read: two concurrent issues
 * cannot both succeed, because the loser's WHERE clause no longer matches. On
 * a miss, retry.
 */
function allocateDocNumber(docType, { siteCode, year } = {}) {
  if (!PREFIX[docType]) {
    throw new Error(`No number format is defined for document type "${docType}"`);
  }
  const yr = year ?? new Date().getUTCFullYear();

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    run('INSERT OR IGNORE INTO doc_sequences (doc_type, year, next_seq) VALUES (?, ?, 1)', docType, yr);
    const row = get('SELECT next_seq FROM doc_sequences WHERE doc_type = ? AND year = ?', docType, yr);
    if (!row) continue;

    const read = row.next_seq;
    let seq = read;
    while (seqTaken(docType, yr, seq, siteCode)) seq++;

    // WHERE next_seq = read, not = seq: the claim has to be against the value
    // this attempt actually observed, or a concurrent allocation could slip past.
    const claimed = run(
      'UPDATE doc_sequences SET next_seq = ? WHERE doc_type = ? AND year = ? AND next_seq = ?',
      seq + 1, docType, yr, read
    );
    if (claimed.changes !== 1) continue; // lost the race, retry

    return formatDocNumber(docType, yr, seq, siteCode);
  }
  throw new Error(`Could not allocate a ${docType} number after ${MAX_ATTEMPTS} attempts`);
}

module.exports = { allocateDocNumber, formatDocNumber, PREFIX, SITE_SCOPED };
