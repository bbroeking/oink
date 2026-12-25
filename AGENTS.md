# Tickle the Pig — Codex project notes

Single-developer React Native 0.86 / Expo 57 game with Supabase backend. Ships to iOS via TestFlight / App Store. Notes here orient Codex and other agent sessions in this repo; the domain glossary lives in `CONTEXT.md` next to this file. Keep shared invariants aligned with `CLAUDE.md`.

## North Star & Design Taste

- **`SKILL.md` (repo root)** is the product charter (**Connect · Collect · Contend**). Run product, design, content, or economy changes through its decision lens and append major decisions to `SKILL.md`'s decision log.
- **`docs/design/taste-standard.md`** is the visual craft lens. TTP's "slop" is governance erosion — bypassing tokens in `constants/theme.ts` (`WHIMSY`, `FONTS`, `RADII`, `SPACE`, `TYPE`, hard shadows) or shared primitives (`Sticker`, `Button`, `SectionHeader`, `EmptyState`/`LoadingBeat`, `Glyph`/`Icon`). Enforce `eslint-plugin-ttp` rules; never inline raw hex/size/radius/pad literals or `SPACE + n` arithmetic.
- **No raw emojis in UI.** Use `Glyph`/`Icon` components, `HAT_IMAGES` art, or painted icons — never raw emoji characters in player-facing screens.

## Cosmetic Art & Placement

- **`tools/placement_studio.py`** (`http://127.0.0.1:8124/`, `npm run accessory:studio`) is the single writer for cosmetic placement: item `RelSpec`s → `constants/hat_rel.generated.ts`, pig anatomy anchors → `PIG_FRAME_ANCHORS` in `constants/hats.ts`. Do not hand-edit `constants/hat_rel.generated.ts`; follow `.agents/skills/pig-accessory-placement/SKILL.md` and `docs/placement-process.md`.
- **`tools/regen_studio.py`** (`http://127.0.0.1:8131/`) regenerates item art via Codex CLI ImageGen (`codex exec --enable image_generation`, prompt via stdin). Keep flat-sticker front silhouettes and fidelity-first revisions.

## Build + Ship

- **Every distributable build follows `docs/RELEASE_CHECKLIST.md`.** This means any local production-profile IPA/AAB, TestFlight build, Play-track build, or App Store/Play release build. Before invoking EAS: classify the build, create its changelog, run and record the applicable preflight gates, and state any unchecked/manual gates. Give the user a short pre-build gate report before invoking EAS; do not silently start a distributable build. Afterward: record the actual build number, rename and inspect the artifact, update the changelog with the result, and report remaining upload/device/manual gates.
- **Release candidates use the stricter RC lane.** Treat the build as an RC whenever the user says "release candidate", "RC", "candidate for release", or otherwise identifies the binary as the one intended for store release. Complete the RC-only gates in `docs/RELEASE_CHECKLIST.md`, preserve exact source provenance, test the exact TestFlight/Play-installed binary, and wait for an explicit go/no-go. Any code, asset, configuration, entitlement, or migration change after an RC is built rejects that RC and requires a new incremented build.
- **Local builds only + Sentry token.** Run `eas build --local --platform ios --profile production` (cloud quota fills up). Export `SENTRY_AUTH_TOKEN` first (`set -a; source .env.sentry-build-plugin; set +a`) because `.env.sentry-build-plugin` is gitignored and absent from EAS's packed checkout — missing it kills the build at dSYM upload after consuming a build number.
- **Metro needs 16 GB heap & `--lan`.** Prefix `npx expo start`, `expo run:ios`, or `eas build` with `NODE_OPTIONS="--max-old-space-size=16384"`. Prefer `--lan` over `--localhost` (which can bind only `::1` while the simulator requests `127.0.0.1`), and pass `--clear` if Metro holds a stale file map after switching branches.
- **Simulator auth needs embedded entitlements.** Do not use `CODE_SIGNING_ALLOWED=NO` for simulator builds intended to test Apple sign-in. After installing, run `python3 scripts/verify-ios-simulator-auth.py`; a successful compile alone does not verify this. See `docs/ios-simulator-auth.md`.
- **iOS AppIcon dual copy.** `ios/ttp/Images.xcassets/AppIcon.appiconset/` overrides `app.json` icon in native builds; update both when changing the app icon.
- **CocoaPods occasionally null-byte-flakes.** When pod install fails: `cd ios && pod cache clean --all && rm -rf Pods Podfile.lock && COCOAPODS_DISABLE_STATS=true pod install`.
- **Upload via Transporter, never `eas submit`.** After `eas build --local`, rename the artifact to `build-N.ipa` and run `open -a Transporter build-N.ipa`. Apple-ID sign-in + Deliver click stay with the user.
- **Write the build changelog BEFORE building.** Convention: `docs/builds/YYYY-MM-DD-build-N.md`.
- **Queue every large change for post-release verification.** Database/economy, native/runtime, auth/IAP/notification/deep-link, major player-system, and broad platform changes must be added to `docs/release-followups.json` while they are authored (`npm run release:followups -- enqueue ...`). Attach each entry to the first distributable build that contains it. Do not mark it notified until that version is confirmed live on the public store. See `docs/release-followups.md`.

## React Native / Fabric & App Architecture Invariants

- **Fabric overlays swallow touches.** On RN 0.86 New Architecture (Fabric), full-screen absolute background/overlay layers swallow all taps unless `pointerEvents="none"` is set. Never wrap a `ScrollView` inside an ancestor `Pressable` (it breaks slow drags on Fabric).
- **Server-authoritative config over bare constants.** Game-rhythm and tuning parameters must be server-fetched config with compiled offline fallbacks (`utils/configCell.ts` / `useFeatureFlags`), never bare client-only constants.

## Database & Supabase

- **DB pushes require explicit user "go".** Never run `npm run db:push` or `npx supabase db push` autonomously. Wait for the user to say "push it now" or equivalent before applying a migration.
- **Never pass `--include-all` to `supabase db push`.** Permanently held dark-feature migrations live locally and must remain unapplied. Before editing or pushing migrations, pin CLI v2 (`npx -y supabase@2 migration list --linked` and `npx -y supabase@2 db push --linked --dry-run`) to catch parallel-session pushes and set aside unrelated pending files during a push.
- **Non-interactive Supabase auth.** Never run interactive `npx supabase login` in agent shells (fails with `NonInteractiveError`). Source `.env.supabase` (`SUPABASE_ACCESS_TOKEN`) for linked CLI reads, or query public tables read-only via PostgREST.
- **Migration filenames & SQL footguns.** Filenames are `YYYYMMDDHHMMSS_description.sql` and must sort alphabetically *after* the latest applied migration (no timestamp prefix collisions). Run `npm run db:check-migrations -- <file.sql>` before pushing:
  - **Carry-latest-def:** before `CREATE OR REPLACE FUNCTION`, diff against the latest migration defining that function (`grep -rln "FUNCTION public.<name>" supabase/migrations | sort | tail -1`) so later features aren't silently deleted.
  - **Admin-gated announcements:** never call `public.send_system_announcement(...)` from a user-facing RPC (it raises `admin_only` and rolls back non-admin transactions). Inline `INSERT INTO public.system_announcements (...)` instead.
  - **`SECURITY DEFINER` hardening:** always include `SET search_path = public` and `REVOKE ALL ON FUNCTION public.<name>(...) FROM PUBLIC, anon;` (unless explicitly allowlisted).
- **Local DB validation (`pg_cron` wall).** `npx supabase db reset` fails at `20260579000000_judgement_day_cron.sql` (`pg_cron`). Validate migrations with `bash scripts/db-harness/run.sh` (requires `colima start` + Docker).

## Testing, Quality Loop & Worktrees

- **Non-interactive Jest.** `npm test` runs `jest --watchAll` and hangs non-interactive agent shells. Always use `npm run test:once` (or `npx jest --watchAll=false --runInBand <path>`).
- **Layout + API quality loop.** Use `npm run quality:loop` while changing player-facing layouts or server/API contracts, `npm run quality:check` before handing off, and `npm run quality:check:full` for the local release-grade gate (verification only — never authorizes a DB push or build). When inspecting `npm run test:quality` failures, read the full `AssertionError` block rather than keyword-grepping partial lines.
- **Worktree gotchas.** Fresh worktrees lack local `node_modules` and gitignored `expo-env.d.ts` (run `pnpm install` and copy `expo-env.d.ts` if `tsc` reports Expo type errors). Use `npm run scorecard -- --json` or `npm run scorecard -- --dry-run` for read-only design-system checks so `docs/design/audit-2026-09/02-conformance-scorecard.md` isn't mutated unintentionally. Run `npm run evals` to verify repo docs, skills, and scripts against mined agent failure cases.

## Delegation and Model Preference

- Prefer sub-agents for concrete, independent work that can run in parallel; keep integration decisions and final verification with the lead agent.
- **Prefer non-Astra sub-agents.** Default to `gpt-5.6-sol` for substantial implementation, design, and review; use `gpt-5.6-terra` or `gpt-5.6-luna` for appropriately bounded work. Select the model explicitly rather than inheriting an Astra lead's model. Use the supported context-fork mode for model overrides. If those models are unavailable, choose another available non-Astra model. Reserve Astra delegation for a specific user request or a documented need that the non-Astra agents could not resolve.
- Give each sub-agent clear file ownership and acceptance criteria. Do not have several agents edit the same file concurrently. User-owned build chats remain separate from temporary sub-agents; create a new chat only when the user asks for one.

## Agent Skills

### Issue tracker

GitHub Issues via the `gh` CLI, in `bbroeking/oink`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). The first four don't exist in the repo yet and will be created via `gh label create` on first triage-skill use. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. `CONTEXT.md` at the repo root captures the project's domain language + architectural seams; `docs/adr/` is created lazily when an architectural decision warrants recording. See `docs/agents/domain.md`.
