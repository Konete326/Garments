---
name: antigravity-pos-workflow
description: >-
  Coordinate focused, verified Antigravity tasks on D:\project\Garments\POS using
  Orchestrator, Swarm, goal mode, and runtime state checks. Use when planning,
  executing, resuming, or verifying POS slices. Don't use for pure HTML/CSS API
  lookups (use modern-web-guidance) or unrelated repositories.
---

# Antigravity POS Workflow

## Project Boundaries & Constraints
- **Target repo only:** Make all code and doc edits inside `D:\project\Garments\POS`.
- **Preserve Happy Hangers:** Treat `D:\project\Happy-hangers` as a read-only reference and legacy client source. Never modify its checkout or live database; preserve existing customer data, IDs, links, branding, and image URLs.
- **Keep theme & locale:** Preserve the current Corbel UI theme and Pakistan-first defaults (`PKR`/`Rs`, `Asia/Karachi`, `+92`).
- **Secrets isolation:** Keep secrets only in gitignored backend env files (`api/.env`). Never echo secrets in chat, logs, tests, screenshots, or Git, and never place them in `VITE_*` variables or frontend bundles.

## Mode & Skill Selection
- **Orchestrator (heavy tasks):** Use Orchestrator mode for multi-file architecture, per-tenant URI routing, compatibility preflights, or high-risk backend changes.
- **Swarm (`/swarm`):** Only start a swarm when explicitly requested and work splits into non-overlapping file ownership plus a verifier. Skip swarm for tightly coupled single-slice work and state why.
- **Goal mode (`/goal`):** Use for long-running objectives with explicit, testable completion criteria. Only one `/goal` is active at a time in a conversation (starting a new `/goal` cancels the active one).
- **Focused skills:** Load workspace or Google skills only when directly applicable (e.g., `modern-web-guidance`, `accessible-animation`, `unslop`, or relevant cloud skills) and note why used or skipped.

## Single-Task Gate & Resume / Cancel Checks
Complete and verify **one focused task** before starting the next. Before starting or resuming work, inspect live state:
1. Check running background processes via `manage_task` (`list`) and active subagents via `manage_subagents` (`list`).
2. Check workspace state with `git status --short` for partial or uncommitted edits from interrupted runs.
3. If a swarm is already active, inspect `swarm` `status` before adding or assigning work.

**Still-running task rule:** When a background task, subagent, swarm worker, or `/goal` is still running:
- **Do not** queue overlapping edits, spawn competing workers for the same scope, or issue a second `/goal` (which silently cancels the running goal).
- Wait for the active task to finish (or stop it explicitly first if cancelled by the user), reconcile any partial diffs shown by `git status --short`, and finish verifying that task before moving on.

## Evidence-Based Runtime & UI Verification
- After the final edit, run relevant local tests (`node --test ...`), `npm.cmd --prefix web run build` when `web/` changes, and `npm.cmd run check:attribution`.
- Verify UI or runtime behavior directly (live browser DOM, console, network, responsive layout) instead of claiming visual verification from bundle output alone.
- Classify any new MongoDB collections in `api/src/sync/collections.json` and run `node --test tests/sync-classification.test.js`.
- Never commit or push unless explicitly requested.

## Auto-Changelog & Update Rule
- Every user-facing feature or fix MUST automatically add a plain, non-technical shopkeeper English entry to `web/src/pages/ChangelogPage.tsx` and bump the Service Worker cache version in `web/public/sw.js` so `Update available` appears automatically.
