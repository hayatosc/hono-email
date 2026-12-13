# Report: agent-facing prose → code (2026-12-12/13)

The root instructions went from 6,275 bytes to 101 bytes (about 1,570 → 25 tokens per session). What they said is now either a lint check or gone. A blinded ablation found no measurable benefit from the longer texts on a real task.

## 1. Inventory and classification

Agent-facing text before: 4 tracked files plus 2 symlinks, 7,153 bytes of real text. There were no skills, cursor rules, plan folders or PR snapshots.

| File                                                 |  Bytes | Last change | Incoming refs | Class                                                                                                                | Outcome                      |
| ---------------------------------------------------- | -----: | ----------- | ------------: | -------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `AGENTS.md` (+ `CLAUDE.md` symlink)                  |  6,275 | 2026-12-11  |   auto-loaded | mixed, see below                                                                                                     | 101 bytes                    |
| `docs/AGENTS.md` (+ `docs/CLAUDE.md` symlink)        |    878 | 2026-06-25  |   auto-loaded | restates Astro docs (generated boilerplate)                                                                          | deleted                      |
| `.codex`, `examples/cloudflare-vite-tailwind/.codex` |      0 | 2026-04-19  |             0 | dead (empty files, committed by accident; `.gitignore` covers `.codex/`)                                             | deleted                      |
| `CONTRIBUTING.md`                                    |  2,980 | 2026-12-06  |             0 | human setup guide; its Starlight pin rationale is an external constraint already enforced by `check-repo-invariants` | kept (opened in 4 of 9 runs) |
| `tools/formal/*/README.md` (4)                       | 10,870 | 2026-12-08  |             0 | specs for the Quint models (why/invariants); not auto-loaded                                                         | kept (opened in 0 of 9 runs) |

Claims in the old `AGENTS.md`:

| Claim                                                               | Class                                                                                          | Action                                                                                                                                                        |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project overview of 3 packages                                      | restates package.json/README                                                                   | deleted                                                                                                                                                       |
| Entry points list                                                   | restates `exports`; was stale (missing `aws-ses`, `void`, `testing`; audit D1)                 | deleted; `check-docs-and-tests.mjs` now fails on any documented import that is not exported                                                                   |
| Render flow, key directories                                        | restates code                                                                                  | deleted                                                                                                                                                       |
| Strict-mode notes                                                   | restates code and `docs/.../core/strict-mode.mdx`                                              | deleted                                                                                                                                                       |
| `mise run ci`, command list                                         | restates package.json scripts                                                                  | deleted                                                                                                                                                       |
| "Use `bun run test`, never `bun test`"                              | trap                                                                                           | kept in the pruned set B; dropped by the ablation (no run used bare `bun test` at the root)                                                                   |
| Comment policy, no suppressions                                     | already enforced (`no-redundant-comments`, `no-inline-suppressions`, `check-suppressions.mjs`) | deleted                                                                                                                                                       |
| "Update/add colocated tests"                                        | enforceable                                                                                    | new check: every `packages/*/src` module needs a colocated test. The 33 untested today are frozen in `tools/lint/untested-modules.txt`, which can only shrink |
| "Keep README examples aligned with exported entry points"           | enforceable                                                                                    | same new check (documented import specifiers vs `exports`)                                                                                                    |
| Rules table (`tokenizeHtml`, error classification, `addressToPath`) | already enforced by lint rules                                                                 | pointers kept in B, dropped by the ablation                                                                                                                   |

The new check also rejects tracked `plans/` and `archive(s)/` folders, so plans stay in the issue tracker and git history stays the archive. No instruction told agents to write plan files or per-PR summaries, so there was nothing to remove. There are no open issues, and no deleted plan held unshipped work. The deferred audit items are tracked only in `AUDIT-20261212.md` (see its summary); I created no issues.

## 2. Ablation

Pre-registered before any run, in `~/claude-ablation-20261212/hono-email/PREREGISTRATION.md`:

- Task: real deferred audit item C2 (sanitized Markdown task lists and `<picture>` break strict mode).
- Score (0–10): 6 automated points (3 hidden probes, lint, typecheck plus test, a colocated test changed) and 4 points from a blind judge (root cause 0–2, simplicity 0–2).
- Prune rule: drop the larger set unless its median beats the next smaller set by at least 2 points.

Setup:

- Conditions: A is the original texts, B the pruned router (1,381 bytes), C one line (101 bytes).
- Snapshots: `git archive` of the same commit with the audit notes removed, a fresh one-commit git repo, and neutral shuffled directory names `w01`…`w09`.
- Runs: `claude -p` with the default model and 3 replicates per condition.
- Judge: codex (a different model family). It saw only `change.diff` under a random letter.

| Condition | Scores (total/10) | Median | Median cost | Median diff lines | Notes                                |
| --------- | ----------------- | -----: | ----------: | ----------------: | ------------------------------------ |
| A full    | 9, 10, 9          |      9 |       $0.43 |                71 |                                      |
| B pruned  | 9, 9, 8           |      9 |       $0.58 |                89 |                                      |
| C minimal | 9, 9, 8           |      9 |       $0.63 |                60 | one run failed typecheck (see below) |

Decision under the rule: A does not beat B by 2, and B does not beat C by 2, so C is kept (commit 9ad18aa).

Transcript audit (tool calls only; AGENTS.md/CLAUDE.md always arrive through the system prompt, so they are never "opened"):

- `CONTRIBUTING.md`: 4 of 9 runs.
- `tools/lint/check-docs-and-tests.mjs`: 3 of 9.
- `tools/formal/*/README.md`: 0 of 9.
- `AGENTS.md` was read by tool once (w06, condition C).
- No run wrote a regex HTML scanner, and lint passed in 9 of 9, so the lint rules did the work the rule pointers were meant to do.

Where extra text helped or hurt: no difference beyond noise. The one automated failure was in C (w06): it never ran `bun run typecheck`, which the one-line text does not mention, and an `exactOptionalPropertyTypes` error slipped through. That is 1 case in 9, an observation, not a pattern. I did not add prose for it. If it recurs, the fix is a check, for example running typecheck inside `bun run lint`.

The best replicate's fix (w07, 10/10, condition A) was applied to the repo as d441873 after review, with one brittle assertion removed. This closes audit C2.

## 3. Numbers before → after

| Measure                                 | Before |                                                 After |
| --------------------------------------- | -----: | ----------------------------------------------------: |
| Agent-facing files (excluding symlinks) |      4 |                                                     1 |
| Bytes auto-loaded at the repo root      |  6,275 |                                                   101 |
| Bytes auto-loaded under `docs/`         |  7,153 |                                                   101 |
| Prose rules that are now checks         |      0 | 3 (documented imports, colocated tests, plan folders) |
| `bun run test`                          |  1,255 |                              1,261 passing, 0 failing |

## 4. Not verified / limits

- Only one task: it exercised Markdown and strict mode, not adapters. The removed pointers to delivery semantics and error classification were therefore never tested on adapter work; lint still enforces error classification and address parsing.
- Ceiling effect: 8 of 9 runs scored 9 or 10. A harder task, or more replicates, could reveal differences that 3 per condition cannot.
- Isolation was incomplete. `--setting-sources project,local` still loaded the global user `~/.claude/CLAUDE.md` (one run used `rtk proxy`). The leak was equal across conditions.
- Two earlier batches hit the account usage limit and were discarded entirely; their snapshots were rebuilt from scratch (`invalid-run1/`, `invalid-run2/`).
- The probe grader first mis-scored every run as 0 because bun prints no per-test pass lines without a TTY. I caught it with a manual run, fixed the grader to use exit codes per probe, and re-scored.
- The judge is a single codex call per diff with no repeated sampling.
