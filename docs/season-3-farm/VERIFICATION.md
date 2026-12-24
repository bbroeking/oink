# Rosie’s Farm local verification

The local tests used the Season 3 worktree, based on `00cc95c3`. See the [iteration log](LOOP_STATUS.md) for results by change and the [operator runbook](FLIP_RUNBOOK.md) for release gates.

## Results on December 24, 2026

`npm run quality:check:full` passed all ten checks in one run from 06:22 to 06:44 UTC. The separate fast check also passed.

| Check | Result |
| --- | --- |
| Contracts, layout, sprites, security and TypeScript | All passed. The layout check counted 89 line clamps, down from 131. All 420 sprites passed. |
| Jest | 4,171 tests passed in 351 suites with the original time limits. The two skipped release queue tests both passed under Node. |
| Production lint | Zero errors and 923 warnings. |
| iOS export | Metro bundled 2,936 assets, including all six farm images and the opening film. |
| Disposable PostgreSQL | The full harness passed, including the Season 3 flip, rollback, reward, privacy and concurrency cases. |
| Linked database lint | The existing `extensions` and `public` schemas passed at the error level. The new migrations ran only in disposable databases. |
| [Design scorecard](../design/audit-2026-09/02-conformance-scorecard.md) | Zero violations across 330 files. |
| [Release queue](../release-followups.json) | All 54 entries passed validation, including `season-3-farm-economy` and `season-3-farm-home`. |

## Reproduce the automated checks

Use Node 22 from [the repository’s version file](../../.nvmrc) and install dependencies with `pnpm install --frozen-lockfile`. Use Python with NumPy and Pillow. Make sure FFmpeg is on your path and Docker is running. The full gate exports an iOS bundle and runs an isolated PostgreSQL harness. Its last step lints the linked database, so check the linked project first. No local check grants permission to deploy.

This run used Node 22.23.1 and Supabase CLI 2.84.2. With no local CLI, `npx` fetched 3.8.0, which rejected the repository’s `[inbucket]` setting before linting. On a Mac with the compatible CLI installed, check `supabase --version` first. If the project has no local CLI, make that installation available to `npx` after installing dependencies.

```sh
if [ ! -e node_modules/.bin/supabase ] && [ ! -L node_modules/.bin/supabase ]; then
  ln -s "$(command -v supabase)" node_modules/.bin/supabase
fi
npx supabase --version
```

```sh
npm run quality:check
npm run quality:check:full
npm run scorecard
npm run release:followups -- check
node --test __tests__/releaseFollowups.test.mjs
git diff --check
```

The two release queue tests use Node’s test runner. Jest lists them as skipped. Run the separate Node command above to exercise them against temporary files.

Run the same disposable database tests alone with the project’s full migration list.

```sh
bash scripts/db-harness/run.sh $(node --input-type=module -e 'import {DB_HARNESS_EXTRAS} from "./scripts/quality/quality.config.mjs"; console.log(DB_HARNESS_EXTRAS.join(" "))')
```

- [D0](../../scripts/db-harness/D0_season_3_flip_smoke.sql) tests dormant reads, permissions, cutover guards, standings, receipts, pass claims and recovery. A missing launch flag or a mismatched backup must stop the transaction.
- [D1](../../scripts/db-harness/D1_season_3_farm_smoke.sql) covers player actions, growth, costs, XP limits, time boundaries, visits, withdrawal of consent and rollback.
- [D2](../../scripts/db-harness/D2_season_3_concurrency_smoke.sql) uses two connections. Check for one harvest per revision, one debit for the last community crate and one growth credit per accepted regular or sponsored tickle.

Use the [film build guide](CUTSCENE.md) to reproduce the opening. The shipped asset here is a silent 22-second H.264 file with 528 frames. Check the stream and decode every frame.

```sh
ffprobe -v error -show_entries stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_frames,duration -of compact=p=0 assets/video/season3_farm_awakening.mp4
ffmpeg -v error -xerror -i assets/video/season3_farm_awakening.mp4 -f null -
```

## What ran on iOS

The iPhone SE (3rd generation) and iPhone 16 Pro Max simulators ran iOS 18.6. An installed development client loaded the worktree’s React Native code through a local Expo entry. The fixture supplied a signed-in test account, navigation and responses for unrelated reads. A loopback bridge ran the farm and season RPCs in a disposable PostgreSQL database. The fixture blocked external fetches. The simulator entry, test runner and screenshots are local test artifacts.

This worktree keeps the full report in `.quality/s3-full-5.json`. Inside `.quality/sim/`, compare `receipt-warm-flip.png` with `small-outdoors-2.png` for the compact layout with equipped scenery. The three native test results are `harvest-1.xcresult`, `rhythm-1.xcresult` and `receipt.xcresult`. These files stay local to this checkout.

| Scenario | Observed result |
| --- | --- |
| First visit and replay | The film played, skipped and replayed. Reduced motion opened the printed story. The normal and large-text layouts kept the exit reachable. |
| Incomplete receipts | With the reset response withheld, the player entered the farm immediately. On relaunch both titles and the reset appeared without the film. A third launch went straight to Home. |
| Harvest at zero tickles | A native test took a ripe Clover bed from 12 to 17 Lunches, 1 to 2 Seeds and 11 to 14 pass XP. The bank stayed at zero. |
| Both swipe patterns | With Rabbit and two ripe beds, an iOS test swiped left, right, up for Clover and down, left, right, up for Moonberry. Lunches rose from 17 to 22 and berries from 10 to 16. XP went from 14 to 20. The bank stayed at zero. The database recorded exactly two harvests and two empty beds. |
| Gesture feedback | An 86-point right swipe moved Clover about 27 points and the heavier Moonberries about 17. These distances come from the crop positions in the simulator recording. The same gesture threshold applies to both. The reduced motion test confirmed that the arrow controls still advance without a spring animation. |
| Growing and gathering | Planting, a tickle, the alternative buttons and the welcome-back basket all produced visible updates. Equipped forest scenery kept the Barn entrance and both beds. |
| Farm book | Inspected helper and building purchases, the Footbridge, Fair ribbons, a friend’s farm and heirloom selection. The pass shortcut opened the pass. |
| Text size and accessories | Inspected the compact layout at 2.14× text size, fixed a wrapping title, and checked Copper’s replacement idle frame with the cowboy hat. The guide scrolled through all valley goals, the gilded bonus and the return button. Separate fixtures checked TableRow and EffectCard with long names. |
| Recovery | With four new tickles and 16 archived, the first rollback restored 20. A second rollback left 20 and the sponsored tickle intact. Both open Home screens returned to the Barn and showed the restored bank. |
| Live change on Home | A new launch on the local database archived 20 regular tickles once and kept the sponsored tickle. Without a tap or relaunch, the open Barn switched to the farm at the next five-minute check and refreshed the bank to zero. |

## Before release

The fixture did not exercise real sign-in, the production navigation stack, live purchases, entitlement webhooks, legacy client compatibility or a physical device. A development launcher session aborted in `PermissionsModule.definition` during a manual switch. A fixture hot reload also reported duplicate ad registration. Clean launches completed the scenarios above. Check a cold launch and resume on the candidate binary before release.

Follow [the release checklist](../RELEASE_CHECKLIST.md) and [the operator runbook](FLIP_RUNBOOK.md). The two Season 3 follow-ups stay queued until the first distributable build includes them. No database push, live handover, store build or upload was part of local verification.
