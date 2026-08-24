import { Hono } from 'hono';
import { all } from '../db.js';
import { requireRole } from '../auth.js';

// On D1 there is no database file to download, so the backup is a complete
// JSON export of every table (restorable row-for-row). Cloudflare's own D1
// Time Travel additionally keeps 30 days of point-in-time restore server-side.
const TABLES = [
  'users', 'minerals', 'warehouses', 'mine_sites', 'customers', 'equipment',
  'maintenance_logs', 'stock_movements', 'production_records', 'orders',
  'order_items', 'invoices', 'invoice_items', 'payments', 'shipments',
  'expenses', 'expense_approvals', 'budgets',
];

const router = new Hono();

router.get('/', requireRole('admin'), async (c) => {
  const dump = { format: 'aragocor-backup', version: 1, exported_at: new Date().toISOString(), tables: {} };
  for (const table of TABLES) {
    dump.tables[table] = await all(`SELECT * FROM ${table}`);
  }
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(dump, null, 1), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="aragocor-backup-${stamp}.json"`,
    },
  });
});

export default router;
