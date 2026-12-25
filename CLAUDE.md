# Tickle the Pig — Claude Code project notes

Single-developer React Native 0.86 / Expo 57 game with Supabase backend (Expo 52 until build 175). Ships to iOS via TestFlight / App Store. Notes here orient Claude Code sessions in this repo; the domain glossary lives in `CONTEXT.md` next to this file. Keep shared invariants aligned with `AGENTS.md`.

## North Star

`SKILL.md` (repo root) is the product charter: **Tickle the Pig connects friends into herds, gives them things to collect, and gives the herd a race to run — together (Connect · Collect · Contend).** Consult it and run changes through its decision lens before any product, design, content, or economy decision. When we make an important such decision, append it to `SKILL.md`'s decision log (what we chose + which pillar it serves). (Charter rewritten 2026-07-07; the old charter/log live in git history.)

## Design taste

`docs/design/taste-standard.md` is the **craft lens** — the visual-quality companion to `SKILL.md`'s product lens. Consult it before any layout, component, color, type, spacing, or motion decision, and ask its two questions together: *which pillar does this serve?* and *would a designer who knows this game make this exact choice?* TTP's "slop" is **governance erosion** — the intentional tokens in `constants/theme.ts` (`WHIMSY`, `FONTS`, `RADII`, `SPACE`, `TYPE`, the sticker shadows) silently bypassed — not a generic-SaaS look. "Better frontend" means enforcing the taste that already exists. Reach for tokens, never inline a raw hex / size / radius / pad; use the shared primitives (`Sticker`, `Button`, `SectionHeader`, `EmptyState`/`LoadingBeat`, `Glyph`/`Icon`). Never use raw emoji characters in player-facing UI. Append important visual decisions to the standard's decision log.

## Cosmetic art regeneration

`tools/regen_studio.py` (→ `http://127.0.0.1:8131/`) reviews + regenerates item art through the Codex CLI ImageGen lane (`codex exec --enable image_generation`, prompt via stdin — `-i` is variadic and eats positional prompts). Master-detail UI: OK / Redo-with-prompt / Fresh / Decline / Undo / Deprecate per item, inline drag-to-place (saves through placement studio's save-rel endpoint — single writer stays intact), optional Rosie-as-reference attach. The flat-sticker law for worn items: front silhouette only, no wrap-around/back-of-head parts; "flat" means the camera angle, never the rendering — revise prompts must be fidelity-first or they strip the art's character. Deprecations maintain a rebuild-all `..._deprecate_items.sql`. Needs placement studio (8124) running for placement saves.

## Cosmetic placement

`tools/placement_studio.py` (→ `http://127.0.0.1:8124/`, `npm run accessory:studio`) is the **single** tool for placing cosmetics on Rosie — item anchors (Items mode) and pig anatomy anchors (Pig mode). It auto-discovers every item, shows a live on-pig preview matching `PigStage.resolveSlot`, and autosaves: item RelSpecs → `constants/hat_rel.generated.ts` (rebuild-all, sorted), pig anchors → `PIG_FRAME_ANCHORS` in `constants/hats.ts` (and keeps `REST_ANCHORS` synced). `RelSpec` (pivot/widthFrac/anchor) is the only per-item placement model; items without one fall back to their category preset (`CATEGORY_OVERLAYS`). A RelSpec may carry a **per-pose override** (`perAnim`, 2026-09-17) — a complete spec scoped to one animation family, for a side sprite's own pivot on the turn or a one-eyed item's near eye; the base spec stays the front truth, and the **Sheet** tab draws every item on the pig at one pose for review. Full workflow in `.agents/skills/pig-accessory-placement/SKILL.md` and `docs/placement-process.md`.

## Build + ship

- **Every distributable build follows `docs/RELEASE_CHECKLIST.md`.** Classify the build, write the build changelog first (`docs/builds/YYYY-MM-DD-build-N.md`), run and record applicable preflight gates, and give a short pre-build gate report before invoking EAS. Release candidates ("RC") use the stricter RC lane — any change after an RC is built rejects that RC and requires an incremented build.
- **Local builds only + Sentry token.** Run `eas build --local --platform ios --profile production` (cloud quota fills up). Export `SENTRY_AUTH_TOKEN` first (`set -a; source .env.sentry-build-plugin; set +a`) because `.env.sentry-build-plugin` is gitignored and omitted from EAS's packed checkout — missing it kills the build at dSYM upload after consuming a build number.
- **Metro needs 16 GB heap & `--lan`.** Prefix `npx expo start`, `expo run:ios`, or `eas build` with `NODE_OPTIONS="--max-old-space-size=16384"`. Prefer `--lan` over `--localhost` (which can bind only `::1` while the simulator requests `127.0.0.1`), and pass `--clear` if Metro holds a stale file map after switching branches.
- **Simulator auth needs embedded entitlements.** Do not use `CODE_SIGNING_ALLOWED=NO` for simulator builds intended to test Apple sign-in. After installing, run `python3 scripts/verify-ios-simulator-auth.py`; a successful compile alone does not verify this. See `docs/ios-simulator-auth.md`.
- **iOS AppIcon dual copy.** `ios/ttp/Images.xcassets/AppIcon.appiconset/` overrides `app.json` icon in native builds; update both when changing the app icon.
- **CocoaPods occasionally null-byte-flakes.** When pod install fails: `cd ios && pod cache clean --all && rm -rf Pods Podfile.lock && COCOAPODS_DISABLE_STATS=true pod install`.
- **Upload via Transporter, never `eas submit`.** After `eas build --local`, rename the artifact to `build-N.ipa` and run `open -a Transporter build-N.ipa`. Apple-ID sign-in + Deliver click stay with the user.
- **Queue every large change for post-release verification.** Add qualifying changes to `docs/release-followups.json` while authored (`npm run release:followups -- enqueue ...`) and attach each entry to the first distributable build containing it. See `docs/release-followups.md`.

## React Native / Fabric & app invariants

- **Fabric overlays swallow touches.** On RN 0.86 New Architecture (Fabric), full-screen absolute background/overlay layers swallow all taps unless `pointerEvents="none"` is set. Never wrap a `ScrollView` inside an ancestor `Pressable` (breaks slow drags on Fabric).
- **Server-authoritative config over bare constants.** Game-rhythm and tuning parameters must be server-fetched config with compiled offline fallbacks (`utils/configCell.ts` / `useFeatureFlags`), never bare client-only constants.

## Database & Supabase

- **DB pushes require explicit user "go".** Never run `npm run db:push` or `npx supabase db push` autonomously. Wait for the user to say "push it now" or equivalent before applying a migration.
- **Never pass `--include-all` to `supabase db push`.** Permanently held dark-feature migrations live locally and must remain unapplied. Before editing or pushing migrations, pin CLI v2 (`npx -y supabase@2 migration list --linked` and `npx -y supabase@2 db push --linked --dry-run`) to catch parallel-session pushes and set aside unrelated pending files during a push.
- **Non-interactive Supabase auth.** Never run interactive `npx supabase login` in agent shells (`NonInteractiveError`). Source `.env.supabase` (`SUPABASE_ACCESS_TOKEN`) for linked CLI reads, or query public tables read-only via PostgREST.
- **Migration filenames & SQL footguns.** Filenames are `YYYYMMDDHHMMSS_description.sql` and must sort alphabetically *after* the latest already-applied migration (no timestamp prefix collisions). Run `npm run db:check-migrations -- <file.sql>` before pushing:
  - **Carry-latest-def:** before `CREATE OR REPLACE FUNCTION`, diff against the latest migration defining that function (`grep -rln "FUNCTION public.<name>" supabase/migrations | sort | tail -1`) so later features aren't silently deleted.
  - **Admin-gated announcements:** never call `public.send_system_announcement(...)` from a user-facing RPC (raises `admin_only` and rolls back non-admin transactions). Inline `INSERT INTO public.system_announcements (...)` instead.
  - **`SECURITY DEFINER` hardening:** always include `SET search_path = public` and `REVOKE ALL ON FUNCTION public.<name>(...) FROM PUBLIC, anon;` (unless explicitly allowlisted).
- **Local DB validation (`pg_cron` wall).** `npx supabase db reset` fails at `20260579000000_judgement_day_cron.sql` (`pg_cron`). Validate migrations with `bash scripts/db-harness/run.sh` (requires `colima start` + Docker).

## Testing, quality loop & worktrees

- **Non-interactive Jest.** `npm test` runs `jest --watchAll` and hangs non-interactive agent shells. Always use `npm run test:once` (or `npx jest --watchAll=false --runInBand <path>`).
- **Layout + API quality loop.** Use `npm run quality:loop` while changing player-facing layouts or server/API contracts, `npm run quality:check` before handing off, and `npm run quality:check:full` for the local release-grade gate (verification only — never authorizes a DB push or build). When inspecting `npm run test:quality` failures, read the full `AssertionError` block rather than keyword-grepping partial lines.
- **Worktree gotchas.** Fresh worktrees lack local `node_modules` and gitignored `expo-env.d.ts` (run `pnpm install` and copy `expo-env.d.ts` if `tsc` reports Expo type errors). Use `npm run scorecard -- --json` or `npm run scorecard -- --dry-run` for read-only design-system checks so `docs/design/audit-2026-09/02-conformance-scorecard.md` isn't mutated unintentionally. Run `npm run evals` to verify repo docs, skills, and scripts against mined agent failure cases.

## Agent skills

### Issue tracker

GitHub Issues via the `gh` CLI, in `bbroeking/oink`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). The first four don't exist in the repo yet and will be created via `gh label create` on first triage-skill use. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. `CONTEXT.md` at the repo root captures the project's domain language + architectural seams; `docs/adr/` is created lazily when an architectural decision warrants recording. See `docs/agents/domain.md`.
