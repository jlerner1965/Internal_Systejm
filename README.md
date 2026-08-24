# AragoCor Minerals — Internal System

A complete internal management system for AragoCor Minerals LLC, modeled on the
Stockton, CA aragonite processing operation and designed to be **fully
transferable to additional U.S. sites** (per the operating model). It covers
inventory & warehouses, sales & customers, operations & logistics, and an
**expense authorization module implementing the Expense Authorization &
Approval Policy v1.0**.

Built with **React (Vite) + Express + SQLite** — the database is Node's
built-in SQLite, so the only requirement is **Node.js ≥ 22.5**. No external
database, no native modules.

## Quick start

```bash
npm run setup     # installs server + client dependencies
npm run build     # builds the web UI
npm start         # starts everything at http://localhost:4000
```

On first start the system creates `server/data/aragocor.db` and seeds it with
demo data mirroring the Stockton operation (April–August payment-schedule
figures, GEO offtake, LSI/Transhold vendors, the pending equipment queue).

**Demo logins** — change every password after first sign-in (key icon, bottom
of the sidebar):

| Login | Password | Role | Maps to |
|---|---|---|---|
| `donald` | `donald123` | admin | Executive approver (policy §4) |
| `amit` | `amit123` | admin | Executive approver (policy §4) |
| `shane` | `shane123` | manager | Site Lead — Stockton |
| `nick` | `nick123` | manager | Finance approver |
| `andrew` | `andrew123` | staff | Marketing (submits expenses) |
| `admin` | `admin123` | admin | System administrator |

To start from a clean slate, stop the server and delete `server/data/`.

**Hosting for the whole team:** see [docs/HOSTING.md](docs/HOSTING.md) — a
ready-made Render blueprint (`render.yaml`), Docker/`docker-compose.yml` for
Railway/VPS/office PC, backups, and the go-live checklist.

### Development mode (hot reload)

```bash
npm run dev:server    # API on :4000
npm run dev:client    # UI on :5173 (proxies /api to :4000)
```

## Modules

**Dashboard** — stock on hand & value, production this month, open orders,
outstanding receivables, logistics, and the expense-approval queue; production
chart (last 6 months), low-stock alerts, recent movements, active shipments.

**Inventory** — product catalog (bulk / super sacks / 50 lb bags / fines, each
with price and low-stock threshold), warehouses, current stock by warehouse,
and a full movement ledger (receipts, issues, adjustments, transfers). Stock
can never go negative — every issue is validated against the ledger.

**Sales** — customers, sales orders (draft → confirmed → fulfilled;
fulfillment issues stock automatically), invoices (created from orders or
standalone), payments with automatic unpaid/partial/paid status and overdue
flags.

**Operations** — sites (the transferable site model), production records
(each one adds its output into warehouse stock), shipments (scheduled →
in transit → delivered), equipment registry with maintenance history.

**Finance — Expenses & Budgets** (implements the Expense Authorization &
Approval Policy v1.0):

- The six policy expense categories, site/location code on every submission,
  business-purpose justification required (§5), receipt/invoice reference.
- Approval matrix (§4), enforced server-side:
  - under $500 — auto-approved, subject to budget availability
  - $500–$2,500 — one approver (manager)
  - $2,501–$10,000 — two approvers
  - over $10,000, or capital equipment over $2,500 — **three approvers, at
    least two executives (admins)**, written justification required
- **No self-approval**, one vote per approver, rejections require an
  explanation returned to the submitter (§6).
- Monthly budgets per category (§7) with live meters; expenses that would
  exceed the remaining budget require an **executive override**, which is
  recorded on the approval.
- Full, auditable approval history on every expense (§9).

Not automated (by design, noted for §6): the 48-hour escalation timer —
pending items are visible in the queue and on the dashboard instead. Receipt
images are referenced by number rather than uploaded.

## Roles

| Capability | staff | manager | admin |
|---|---|---|---|
| View all modules | ✓ | ✓ | ✓ |
| Record movements, production, shipments, maintenance | ✓ | ✓ | ✓ |
| Submit expenses | ✓ | ✓ | ✓ |
| Create/edit master data, orders, invoices, payments | | ✓ | ✓ |
| Approve/reject expenses | | ✓ | ✓ |
| Executive tier & budget overrides | | | ✓ |
| Delete records | | ✓ | ✓ |
| Manage users & reset passwords | | | ✓ |

## Architecture

```
server/            Express API (no native dependencies)
  src/schema.js      SQLite schema (16 tables)
  src/services.js    business logic: stock ledger, order lifecycle,
                     invoice/payment status, approval matrix, budgets
  src/routes/        REST endpoints under /api/*
  src/seed.js        demo seed (Stockton operation)
  data/              SQLite database + JWT secret (git-ignored)
client/            React SPA (Vite), served by the API server from client/dist
```

- Auth: HTTP-only session cookie (12 h), HS256-signed; passwords hashed with
  scrypt; login rate-limited.
- Configuration via environment variables: `PORT` (default 4000), `DB_PATH`,
  `JWT_SECRET` (auto-generated and persisted if unset).
- All writes are validated server-side; role checks are enforced on the API,
  not just hidden in the UI.

## API overview

`POST /api/auth/login|logout` · `GET /api/auth/me` · `POST /api/auth/change-password`
`GET|POST|PUT|DELETE /api/minerals|warehouses|sites|customers|equipment`
`GET /api/inventory/stock` · `GET|POST /api/inventory/movements` · `POST /api/inventory/transfer`
`GET|POST /api/production` · `GET|POST|PUT /api/orders` (+ `/confirm /revert /fulfill /cancel /invoice`)
`GET|POST /api/invoices` (+ `/payments /void`) · `GET|POST|PUT /api/shipments` (+ `/status`)
`GET|POST /api/expenses` (+ `/approve /reject`) · `GET|PUT /api/budgets`
`GET /api/dashboard` · `GET|POST|PUT /api/users` (admin)
