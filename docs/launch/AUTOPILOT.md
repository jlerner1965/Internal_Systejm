# Launch autopilot

This is the runbook for a Claude Code session that carries out the launch work in `BRIEF.md` from start to finish. For each package it builds the change, tests it, has it reviewed, merges it, lets the deploy run, checks the result, and moves on. James starts it with one prompt (`PROMPTS.md`) and pastes the same prompt again to resume. Progress lives in `STATUS.md`, so a new session can pick up where the last one stopped.

`CLAUDE.md` at the repository root holds the rules that always apply. `BRIEF.md` holds the package specs and "Rules for every change". This file says in what order and how.

## 1. At the start of every session

1. Read `CLAUDE.md`, this file, `STATUS.md`, and "Rules for every change" in `BRIEF.md`.
2. **Check whether another session is working.** Every autopilot pull request is titled `Launch · …`, and it is opened as soon as a package starts, marked "(building)" until it is ready. List the open ones.
   - If one had a push or comment in the last 2 hours, another session is probably running: say so and stop.
   - If one is open but idle for longer, or James's message says the previous session ended, take it over (section 9).
3. **Check what this session can do.** Use read-only checks, and fill in "Session capabilities" in `STATUS.md`:
   - Can it push a new branch, or only the branch the environment gave it?
   - Can it push changes to files under `.github/workflows/`? GitHub refuses those without workflow permission. Claude Code sessions have changed this repository's workflows before, but check.
   - Can it open a pull request?
   - Can it merge one? Look at the token's or tool's permissions; don't test by merging.
   - Can it read workflow runs, their jobs and check-run annotations?
   - Can it start a workflow? Don't test by starting one.
   - Can it run `npm ci`? If not, rely on the Test check in CI, and say so in each pull request.

   Use `gh` if it is installed and signed in. Otherwise use the GitHub REST API with the token the environment provides (often `$GH_TOKEN` or `$GITHUB_TOKEN`), or the session's GitHub tools. Never print the token.
4. **Pick the mode.**
   - *Full:* the session can open and merge pull requests and read runs. Everything below runs without James.
   - *Assisted:* the session can open pull requests but not merge them. At each merge, post one line in the chat, such as "#41 (WP-3) passed its checks: please merge it with 'Create a merge commit', then reply 'merged'", and wait. Everything else stays automatic.
   - If the session can't push, can't open a pull request, or can't change workflow files (WP-1 and WP-6 need that), stop and tell James exactly which access is missing.

   If James's message says he wants to merge each pull request himself, use Assisted even when Full is possible.
5. **Working branch.** Use one branch for the whole run.
   - If pushes are limited to the branch the environment assigned, use that one; otherwise use `launch/autopilot`.
   - If the branch already exists with an open `Launch ·` pull request, keep it and continue that pull request (section 9).
   - Otherwise, create it from `origin/main`.

## 2. Run order

Phase 1 runs now and must finish before the Google Ads launch on 15 Oct 2026.

| # | Package | Why it comes here |
|---|---|---|
| 1 | WP-1 Deploy safety and automatic deploys | Everything after depends on it: tests on every pull request, deploy on merge, migrations, a health check that tests the database, rollback |
| 2 | WP-12 The v2 look | The patch applies cleanly to today's `client/`, and later packages then build in the new style |
| 3 | WP-11 Documents, "How to pay", ton unit | Its patch also applies cleanly now. Unit and payment details become settings, so nothing waits on a decision. Tell James the moment it deploys (see the brief) |
| 4 | WP-2 Customer email and upload lockdown | Must merge before James adds the Resend key |
| 5 | WP-3 Quote → invoice | WP-4 builds on it |
| 6 | WP-4a Invoice integrity, part 1 | The split between 4a and 4b is given in `BRIEF.md` |
| 7 | WP-4b Invoice integrity, part 2 | |
| 8 | WP-5 Website lead intake | |
| 9 | WP-6 Sign-in hardening | Then James can turn on Cloudflare Access |
| 10 | WP-7 Know when something breaks | |
| 11 | WP-8 A copy outside Cloudflare | |
| 12 | WP-9 Google Ads page and sync | James pastes the Ads script into Google Ads again after it deploys |
| 13 | WP-10 Billing address | |
| 14 | Wrap-up | Rotate the session secret, final `STATUS.md`, summary for James (section 7) |

If a package grows past what one review can check (roughly 1,500 changed lines), split it the way WP-4 is split. Ready-made patches and font files don't count towards that. If WP-11 is split, the server guard ships in the same pull request as the new templates.

Pull request titles: `Launch · WP-N · <package name>`; a fix-forward is `Launch · WP-N · fix: <what>`; the wrap-up is `Launch · Wrap-up · <what>`.

Phase 2 (A1 to A10) starts after the launch (section 8).

## 3. The loop for each package

Skip packages marked Done in `STATUS.md`.

1. **Sync and open the pull request.**
   1. Run `git fetch origin`, then `git merge --ff-only origin/main`. If that fails (a squash merge, say), run `git merge origin/main` instead. Never force-push.
   2. In `STATUS.md`, record the previous package's result (state, pull request, deploy run, date), and set this package to "In progress". Commit and push.
   3. Open the pull request to `main`, titled `Launch · WP-N · <package name> (building)`.
2. **Read.** Read the package in `BRIEF.md`, and the notes it cites where something is unclear. Line numbers drift, so search for the quoted code.
3. **Build.** Change only what this package covers, following "Rules for every change". Use sub-agents for wide searches to keep your own context small.
4. **Test.** Run the checks that apply, and add the tests the package lists. Fix until everything passes.
   - Always: `cd worker && npm test` (it must end with `WORKER SMOKE TEST PASSED`).
   - When `client/` changed: `cd client && npm test && npm run build`.
   - When a shared file changed: `cd server && npm test`.
   - Once WP-1 has added it, and whenever you add a migration: `cd worker && npm run check:migrations`.
5. **Independent review.** Start a sub-agent that hasn't seen your work. Give it:
   - the package text from `BRIEF.md`;
   - "Rules for every change";
   - `git diff origin/main...HEAD`.

   Ask it to report only real problems, each with a file and line: bugs, requirements the diff misses, broken rules (money computed on the server, California dates, server-side role checks, additive migrations, secrets, help text), and missing tests. Fix what is real. In the pull request, list anything you chose not to change and why.
6. **Ready for review.** Push, remove "(building)" from the title, and write the description: follow Rule 8 of the brief, then add the review's findings and what you did about them. While this pull request is open, push nothing else to the working branch except fixes to it. In Assisted mode, don't start the next package until James says it merged.
7. **Checks.** Poll every 60 seconds until the Test check finishes (30 minutes at most).
   - If it fails, find out why from the check-run annotations through the API (or the logs, if you can download them). Fix, push and wait again.
   - If no Test check has started after 5 minutes, read the pull request's `mergeable`. If it is `false`, merge `origin/main` into the branch, keep both sides, push, and wait again. If it isn't `false`, stop: Actions may be out of minutes or switched off, and James has to look.
   - A timeout counts as a failed round. After three failed rounds on one package, mark it Blocked and stop.
8. **Merge.** In Full mode, merge with a merge commit, pinned to the commit the checks passed on: `PUT /repos/{repo}/pulls/{n}/merge` with `{"merge_method":"merge","sha":"<tested head>"}`. In Assisted mode, ask James. Never merge while a check is failing or still running.
9. **Deploy.** Merging starts "Deploy to Cloudflare" on `main` by itself. A merge that only changes `docs/**`, Markdown files or `worker/ROTATE_SESSION_SECRET` deploys nothing.
   1. Find the run: `GET /repos/{repo}/actions/workflows/deploy-cloudflare.yml/runs?head_sha=<merge sha>&event=push`. Allow 3 minutes for it to appear.
   2. Poll every 60 seconds until it finishes (30 minutes at most). Then read its jobs and steps (`GET /repos/{repo}/actions/runs/{id}/jobs`) and the annotations.
   3. What the result means:
      - **Succeeded:** Verify passed, and `/api/health` reported this merge's commit. Move on.
      - **Failed or cancelled before "Deploy Worker":** the live Worker didn't change.
        - If the Test or Build client step failed, and the cause is clear, fix forward once in a new pull request through this same loop.
        - If the Migrations or Schema step failed, stop: the live database may be half-changed. Write down the error and the restore point the run printed.
      - **Failed or cancelled at or after "Deploy Worker":** the Rollback step must show success. Then fix forward once if the cause is clear; otherwise mark the package Blocked and stop. If Rollback is missing, skipped or failed, stop at once and tell James that the live Worker may be broken and must be rolled back in the Cloudflare dashboard.
   4. Migrations that already ran stay applied. They only add, so the previous Worker version keeps working with them.
10. **Go on to the next package.**

## 4. When to stop, and when to skip and carry on

Stop the run, and explain why in the chat and in `STATUS.md`, when:
- a deploy's Migrations or Schema step failed;
- a Rollback step didn't succeed;
- a deploy failed and the fix-forward failed too;
- checks still fail after three rounds on one package, or never start;
- anything suggests live data is wrong or at risk;
- the next package can't start without something only James can provide.

Skip one item (not the whole package), record it under "Needs James" in `STATUS.md` and carry on, when:
- the brief and the code disagree and the choice affects money, permissions or what a customer sees;
- an item needs a decision nobody has made, and the defaults in section 5 don't cover it;
- an item would need a change a migration can't make additively (a CHECK constraint, say).

Carry on without asking when the brief's intent is clear even though the code has moved. Say what you did in the pull request.

## 5. Defaults (James can change them later in the app)

- **Ton unit (WP-11):** a setting on Settings → Brand, defaulting to metric ton (today's maths). James switches it if AragoCor prices in short tons.
- **Payment details, tax note, invoice footer (WP-11):** fields on Settings → Brand, left empty. The server refuses to issue an invoice document until the payment details are filled in.
- **Password hashing (WP-6):** 100,000 PBKDF2 iterations. Workers Paid is active, and Workers refuses more than 100,000.
- **Google Ads conversion status rename (WP-9, L3):** skipped until after the launch.
- **Cloudflare Access, retiring the shared `admin` login, off-site storage:** James's decisions. Make the code ready and put the steps under "Needs James".

Add every default you apply to "Decisions taken by default" in `STATUS.md`.

## 6. Working with GitHub from a session

`{repo}` is `jlerner1965/Internal_Systejm`. The REST endpoints you'll need:

| Action | Endpoint |
|---|---|
| Open a pull request | `POST /repos/{repo}/pulls` |
| Rename a pull request, edit its description | `PATCH /repos/{repo}/pulls/{n}` |
| List checks for a commit | `GET /repos/{repo}/commits/{sha}/check-runs` |
| Read a check's annotations | `GET /repos/{repo}/check-runs/{id}/annotations` |
| Merge a pull request | `PUT /repos/{repo}/pulls/{n}/merge` with `{"merge_method":"merge","sha":"<tested head>"}` |
| Find the deploy run for a merge | `GET /repos/{repo}/actions/workflows/deploy-cloudflare.yml/runs?head_sha={sha}&event=push` |
| List a run's jobs and steps | `GET /repos/{repo}/actions/runs/{id}/jobs` |
| Start a workflow | `POST /repos/{repo}/actions/workflows/{file}/dispatches` with `{"ref":"main"}` |

A cloud session often can't download run logs (the log storage host is blocked) and can't reach the live site. That is why WP-1 makes every failing workflow step write a one-line reason as an annotation, and why the deploy's Verify step checks the live site rather than the session.

## 7. Wrap-up (row 14)

1. **Rotate the session secret.** Do it between 18:00 and 06:00 California time, or ask James first, because it signs everyone out.
   - If this session can start workflows, start "Rotate session secret".
   - Otherwise, in a pull request titled `Launch · Wrap-up · rotate session secret`, write today's date into `worker/ROTATE_SESSION_SECRET` (creating the file the first time). Merging it runs the rotation.
   - Confirm the rotation run succeeded, then say in `STATUS.md` and in the chat that everyone has to sign in again.
   - This comes last because rotating only helps once everyone has changed their go-live password (sessions survive a password change until A2).
2. **Final status.** Open a docs-only pull request for `STATUS.md`, titled `Launch · Wrap-up · final status`, and merge it (it doesn't deploy). It lists:
   - every package with its state, pull request and deploy run;
   - "Needs James", with exact steps for whatever is left;
   - anything that was skipped.
3. **Summary for James.** Post a short summary in the chat: what is live, what is left for him, and anything blocked.
4. **Stop.** Nothing else merges before the launch on 15 Oct unless James asks: this is the launch freeze.

## 8. Phase 2: after the launch

Start phase 2 on or after 16 Oct 2026, or earlier if James's message says "Start phase 2 now." It uses the same loop, one pull request per item, with larger items split into several. The order:

1. A2 Sessions
2. A1 Audit trail
3. A6 Indexes and paging
4. A7 Forms and errors
5. A3 Security headers: report-only first. Switching to enforcing is its own pull request, at least a week later.
6. A8 Accessibility
7. A5 Migrations, part 2
8. A10 Clean-up
9. A9 Design phase 2: one pull request per record page or builder
10. A4 Company domain: only once James has set up the domain. The steps he needs are in `notes/engineering-and-operations.md`.

The after-launch specs are short, so put a short plan at the top of each pull request's description before building. Title them `Launch · A2 · Sessions` and so on.

## 9. Resuming

1. Read `STATUS.md`. The first package not marked Done is next.
2. If that package is **Blocked**, stop unless James's message says what has changed. If it does, first check the latest "Deploy to Cloudflare" run on `main`, then carry on.
3. If that package is **In progress**, look for its pull request (the title starts `Launch · WP-N`):
   - Merged: check its deploy (loop step 9), then record it.
   - Open, still "(building)": carry on from loop step 2, keeping what is already on its branch.
   - Open and ready: carry on from loop step 7.
   - None: start from loop step 1. Reuse any pushed work on the old branch if it's usable.
4. Never redo a merged package. Fix forward instead.
5. **Taking over a pull request from another session.** If you can push to its branch, continue there. If you can't (a cloud session may be able to push only its own branch), apply its commits to your branch, open a new pull request, and close the old one with a comment linking to the new one.
