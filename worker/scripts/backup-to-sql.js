// Turns a JSON backup — Download backup on Users & Access, or a nightly copy
// from the same page — back into SQL: every row as an INSERT, table by table
// in the backup's order, which already has each table after the ones it
// references. Load it into an empty database built from schema.sql:
//
//   node scripts/backup-to-sql.js aragocor-backup-2026-09-28.json > restore.sql
//   npx wrangler d1 execute <new-database> --remote --file=schema.sql
//   npx wrangler d1 execute <new-database> --remote --file=restore.sql
//
// docs/OPERATIONS.md walks through when to use it rather than D1 Time Travel.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const literal = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  // D1 hands a BLOB back as an array of byte values.
  if (Array.isArray(v)) return `X'${Buffer.from(v).toString('hex')}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;

/** SQL for a backup: one INSERT per row, in the backup's table order. */
export function toSql(dump) {
  if (!dump || dump.format !== 'aragocor-backup' || typeof dump.tables !== 'object') {
    throw new Error('Not an AragoCor backup: expected { format: "aragocor-backup", tables: {…} }');
  }
  const lines = [
    `-- AragoCor backup exported ${dump.exported_at || 'at an unknown time'}, restored as SQL.`,
    '-- Load into an empty database made from schema.sql.',
    'PRAGMA defer_foreign_keys = ON;',
  ];
  for (const [table, rows] of Object.entries(dump.tables)) {
    lines.push('', `-- ${table}: ${rows.length} row${rows.length === 1 ? '' : 's'}`);
    for (const row of rows) {
      const cols = Object.keys(row);
      lines.push(`INSERT INTO ${ident(table)} (${cols.map(ident).join(', ')}) VALUES (${cols.map((c) => literal(row[c])).join(', ')});`);
    }
  }
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node scripts/backup-to-sql.js <backup.json> > restore.sql');
    process.exit(1);
  }
  process.stdout.write(toSql(JSON.parse(fs.readFileSync(file, 'utf8'))));
}
