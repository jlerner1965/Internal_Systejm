# Deploying the Worker to Cloudflare

The `worker/` directory is a full port of the Express server to Cloudflare
Workers + D1 (same routes, same rules, same demo data), plus the built React
client served as static assets. It exists so the system can run 24/7 on
Cloudflare's free plan — which permits business use, needs no credit card,
and has no server to maintain. Data lives in D1 (SQLite) with Cloudflare's
30-day point-in-time Time Travel on top of the in-app JSON backup button.

## What the operator provides

One Cloudflare API token (from a free account):
Dashboard → My Profile → API Tokens → Create Token → template
**"Edit Cloudflare Workers"** → make sure Permissions include a row
**Account · D1 · Edit** (add it if the template didn't) → Create Token.

## Deploy steps (run from `worker/`)

```bash
export CLOUDFLARE_API_TOKEN=...           # the token; never commit it

npx wrangler whoami                       # confirms token + account id

# 1. Database (first time only)
npx wrangler d1 create aragocor           # copy database_id into wrangler.toml
node scripts/make-seed-sql.js             # schema.sql + seed-demo.sql
npx wrangler d1 execute aragocor --remote -y --file schema.sql
npx wrangler d1 execute aragocor --remote -y --file seed-demo.sql

# 2. Client + Worker
npm run build --prefix ../client
npx wrangler deploy
# If no workers.dev subdomain is registered yet, register one:
#   curl -X PUT -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
#     https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/workers/subdomain \
#     -d '{"subdomain":"<name>"}'
# then `npx wrangler deploy` again.

# 3. Session signing secret (auto-redeploys)
openssl rand -hex 32 | npx wrangler secret put JWT_SECRET

# 4. Verify
curl https://aragocor.<subdomain>.workers.dev/api/health
```

## Go-live (replacing demo data with a clean start)

```bash
SEED_DEMO=0 ADMIN_PASSWORD='<choose one>' node scripts/make-seed-sql.js
npx wrangler d1 execute aragocor --remote -y --command "PRAGMA defer_foreign_keys = on; \
  DELETE FROM expense_approvals; DELETE FROM expenses; DELETE FROM budgets; \
  DELETE FROM payments; DELETE FROM invoice_items; DELETE FROM invoices; \
  DELETE FROM shipments; DELETE FROM order_items; DELETE FROM orders; \
  DELETE FROM production_records; DELETE FROM stock_movements; DELETE FROM maintenance_logs; \
  DELETE FROM equipment; DELETE FROM customers; DELETE FROM mine_sites; \
  DELETE FROM warehouses; DELETE FROM minerals; DELETE FROM users"
npx wrangler d1 execute aragocor --remote -y --file seed-clean.sql
```

Then sign in as `admin`, change the password, create the real user accounts,
and enter opening stock balances as `adjust` movements.

## Updates

Edit code → `npm run build --prefix ../client` (if the client changed) →
`npx wrangler deploy`. Schema changes need an `ALTER TABLE` run via
`wrangler d1 execute aragocor --remote` before the deploy.

## Local development

```bash
echo 'JWT_SECRET=local-dev-secret' > .dev.vars
node scripts/make-seed-sql.js
npx wrangler d1 execute aragocor --local -y --file schema.sql
npx wrangler d1 execute aragocor --local -y --file seed-demo.sql
npx wrangler dev --port 8788
```

## Porting notes (Express → Workers)

- Passwords: PBKDF2-SHA256 (WebCrypto) instead of scrypt — iterations sized
  to the Workers CPU budget; the seed generator writes matching hashes.
- D1 has no interactive transactions: flows validate first, then group
  dependent writes into atomic `batch()` calls; document numbers retry once
  on a UNIQUE collision instead of relying on a transaction.
- Backup is a JSON export of every table (there is no database file to
  stream); D1 Time Travel provides point-in-time restore server-side.
- The login rate-limiter is per-isolate (best effort); sessions and the
  role model are unchanged.
