# Agent History Eval Suite (`oink`)

Reproducible regression eval suite built from recurring real-world agent failures mined from local `~/.claude`, `~/.codex`, `~/.t3`, and `~/.gemini` session histories and git/PR logs for `bbroeking/oink`.

## Quick start

```bash
node evals/run.mjs              # Run all eval cases and print the score table
node evals/run.mjs --verbose    # Include per-assertion details
node evals/run.mjs --json       # Machine-readable JSON report
node evals/run.mjs --case 02    # Run only matching case IDs
```

Zero external npm dependencies are required — the harness runs with Node 22+ and `python3` even inside a fresh git worktree before `pnpm install`.

## Structure

- `evals/cases/*.json` — Structured failure cases (id, focus area, mined evidence, prompt/scenario, and deterministic grading assertions).
- `evals/checks/index.mjs` — Assertion & behavioral test runners (doc rubrics, script execution, synthetic Mach-O / SQL / Docker fixtures, skill-sync checks).
- `evals/run.mjs` — CLI runner that executes every case and prints a pass/fail score table.

## Adding a new eval case

1. Add a new JSON file in `evals/cases/NN-short-slug.json` following the schema of existing cases.
2. Reference the exact local session/git evidence and target files (`AGENTS.md`, `CLAUDE.md`, `.agents/skills/*`, `scripts/*`, etc.).
3. Add deterministic `checks` (supported check types are documented in `evals/checks/index.mjs`).
4. Run `node evals/run.mjs --case NN --verbose` to verify the failure reproduces before fixing it, then re-run after your fix.

## Cases covered

| ID | Focus | Failure mode mined from history |
| --- | --- | --- |
| `01-rn-jest-noninteractive` | React Native / Expo | `npm test` launches `jest --watchAll` and hangs non-interactive agent shells |
| `02-rn-sim-auth-fat-macho-and-bootstrap` | React Native / Expo + `scripts/` | `verify-ios-simulator-auth.py` rejects universal/fat Mach-O simulator builds; `collaborator-bootstrap.md` still recommends `CODE_SIGNING_ALLOWED=NO` and Expo 52 |
| `03-rn-eas-local-sentry-token` | React Native / Expo | `eas build --local` drops gitignored `.env.sentry-build-plugin`, dying at Sentry dSYM upload after consuming a build number |
| `04-rn-fabric-and-ui-invariants` | React Native / Fabric | Hard-won Fabric/UI footguns (`pointerEvents="none"`, no emojis, server config over constants, Metro `--lan`, AppIcon dual copy) trapped in private Claude memory |
| `05-supabase-held-migrations-and-cli` | Supabase | `--include-all` footgun on held dark migrations, parallel-session `db push` races, interactive `supabase login` failures, `pg_cron` local reset wall |
| `06-supabase-sql-footguns-preflight` | Supabase + `scripts/` | `send_system_announcement()` admin-only rollbacks in user RPCs, stale `CREATE OR REPLACE` feature deletions, and unrevoked `SECURITY DEFINER` functions |
| `07-skills-agents-claude-sync` | `.agents/` + hooks | `.agents/skills/pig-accessory-placement` missing from `.claude/skills/`, duplicated non-symlink skill dirs, and `.codex/hooks.json` runtime integrity |
| `08-agents-claude-docs-parity` | `.agents/` + docs | Cross-agent drift between `AGENTS.md` (missing North Star/taste/placement) and `CLAUDE.md` (missing release checklist/followups/quality loop/sim auth) |
| `09-scripts-worktree-and-scorecard-safety` | `scripts/` | Worktree `ERR_MODULE_NOT_FOUND: typescript` crashes, `npm run scorecard` silently mutating tracked markdown, and partial-grep misreads of `test:quality` |
| `10-scripts-ship-and-db-harness-guardrails` | `scripts/` | `scripts/ship-ios.sh` missing 16 GB heap / Sentry token / release-checklist guard; `scripts/db-harness/run.sh` missing Docker/Colima preflight & bounded readiness wait |
