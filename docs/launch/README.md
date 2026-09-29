# Launch fixes: how to hand them to Claude Code

This folder turns the launch-readiness audit (29 Sep 2026) into work Claude Code can do, one pull request at a time.

| File | What it is |
|---|---|
| `BRIEF.md` | The instructions: rules for every change, what James does himself, then work packages WP-1 to WP-12 (before the 15 Oct launch) and A1 to A10 (after it). |
| `PROMPTS.md` | The exact prompt to paste into Claude Code for each package, in order. |
| `patches/` | Two ready changes: the v2 look (`aragocor-ui-restyle-v2.patch`, used in WP-12) and the new invoice, quote and data-sheet templates (`aragocor-documents-v2.patch`, used in WP-11). Both apply cleanly to commit `2fe80dc`. |
| `notes/` | The detailed audits behind every finding, the independent verification, and the screen review. |
| `design/` | The decided design direction (`SPEC.md`), mock-ups (open the .html files in a browser), a specimen sheet, and notes on both patches. |

## Step 1: this folder is in the repo

It lives at `docs/launch/` on `main`, so every Claude Code session can read it.

## Step 2: do your own items first

Read "James does these" in `BRIEF.md`. Items 1 and 2 (delete the old deploy runs, change passwords, rotate the secrets, move to the $5 Workers plan) should happen before any code work.

## Step 3: one Claude Code session per work package

`PROMPTS.md` has the exact prompt for each package, in order, ready to paste into a new Claude Code session on this repository: 0 (optional baseline), 1, 2, 3, 4a, 4b, 5 to 10, then 11 once the unit and payment details are decided, then 12.

After each pull request: review it, merge it, then run **Deploy to Cloudflare** from `main` in GitHub Actions. If the PR put anything in `worker/patches/live.sql`, deploy first, then run the "Follow-up after a database change" prompt from `PROMPTS.md` and merge that too.

## Tips

- Keep sessions to one package. WP-4 builds on WP-3, so merge WP-3 first.
- If a package is too big for one session, ask for the first half ("do the rounding and the payment race from WP-4") and continue in a second session.
- The audit doc is the plan for people (decisions, dates, status); this folder is the plan for the code. Tick the fix list's Status in the doc as PRs merge.
