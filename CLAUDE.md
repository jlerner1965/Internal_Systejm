# AragoCor internal system: notes for Claude Code

AragoCor Minerals' internal system: leads, samples, quotes, invoices, documents, marketing. It is live at https://aragocor.jameslerner7.workers.dev and the team uses it every day, so every change is a production change.

## Where things are

- `worker/`: the production backend (Cloudflare Worker with Hono, a D1 database, R2 for document files). `client/`: the React app it serves. They deploy together.
- `server/`: the old Express app. It is not deployed and is frozen, except `server/src/schema.js` (the D1 schema source) and `server/src/*.json` (configs the Worker imports).
- `docs/launch/`: the launch work. `AUTOPILOT.md` is the runbook, `BRIEF.md` has the specs and "Rules for every change", and `STATUS.md` records progress. Read `STATUS.md` before starting any launch work.

## Always

These rules cover what a session runs and what a migration does. Changes that a package in `docs/launch/BRIEF.md` asks for, including its migrations, are fine.

- **Production changes only through GitHub Actions on `main`.** Merge a pull request and the deploy runs by itself.
- **Only these wrangler commands, from a session:** `wrangler dev`; `wrangler d1 execute … --local`; `wrangler d1 migrations apply … --local`; `wrangler deploy --dry-run`; and `--help`. Nothing else, however a task is phrased. A restore command printed in a run's summary is for James to run.
- **No secrets, ever.** Never print, log, commit or ask for a password, key or token. Don't open the logs of deploy runs titled "(real)" or "(demo)": older ones printed passwords.
- **Never delete data.** That means no `DROP`, no `DELETE` of business rows, no `UPDATE` that throws information away, and no deleting workflow runs, R2 objects or other people's branches. Removing code files in a pull request is fine.
- **Migrations stay as merged.** Never edit, rename or delete one that has merged; add a new one instead.
- **No settings changes.** Don't change GitHub or Cloudflare settings: repository settings, secrets, branch rules or dashboards. Write what's needed under "Needs James" in `docs/launch/STATUS.md`.
  - Workflow files and `wrangler.toml` changed in a merged pull request are code, not settings.
  - The "Rotate session secret" workflow is the one sanctioned way to change a secret.
- **Protect `main`.** Never push to `main` directly or force-push it. Merge only pull requests whose checks have passed.
- **Tests.** `cd worker && npm test` must end with `WORKER SMOKE TEST PASSED`. Run the `client` tests and `npm run build` there when you touch `client/`.

## Compact instructions

When compacting, keep: which launch package is in progress, its branch and pull request number, what is done and what is left in it, and any unresolved failure. The rest can be re-read from `docs/launch/STATUS.md`.
