# Inside the Towns HQ

A small private business resource, not a new publishing system.

## Purpose
Find existing research and source material, remember why business decisions were made, track sponsorship relationships, and see the current state of Inside the Towns without maintaining another town database.

## First usable version
Run `node hq/server.mjs` from the repository root using Node 22.13+ and open http://127.0.0.1:4179. Records persist in an isolated SQLite file under `~/.inside-the-towns-hq/`. This is a local, single-user staging version, not an internet-facing service. Do not bind it to a public address. Use Export JSON to make a portable backup of metadata. Artifact records link to files or documents; they do not yet upload file bytes.

## Scope and boundaries
- Inside the Towns website and its existing data registry remain authoritative. No publishing, deploy or write access from HQ.
- HQ owns only private business records: artifact metadata, notes/decisions, sponsor relationships, and eventually agreements and billing.
- One searchable catalog. No publishing approvals, duplicate town data, or expansion gates.
- Import current town and article status from read-only website repository exports rather than manually copying it. Historical Git history stays in GitHub.
- Borrow existing Worker/D1/R2 and React patterns only where useful. The local SQLite staging implementation intentionally avoids connecting to or modifying the old Cloudflare resources.
- Never import the former business's records, seed data, passwords, former customer files, bindings, or secrets.

## Before hosting
Create fresh HQ-only Cloudflare resources and identity controls, configure a distinct private address, and test authentication, authorization, backups/restoration, uploads and read-only integrations. Remove/disable the retired deployment path before any HQ merge to main that could trigger the old GitHub Action. Do not deploy this local server publicly. Keep this project's changes isolated to this repository.

## Next steps
1. Use the registry with actual research links and decisions; keep records exportable.
2. Add an automated read-only town/Article snapshot from the existing website registry; include source commit and last refresh.
3. Add private file uploads and backup/restore only when needed, then sponsorship agreements and reminders as actual sponsors arrive.
4. Add traffic/cost snapshots only from configured read-only sources. No fabricated counts.

Run tests: `node --test hq/server.test.mjs`.
