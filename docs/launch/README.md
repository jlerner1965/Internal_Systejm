# Launch fixes, run by Claude Code

This folder turns the launch-readiness audit (29 Sep 2026) into work that Claude Code does by itself: one pull request per package, each merged and deployed as it goes.

| File | What it is |
|---|---|
| `AUTOPILOT.md` | The runbook Claude Code follows: the run order, the loop for each package (build, test, review, merge, deploy, check), and when to stop. |
| `STATUS.md` | Progress so far, and "Needs James": the short list of things only a person can do. |
| `BRIEF.md` | The specs: rules for every change, WP-1 to WP-12 before the launch, and A1 to A10 after it. |
| `PROMPTS.md` | The one prompt to paste, plus a fallback for doing a single package by hand. |
| `patches/` | Two ready changes: the v2 look (WP-12) and the new invoice, quote and data-sheet templates (WP-11). |
| `notes/` | The detailed audits, the independent verification and the screen review. |
| `design/` | The decided design direction (`SPEC.md`), mock-ups and a specimen sheet. |

`CLAUDE.md` at the repository root points every Claude Code session here, and holds the rules that always apply.

## How to run it

1. **Do your part first (about 15 minutes).** Under "Before starting the autopilot" in `STATUS.md`:
   - delete deploy runs #11 and #12;
   - have everyone change their password;
   - roll the Cloudflare token.

   The Workers Paid plan is already done.
2. **Paste the prompt** from `PROMPTS.md` into a new Claude Code session on this repository.
3. **Leave it running.** It works through 13 packages, and each merge deploys by itself. If a deploy fails, the Worker rolls itself back. The autopilot then fixes the cause, or stops and tells you why. If the session ends, paste the same prompt into a new one.
4. **Do your other items when they come up.** The autopilot tells you, and lists them in `STATUS.md`:
   - bank details on Settings → Brand as soon as WP-11 deploys (third in the run), because invoice PDFs can't be issued until they're in;
   - the Resend key after WP-2;
   - Cloudflare Access after WP-6;
   - the off-site backup after WP-8;
   - pasting the Google Ads script into Google Ads again after WP-9.

## What it won't do, and why

- **It deletes nothing**, so the old run logs are yours to delete.
- **It never handles passwords or tokens.**
- **It doesn't change GitHub or Cloudflare settings.**
- **It never runs commands against the live Cloudflare account from its session.** Production changes only through the deploy workflow on `main`: after the tests pass, with the database changes rehearsed first, and with an automatic rollback if the live check fails.

If the session can't merge pull requests (some cloud sessions can only push their own branch and open pull requests), it asks you to press Merge on each one when its checks are green, and does the rest itself.

## Keeping the plan in step

The audit doc is the plan for people: decisions, dates and status. This folder is the plan for the code, and `STATUS.md` is the live record of what has shipped.
