# Prompts for Claude Code

## Start or resume the autopilot

Open a new Claude Code session on this repository and paste the message below. If the session ends before the work is done, open a new session and paste the same message: it picks up from `docs/launch/STATUS.md`.

```
Run the launch autopilot for this repository. Read CLAUDE.md, then docs/launch/AUTOPILOT.md, and follow it from section 1.
Work through the run order one pull request at a time: build, test, independent review, merge, watch the deploy, record the result in docs/launch/STATUS.md, then go on to the next package. Don't wait for me between packages; stop only where AUTOPILOT.md says to.
Put anything only I can do under "Needs James" in STATUS.md, and tell me in the chat when one of those items becomes due.
```

Two optional lines you can add to the end of that message:

- To check each pull request yourself before it goes live, add: `Don't merge anything yourself: tell me when each pull request is ready and wait for me to merge it.`
- To start the after-launch work (A1 to A10) before 16 Oct, add: `Start phase 2 now.`

Before the first run, do the three items under "Before starting the autopilot" in `STATUS.md` (about 15 minutes).

## One package by hand (fallback)

Use this if you ever want a single package done outside the autopilot. Replace `WP-N` with the package.

```
Read CLAUDE.md and docs/launch/BRIEF.md, and do work package WP-N only, following "Rules for every change".
Run the tests until they pass, then open a pull request that lists what changed, the tests you added, each migration and what it does to live data, and anything left for me.
Don't merge it.
```
