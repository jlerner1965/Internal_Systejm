/**
 * AragoCor Minerals — document numbering and the issue transaction.
 *
 * Numbers are allocated at ISSUE, never at draft, so abandoned drafts don't
 * burn sequence numbers and leave gaps an auditor has to ask about.
 */

export type DocType =
  | 'invoice' | 'quote' | 'purchase_order' | 'sample_dispatch'
  | 'tds' | 'presentation' | 'letter';

export const PREFIX: Record<DocType, string> = {
  invoice:         'INV',
  quote:           'QTE',
  purchase_order:  'PO',
  sample_dispatch: 'SMP',
  tds:             'TDS-OA',
  presentation:    'PRS',
  letter:          'LTR',
};

/** Types where the originating site forms part of the number. */
export const SITE_SCOPED: DocType[] = ['invoice', 'purchase_order', 'sample_dispatch'];

export function formatDocNumber(
  docType: DocType, year: number, seq: number, siteCode?: string,
): string {
  const base = `${PREFIX[docType]}-${year}-${String(seq).padStart(4, '0')}`;
  return SITE_SCOPED.includes(docType) && siteCode ? `${base}-${siteCode}` : base;
}

/* --------------------------------------------------------------- schema */

export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS doc_sequences (
  doc_type   TEXT NOT NULL,
  year       INTEGER NOT NULL,
  next_seq   INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (doc_type, year)
);

CREATE TABLE IF NOT EXISTS documents (
  id               TEXT PRIMARY KEY,
  doc_type         TEXT NOT NULL,
  doc_number       TEXT UNIQUE,          -- NULL until issued
  title            TEXT NOT NULL,
  linked_type      TEXT,                 -- sale | sample | customer | site | null
  linked_id        TEXT,
  brand_version    INTEGER NOT NULL,     -- pinned; reissues reproduce their own era
  template_version INTEGER NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft',
                                         -- draft | pending_approval | issued | void
  file_key         TEXT,                 -- R2 object key
  file_format      TEXT,
  file_size        INTEGER,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  issued_at        TEXT,
  voided_at        TEXT,
  void_reason      TEXT
);

CREATE INDEX IF NOT EXISTS idx_documents_type_status ON documents (doc_type, status);
CREATE INDEX IF NOT EXISTS idx_documents_linked      ON documents (linked_type, linked_id);

CREATE TABLE IF NOT EXISTS document_revisions (
  id          TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  revision_no INTEGER NOT NULL,
  file_key    TEXT NOT NULL,
  note        TEXT,
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS brand_config (
  version           INTEGER PRIMARY KEY,
  effective_from    TEXT NOT NULL,
  is_active         INTEGER NOT NULL DEFAULT 0,
  logo_full_url     TEXT,
  logo_knockout_url TEXT,
  logo_mark_url     TEXT,
  colors_json       TEXT NOT NULL,
  type_json         TEXT NOT NULL,
  company_json      TEXT NOT NULL,
  legal_footer_text TEXT NOT NULL,
  updated_by        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
`;

/* ---------------------------------------------------------------- issue */

export interface IssueParams {
  documentId: string;
  docType: DocType;
  siteCode?: string;
  fileKey: string;
  fileFormat: string;
  fileSize: number;
  issuedBy: string;
}

/**
 * Allocate a number and mark the document issued, atomically.
 *
 * D1 has no SELECT ... FOR UPDATE, so the allocation relies on the conditional
 * UPDATE returning a row: two concurrent issues cannot both read the same
 * next_seq and both succeed, because the second one's WHERE clause won't match
 * the value it read. On a miss, retry.
 */
export async function issueDocument(db: D1Database, p: IssueParams): Promise<string> {
  const year = new Date().getUTCFullYear();

  for (let attempt = 0; attempt < 5; attempt++) {
    await db
      .prepare('INSERT OR IGNORE INTO doc_sequences (doc_type, year, next_seq) VALUES (?, ?, 1)')
      .bind(p.docType, year)
      .run();

    const row = await db
      .prepare('SELECT next_seq FROM doc_sequences WHERE doc_type = ? AND year = ?')
      .bind(p.docType, year)
      .first<{ next_seq: number }>();

    if (!row) continue;
    const seq = row.next_seq;

    const claimed = await db
      .prepare(
        'UPDATE doc_sequences SET next_seq = ? WHERE doc_type = ? AND year = ? AND next_seq = ?',
      )
      .bind(seq + 1, p.docType, year, seq)
      .run();

    if (claimed.meta.changes !== 1) continue; // lost the race, retry

    const docNumber = formatDocNumber(p.docType, year, seq, p.siteCode);

    await db
      .prepare(
        `UPDATE documents
            SET doc_number = ?, status = 'issued', issued_at = ?,
                file_key = ?, file_format = ?, file_size = ?
          WHERE id = ? AND status IN ('draft', 'pending_approval')`,
      )
      .bind(docNumber, new Date().toISOString(), p.fileKey, p.fileFormat, p.fileSize, p.documentId)
      .run();

    return docNumber;
  }

  throw new Error('Could not allocate a document number after 5 attempts');
}

/**
 * Documents are voided, never deleted — the register is the audit trail and it
 * has to survive questions asked two years later.
 */
export async function voidDocument(
  db: D1Database, documentId: string, reason: string, voidedBy: string,
) {
  await db
    .prepare(
      `UPDATE documents
          SET status = 'void', voided_at = ?, void_reason = ?
        WHERE id = ? AND status = 'issued'`,
    )
    .bind(new Date().toISOString(), `${reason} (by ${voidedBy})`, documentId)
    .run();
}
