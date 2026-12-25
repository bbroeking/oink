# Rosie’s Farm local verification

The local tests used the Season 3 worktree, based on `00cc95c3`. See the [iteration log](LOOP_STATUS.md) for results by change and the [operator runbook](FLIP_RUNBOOK.md) for release gates.

## Results on December 24, 2026

`npm run quality:check:full` passed all ten checks in one run from 19:55 to 20:27 UTC. The separate fast check passed all seven stages, including 181 layout tests and 221 security tests.

| Check | Result |
| --- | --- |
| Contracts, layout, sprites, security and TypeScript | All passed. The layout check counted 89 line clamps, down from 131. All 420 sprites passed. |
| Jest | 4,195 tests passed in 352 suites with the original time limits. The two release queue tests that Jest skipped both passed under Node. |
| Production lint | Zero errors and 923 warnings. |
| iOS export | Metro bundled 2,937 assets, including seven farm images and the opening film. |
| Disposable PostgreSQL | The full harness passed, including the Season 3 switch and rollback, guest privacy, concurrent meal requests and the eight-week simulation. |
| Linked database lint | The existing `extensions` and `public` schemas passed at the error level. The new migrations ran only in disposable databases. |
| [Design scorecard](../design/audit-2026-09/02-conformance-scorecard.md) | Zero violations across 333 files. |
| [Release queue](../release-followups.json) | All 55 entries passed validation, including `season-3-farm-economy`, `season-3-farm-home` and `season-3-fair-guestbook`. |

An earlier run hit five-second timeouts in Barn Collection and Friends. Both suites passed all 54 tests together, then passed again in the full run. No time limit changed.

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
- [D2](../../scripts/db-harness/D2_season_3_concurrency_smoke.sql) uses two connections. Check for one harvest per revision, one debit for the last community crate, one meal when two guests compete and one growth credit per accepted regular or sponsored tickle.
- [D3](../../scripts/db-harness/D3_season_3_guestbook_smoke.sql) checks all nine guests, exact meal prices, missed days, title grants, forged requests, late bunting, private visits, the original mixed tray and rollback.
- [D4](../../scripts/db-harness/D4_season_3_calendar_smoke.sql) plays one visit per day for eight weeks. It moves the clock between visits. The player gets all produce, upgrades, titles and XP through the farm functions. It checks that the final picnic still pays out and the Fair offers no meal after the season ends.

## How the farm lasts eight weeks

At `184cb9ac`, an empty tickle bank still allowed a first harvest, but the Fair needed both crops. A player could spend the three starter Lunches on a crate only while the valley was still building. In the revised opening, three Lunches feed Pip immediately. His note and portrait lead to a choice about what to grow next.

In D4 the player accepts each suggested guest, gathers both beds when available, collects the basket and replants. They use the first Compost on Moonberries and save for upgrades in book order. After the Mill, they donate up to three crates per day from the larger stockpile. They use no tickles, swipe bonuses, paid items or help from other players.

| Day | What the player earned |
| --- | --- |
| 1 | Pip’s note, a blue ribbon and 8 XP |
| 3 | Fair Host for meeting three guests |
| 4 | Duckling and Rabbit |
| 7 | Glasshouse |
| 9 | Friend of the Valley for meeting all nine guests |
| 11 | Mill |
| 15, 24 and 39 | Footbridge, Orchard and Fairground lights |
| 45 | Keeper of the Guestbook for collecting all 45 notes |
| 56 | 111 harvests and 56 picnics earned 613 farm XP in total |

The first five visits from each animal earn notes. Following the suggested rotation leaves eleven days to spare. Choosing a favorite repeatedly can take longer. The 3,000 XP pass also counts play outside the farm.

A separate client check ran eight schedules in 12 time zones, starting March 1, 2027. It checked 10,320 farm snapshots and 2,004 local opening, harvest and closing times. Skipping eleven days left enough meals for 45 notes. Skipping twelve left 44 notes. Serving a single recipe all season filled just its three stories. These checks show what players can earn. Use the [Fair participation report](FLIP_RUNBOOK.md#measure-repeat-play) after launch to see how many players serve a second meal.

## Check the opening film

Use the [film build guide](CUTSCENE.md) to reproduce the opening. The shipped asset here is a silent 22-second H.264 file with 528 frames. Check the stream and decode every frame.

```sh
ffprobe -v error -show_entries stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_frames,duration -of compact=p=0 assets/video/season3_farm_awakening.mp4
ffmpeg -v error -xerror -i assets/video/season3_farm_awakening.mp4 -f null -
```

## What ran on iOS

The iPhone SE (3rd generation) and iPhone 16 Pro Max simulators ran iOS 18.6. An installed development client loaded the worktree’s React Native code through a local Expo entry. The fixture supplied a signed-in test account, navigation and responses for unrelated reads. A loopback bridge ran the farm and season RPCs in a disposable PostgreSQL database. The fixture blocked external fetches. Selected screenshots are [in the repository](evidence/). The simulator entry, runner and original captures stay local.

The full check reports are `.quality/s3-full-5.json` for the first seven phases and `.quality/guests/full.json` for the finished Fair loop. Inside `.quality/sim/`, compare `receipt-warm-flip.png` with `small-outdoors-2.png` for the compact layout with equipped scenery. The three native test results are `harvest-1.xcresult`, `rhythm-1.xcresult` and `receipt.xcresult`. These files stay local to this checkout.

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

## County Fair on two phones

The two iOS simulators shared a farm in disposable PostgreSQL. The tests used the real farm actions and changed fixture data and clocks to reach later days.

Follow the player through the [first harvest](evidence/first-picnic.png), [return to Dot](evidence/return-to-dot.png), [choice to save for Duckling](evidence/duckling.png), [guestbook at 44 notes](evidence/guestbook.png), [last note and title](evidence/keeper.png) and [final Fair day](evidence/season-close.png). The first and last screenshots show the iPhone SE with large text, the forest background and an open truffle tag.

The original captures and recordings named below stay in `.quality/guests/` in the Season 3 worktree.

| Check | Result and local evidence |
| --- | --- |
| Empty bank | Picked three Lunches, served Pip and earned 8 XP. Pip joined Rosie. The next meal was Luna’s. See `picnic-first.png`, `picnic-signed.png` and `picnic-pip-home.png`. |
| Eight days away | Chose Dot instead, with both crops growing. After the simulated absence Home still showed Dot, two ripe beds and three Compost. Her tray cost two Lunches and one Moonberry, leaving one and five. XP rose to 19. See `picnic-choice.png`, `picnic-day8.png`, `picnic-second-meal.png` and `picnic-refreshed.png`. |
| Personal progress | A fixture with 44 notes offered the last title for Bramble. Serving five berries unlocked her final note, awarded the title once and raised the weekly ribbon to silver. The best stayed gold. See `picnic-allbutone.png`, `picnic-last-preview.png` and `picnic-last-reward.png`. |
| Tickle a growing farm | One confirmed tickle changed the bank from three to two. Both harvests moved ten minutes earlier. See `sprouts.mp4`, `picnic-tickle-before.png` and `picnic-tickle-after.png`. |
| Late contribution on two devices | With the valley at 72 crates the first device gave three spare Lunches for bunting. The SE tried to give berries from an older view. The server refreshed the stock and charged nothing more. The village total stayed at 72. See `picnic-crate.png`, `oldorchard-supply-moon.png` and `picnic-display-bunting.png`. |
| Planning a purchase | With eight Lunches, Hazel needed three and Duckling needed six. The Fair pointed to Clover for one more Lunch. See `picnic-helper-details.png` and `picnic-extra-clover.png`. |
| Compact layout | Rechecked the guestbook, all four upgrades, outdoor scenery, the picnic sign and the open truffle tag at accessibility-large. See `oldorchard-large-names2.png`, `oldorchard-serve-at.png` and `oldorchard-short-unfolded.png`. |
| Large text after a harvest | Scrolled to Gather. The [receipt](evidence/harvest-receipt.png) showed four Lunches and 3 XP with a button to take three Lunches to Hazel. Serving her left one Lunch and brought total farm XP to 16. |
| Late planting | With three hours left, the four-hour Clover warned that it needed tickles. Selecting Compost shortened the wait to two hours and cleared the warning. See `sundown-late-crop.png` and `sundown-late-with-compost.png`. |
| Last meal | Pip left a note, the weekly ribbon turned blue and the server returned no reopening time. The book counted one of nine visitors and still opened Pip’s page. See `sundown-final-meal.png`, `sundown-book-correct.png` and `sundown-reread.png`. |
| Season close with the Fair open | The test season ended at 19:19:35 UTC. The app read the inactive response that second and refreshed the bank a second later. The sheet closed on its own and the normal Barn returned. See `sundown-pre-close.png`, `sundown-closed.png` and `end-bridge.log`. |
| Growth past closing time | Set the test cutoff to 14:20:17 local time. The Fair displayed that time to the second. An eight-hour Moonberry bed needed at least 42 tickles. See `sundown-late-fixed.png` and `sundown-late-needed.png`. |

## Before release

The fixture did not exercise real sign-in, the production navigation stack, live purchases, entitlement webhooks, legacy client compatibility or a physical device. A development launcher session aborted in `PermissionsModule.definition` during a manual switch. A fixture hot reload also reported duplicate ad registration. Clean launches completed the scenarios above. Check a cold launch and resume on the candidate binary before release.

The iPhone 16 Pro Max simulator also hit a ten-second background watchdog timeout. The report recorded 100% system CPU and 0.044 seconds of app CPU. A fresh runner resumed the app and showed both harvests from the SE. See `.quality/guests/picnic-resumed.png`. Repeat background and foreground transitions on the candidate, including on a slower phone.

Follow [the release checklist](../RELEASE_CHECKLIST.md) and [the operator runbook](FLIP_RUNBOOK.md). The three Season 3 follow-ups stay queued until the first distributable build includes them. No database push, live handover, store build or upload was part of local verification.
