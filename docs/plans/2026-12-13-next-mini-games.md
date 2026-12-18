# The next mini-games, and getting build 201 to production (plan, 2026-12-13)

Status: **proposal for the founder.** Nothing here is a decision yet, so `SKILL.md`'s log is unchanged. When the set is
approved, log it there (what we chose, which pillar). Charter anchor: the 2026-10-04 ruling *Matchmade play* (a match is a
temporary table of two to four pigs; no stakes; the only public number is wins this month). Glossary: `CONTEXT.md`
(Matchmade play, Table, Play invite, Open seat, Practice pig, Wins board).

Sources this plan builds on, rather than repeats:

- `docs/multiplayer/README.md`: the shell (contract, room engine, play server, invites, rollout).
- `docs/multiplayer/explorations/01` to `04`: forty-odd candidates, with full specs for the ones below.
- `docs/multiplayer/fun-audit-2026-10-07/`: the five games scored, plus the playtest runbook.
- `docs/RELEASE_CHECKLIST.md`, `docs/release/promotion.md`, `docs/builds/2026-11-07-build-201.md`: the release lane.

---

## 0. Where things stand (read first)

**Build 201 (v1.3.1, Bullion's Market) is packaged but not live.**

- The public App Store still serves **1.2** (released 2026-07-14). 1.3 (200) went to App Review on 2026-10-29.
- Its App Store Connect state is unknown here: ASC needs the founder's sign-in.
- Promotion ladder for 201:
  - Done: candidate, binary, server (binary and server re-run green on 2026-12-13).
  - Blocked: **sim** (toolchain).
  - Founder's: **device**, **go**, and the App Store steps.

**Four production risks sit outside the binary** (detail in §4.4):

1. **Season 2 (The Feast) ends 2027-01-04 00:00 UTC.** Nothing is scheduled after it. An empty `active_season()` reads as
   "no season" everywhere.
2. **The build Mac can't build this stack any more.** Xcode moved to 27.2 on 2026-11-12, and the RevenueCat pod no longer
   compiles. No hotfix or new build until that's fixed.
3. **Every shipped binary hardcodes Supabase's legacy `anon` key.** Supabase now deprecates legacy keys in early 2027.
4. **Apple's late-December review slowdown.**

**The mini-game shell exists and is dark.**

- In the binary: the Play together door on Friends (behind the `multiplayer` flag), five games, Practice pigs, invites
  and the wins board.
- Not live yet: the play server isn't deployed to Render, the landing `/play/*` path isn't deployed, and
  `20261004230000_matchmade_play` is held.
- The October fun audit scored the five **4 to 5 out of 10, "fix, don't cut"**, and nobody has played them with people
  yet.
- What the audit found:
  - By post is broken in all five.
  - Live lengths miss the 2 to 5 minute target.
  - Tuning is compiled in, so every experiment needs a build.
  - The bots teach the wrong lessons.

**What that means for the order of work:**

1. Ship 201 and clear the four risks.
2. Make the shell worth building on (fix it, then playtest the five).
3. Then build the next set on a shell that people have proven they enjoy.

Six new games on an unproven shell would multiply the problems the audit found.

---

## 1. The next set, prioritized

House rules for all six:

- **No economy.** Finds, truffles and the Hungerer are game pieces only. A match never touches tickles, snouts, the
  Satchel, Happiness, the Streak, the season or membership.
- **One sentence** explains each game.
- **Warm losses**, and **fair by construction**.
- **Small art lists:** about 25 stickers for all six.

| # | Game | Kind · seats · pace | The one sentence | Why this rank |
| --- | --- | --- | --- | --- |
| 1 | **Who Woke Him** | competitive · 2–4 · live | *Take turns at one patch while he sleeps; leave with your pouch before someone's shove wakes him.* | The most pig-native game. It uses the dig's real verbs, meter and the Hungerer's four painted faces. Top pick of the originals exploration, and 2 new glyphs. |
| 2 | **Light Sleeper** | cooperative · 2–4 · live | *One patch, one sleeping ogre, one pouch between us: find every truffle and tie off together before he wakes.* | Who Woke Him's co-op mode on the same kernel, with zero new art. The herd's game (crew invites). |
| 3 | **Same Patch** | competitive · 2 · by post | *We dig the same patch at different hours; the second snout sees the first one's hoofprints.* | By post that works for a small population: any two pigs, a move a day. Fair by construction (same seed, alternating order), and no tutorial, because it *is* the dig. |
| 4 | **Sniff Out** | competitive · 2 · live + by post | *Hide three truffles in your patch; take turns sniffing the other pig's patch; warm means one is next door.* | A new verb (hide, then deduce). The cheapest build, and it proves hidden information end to end. |
| 5 | **Supper Scrum** | competitive party · 2–4 · live + envelope | *Six dishes come out one at a time; secretly decide how hard to shove; the hardest shover eats it, but you only have nine shoves for the whole supper.* | The "invite two friends" game. It reuses Mud Volley's sealed beat and reveal. |
| 6 | **Acorn Arc** | competitive · 2 · by post + live | *Lob acorns over the hedge at your rival's hay fort; the wind shifts every turn, and your last splotch shows how far off you were.* | Natively by post (a three-day pen pal), the charter's "rendezvous over grind". The only build with a physics sim, so it goes last. |

**Waves.**

- **Wave 1** is the dig trio (1, 2, 3). They share one kernel and are the closest to the game's current feel.
- **Wave 2** is the variety trio (4, 5, 6): three new verbs, ordered by cost and how well each fills at today's
  population.

**Held in reserve (and why):**

| Game | Why it waits |
| --- | --- |
| Two Noses (co-op dig, 2 seats) | Build it if Light Sleeper shows real co-op demand. Its 4-second simultaneous beats need a latency sim first. |
| Whose Barn (friends-only social) | Needs three or four friends at once. |
| Sniff Test (bluffing party) | Needs three live humans. |
| Not This One | Tie-heavy. |
| Hush Hush | Timing over the network. |

---

## 2. The games (one template each)

Every section answers, in this order: pitch and lens, mechanics, player goal, controls, core loop, difficulty curve,
win/lose, session length, art, audio, implementation blueprint, QA specifics, metrics and the cut line.

Shared conventions for every blueprint:

- **Game id:** snake_case, added to `GameId` in `multiplayer/types.ts`.
- **Rules:** `multiplayer/games/<id>/rules.ts` against `GameDefinition<S, A, V>`, plus a `README.md` (rules in four lines,
  tuning, deviations, board per phase, tests).
- **Board:** `components/play/games/<id>/`, registered in `components/play/gameUi.ts`. Art goes in
  `components/play/playArt.ts`, and the game is registered in `multiplayer/games/index.ts`.
- **Tests:** `__tests__/multiplayer/<id>.test.ts` and `<id>Board.test.tsx`.
- **Tuning:** read from `app_settings.multiplayer.tuning.<id>` (§3.2), with a compiled fallback.

### 2.1 Who Woke Him

**Pitch and lens.**

- One sentence: *Take turns at one patch while he sleeps; leave with your pouch before someone's shove wakes him.*
- Pillars: Contend (a race you steer, with an edge you can see) and Connect ("you SHOVED, I was two rubs from the acorn").
- Fair by construction: the hazard band is printed and every loudness is printed. At three or four seats, every pig gets
  two certain-safe rubs (8 × 6 = 48 < 50).
- Warm loss: *he took the lot* is shared, and the receipt names what you found before he woke.
- Spec: `explorations/04` §Top 1 (state, actions, view, timeouts and bot are already written).

**Mechanics.**

1. One 6 × 5 mud patch, every tile 2 deep. Seeded finds weigh 90 in all:
   - domino truffle 20, acorn 15, snout pouch 15, scroll 12, shimmer 10, tea 10, apple 8;
   - plus three inert stones.
2. Turns go clockwise from a seeded seat: one action a turn at 3 to 4 seats, two at 2 seats.
3. The verbs and their real loudness:
   - **sniff +3**: a private scent number for you; a public nose print for everyone;
   - **rub +6**;
   - **shove +20**.
4. One public attention meter, with his sleep depth drawn hidden in **[50, 110]** of 120. He wakes on the action that
   reaches it.
5. A find drops into the loose pouch of whoever clears its last depth (the knife). Tie off any time, in or out of turn,
   to bank your pouch and sit at the fence.
6. When he wakes, every pig still digging loses its loose pouch. Other ends: all tied, board empty, or the 40th action.

**Player goal.** Leave with the heaviest banked pouch.

**Controls** (390 pt portrait, one thumb).

- The live dig's grammar, unchanged:
  - a verb row (Sniff · Rub · Shove, each card printing its loudness), then tap a tile;
  - **hold 400 ms to shove** (`SHOVE_HOLD_MS`).
- **Tie it off** is one large pouch button, held for 400 ms, because it can't be undone.
- The emote tray sits under the seats.

**Core loop.** Read the meter and the loose pouches → choose a tile and a verb → watch his face step (snoring →
stirring → one eye) → stay or tie → he wakes or the board ends → tally → rematch.

**Difficulty curve.**

- Within a match: early turns are safe and about *where*. Once attention enters the band, the question becomes *when*,
  and half-dug finds invite poaching.
- By seat count: 2 seats is a tense duel with two actions a turn; 4 seats is a scramble with more poaching.
- Across matches, two Practice pig tiers: **Gentle** (never shoves, ties early) and **Canny** (the spec's policy).
- Server knobs: `band`, `loudness`, `actionCap`, `actionsPerTurn`, `claimRule` (`none` | `noseprint`).

**Win / lose.**

- The heaviest banked pouch wins; equal weights share it.
- All at zero: *He took the lot. Nobody left with a pouch.*
- The tally shows banked rows ticking in, then *he took:* rows. No zeros are called out.

**Session length.** Live, 2 to 4 minutes (12 to 18 actions), with 10 s turns and 15 s for the first. No by post in v1.

**Art.**

- New: nose print, knotted pouch, game icon (3).
- Reused:
  - `assets/images/hunger/great_hungerer_{snoring,stirring,oneeye,awake}.png`;
  - patch tiles and `FindMark` silhouettes;
  - `PigStage` poses (walk, `face_sit`, surprise, happy).

**Audio.**

- Reused: `assets/sounds/deeproot/` (scrape for rub, creak for a stir step, `truffle_pop` for a surfaced find,
  `pouch_clink` for a tie, shimmer for a silhouette, the ambience bed).
- New: a snore loop and a wake grunt (2).
- No VO.

**Implementation blueprint.**

- `multiplayer/kernels/dig.ts` (new, pure, relative imports only).
  - Copies the splash, scent and cluster maths from `utils/rooting.ts` (`applySplash`, `clusterRevealed`,
    `clusterTouched`, the scent rule) and the needed constants from `constants/dig.ts`.
  - Layouts are generated per game with `ctx.rng`, not `Minstd`.
  - The live dig is **not** refactored in the same release: it carries the economy and mirrors the server.
  - `__tests__/multiplayer/digKernel.parity.test.ts` runs both over 1,000 seeded boards and action scripts and asserts
    identical depths, reveals and scent.
- `multiplayer/games/who_woke_him/core.ts`: turn rotation, verb resolution and the wake check, shared with Light Sleeper.
- `multiplayer/games/who_woke_him/rules.ts`, implementing:
  - `setup`: seeded layout; band and loudness stamped from tuning.
  - `activeSeats`: `[turnSeat]`, or `[]` once ended.
  - `deadlineMs`: 15 s for the first action, 10 s after.
  - `apply` resolves in this order: splash → surface → loudness → wake → board empty → next turn → cap.
  - `onTimeout`: tie (the gentlest move; it never adds loudness for an absent pig).
  - `view`: strips `sleepDepth` until the end, every other seat's scent, and buried tile contents.
  - `secretsOf`: `sleep@<n>`, `scent@<seat>:<idx>`, `find@<idx>`.
  - `result`, `bot` (two tiers) and `parseAction`.
- Events: `turn`, `sniffed` (the number visible to the sniffer only), `splash`, `silhouette`, `surfaced`, `attention`,
  `tied`, `woke`, `ended`, `emote`.
- Board: `components/play/games/who_woke_him/` with `Board`, `PatchGrid`, `VerbCards`, `WakeMeter`, `Fence` and
  `ResultDetail`.
  - Shared dig presentation lives in `components/play/dig/` (tile fill by depth, silhouettes, scent badge, the same
    accessibility labels as `SnoutDeepPatch`). It's built from the live dig's primitives and tokens (`FindMark`,
    `DIG_TILE`, `Glyph`) without editing the live screen.
- Rating: two-seat tables only, as the spec says.
- Data: none new (results go through `play_results`).

**QA specifics.**

- One shove clearing two finds gives both to the shover.
- A half-splash that clears a neighbour gives that find to the actor.
- The waking action's own find lands first, then he takes it.
- An out-of-turn tie mid-animation is accepted, and the rotation skips that seat.
- Everyone tying in the same second ends `allTied`.
- A no-op is refused, never a spent turn.
- A seat that never connects is tied at zero after 30 s.
- Fuzz: 200 tables × 2/3/4 seats, with zero leaks of the sleep depth or another seat's scent.

**Metrics and the cut line.**

- Sim before building: mean actions to wake about 14; two-seat first-seat win rate within 50 ± 3 %.
- Live: measure the poach rate.
- If playtesters call poaching mean, switch `claimRule` to `noseprint` through tuning before cutting anything.

### 2.2 Light Sleeper

**Pitch and lens.**

- One sentence: *One patch, one sleeping ogre, one pouch between us: find every truffle and tie off together before he
  wakes.*
- Pillars: Contend as a herd, and Connect.
- Fair by construction: it's co-op, and no seat is ever named in a stir or a wake.
- Warm loss: *he took the lot* is a sentence about all of us.
- Spec: `explorations/04` §6, plus the note in §Top 1.

**Mechanics** (the differences from Who Woke Him).

1. Same patch, verbs, loudness and meter.
2. Scent is **public**: the herd shares one nose, so a sniff's number is shown to every seat.
3. **One shared pouch.** Any find surfaced by anyone goes into it.
4. **Leaving takes two steps.** Tap to arm (*ready to leave*), then confirm. The board shows *N want to leave*. One
   confirmed tie ends the board for everyone and banks the pouch.
5. He wakes: the shared pouch is his. Banked weight is the shared score, and success means every truffle was banked.

**Player goal.** Bank every truffle together before he wakes.

**Controls.** Who Woke Him's controls, plus the arm/confirm leave toggle.

**Core loop.** Plan quietly as a herd → share sniffs → spend loudness on the finds that need it → someone arms → the
table agrees → tie, or he wakes → shared tally.

**Difficulty curve.**

- More pigs make more loudness per round, so 4 seats is harder than 2.
- Knobs: `band`, `successTarget` (all truffles, or a weight), `actionCap`.

**Win / lose.**

- A `coop` result with a shared score, and `success` when every truffle was banked.
- Falling short reads *A quiet dig. Three of four truffles home.*
- A wake reads *He woke. Still worth it.*

**Session length.** Live, 2 to 3 minutes.

**Art.** None new (icon only). **Audio.** Who Woke Him's set.

**Implementation blueprint.**

- `multiplayer/games/light_sleeper/rules.ts` on `who_woke_him/core.ts` with `kind: 'cooperative'`.
- `view` shows every sniff. `secretsOf` covers only `sleep@<n>` and buried contents.
- `onTimeout` is "pass" (no action). A seat resting three beats is skipped.
- The board reuses Who Woke Him's components with `mode="coop"`, adding a `LeaveToggle` and the *N want to leave*
  chip.

**QA specifics.**

- One impatient pig can't end the board without the confirm.
- A departure below the minimum is a no contest. Every pig who sat is in the co-op result, including one who left.
- Fuzz the shared-pouch conservation (no find counted twice or lost).

**Metrics and the cut line.**

- Success rate between 40 % and 70 % (above means boring, below means punishing).
- Crew invites filled; rematch rate.

### 2.3 Same Patch

**Pitch and lens.**

- One sentence: *We dig the same patch at different hours; the second snout sees the first one's hoofprints.*
- Pillars: Contend and Collect.
- Fair by construction: the same seed gives both pigs the same finds and the same hidden sleep depth, and each pig digs
  first exactly once.
- Warm loss: *heavier* and *lighter*, never *lost*.
- Spec: `explorations/04` §4.

**Mechanics.**

1. A match is **two boards** from one seed. Seat 0 digs board A first and seat 1 digs board B first, at the same time.
   Then each digs the other's board second.
2. Each dig is one layer of the real Snout Deep rules, solo (sniff · rub · shove · tie, the meter, the band). It takes
   60 to 90 seconds.
3. The second digger sees the first digger's **hoofprints**: disturbed tiles, half-dug silhouettes, and where they tied
   or woke him. The first digger's scent numbers stay private.
4. The score is total banked weight across both boards.

**Player goal.** Dig heavier than the other pig across the two boards.

**Controls.** The live dig, exactly. No tutorial.

**Core loop.**

1. Push: *Your patch is ready.*
2. Dig for a minute, then tie.
3. Later, push: *Pepper dug your patch.*
4. Read the hoofprints and dig board two.
5. The comparison receipt lands, then a rematch prompt.

**Difficulty curve.**

- Board one is the dig you know. Board two is a reading puzzle, because the hoofprints say where finds and his limit
  were.
- Practice pig: the Canny dig policy as the first digger.
- Knobs: `band`, `layer` (topsoil or mud), `startWindowH`.

**Win / lose.** Heavier total wins, equal totals share. The receipt reads *you went deeper* and *they tied at 35*.

**Session length.** Two 1 to 2 minute digs per pig. The match takes 1 to 2 days by post.

**Art.** New: hoofprint mark, plus the icon (2). **Audio.** The deeproot set.

**Implementation blueprint.**

- `multiplayer/games/same_patch/rules.ts`, with `paces: ['async']`.
- State: two boards (generated from the kernel with `ctx.rng`) and a per-seat dig log in the live dig's
  `encodeAction` format.
  - The second digger's overlay is derived from the first digger's log, which is a pure function and replayable.
  - The same log replays on the server, in Practice and in tests.
- Clocks: **36 h to start** a dig, with a 24 h reminder push. Once started, 90 s idle per action, and a timeout ties
  (banks).
  - No short mid-turn clocks while a pig is away, which was Rootle's by-post bug.
  - Two missed start windows mean the pig *trotted off*: forfeit, unrated.
- Board: `components/play/games/same_patch/` with `Board`, `Hoofprints`, `CompareReceipt`, plus the shared
  `components/play/dig/` tiles.

**QA specifics.**

- Replay determinism: the same seed and log give the same board on server and client.
- The first digger's scent never appears in the second digger's view.
- No future board contents leak.
- Alternation is enforced.
- Start-window timeouts, the trotted-off forfeit, and a server restart mid-match (resumes from `play_matches`).

**Metrics and the cut line.**

- By post: at least 70 % of started matches finish within 3 days.
- Second-digger weight advantage: noticeable, but at most 15 % (alternation cancels it).
- Rematch after the receipt.
- If it plays as parallel solitaire (no reaction to the hoofprints), the cut line still applies.

### 2.4 Sniff Out

**Pitch and lens.**

- One sentence: *Hide three truffles in your patch; take turns sniffing the other pig's patch; warm means one is next
  door.*
- Pillars: Contend and Collect.
- Fair by construction: equal sniffs. If the first pig finishes, the second gets a catch-up sniff, and 3 to 3 is a
  shared win.
- Warm loss: *3 to 2, one sniff in it.*
- Spec: `explorations/01` §4.3.

**Mechanics.**

1. Both pigs hide three truffles in their own 4 × 4 patch at the same time, sealed.
2. Take turns sniffing one square of the other patch. Each sniff reads:
   - **truffle**: yours to keep;
   - **warm**: an *undug* truffle is in the 3 × 3 around it;
   - **cold**: none is.
3. The first pig to dig all three wins, with the equal-sniffs catch-up.
4. **By post** (new here): each hand-off is a burst of 3 sniffs, so a match takes about 6 hand-offs instead of 18.

**Player goal.** Find all three of the other pig's truffles first.

**Controls.**

- Hide: tap three squares, then **Bury them**.
- Sniff: tap a square on their patch.
- One tap per decision. Your own patch stays visible below, showing their sniffs on it.

**Core loop.** Hide → sniff → read warm or cold → deduce → sniff → result → rematch (the first sniffer swaps).

**Difficulty curve.**

- The hide is the strategy: corners leak fewer warm squares, and clusters muddy the clue.
- The Practice pig has two tiers: **Gentle** (any square consistent with the clues) and **Canny** (a constraint solver
  over the 560 placements, picking the most informative square).
- Knobs: `patch`, `truffles`, `sniffsPerTurn.async`.

**Win / lose.** First to three; a catch-up tie is a shared win.

**Session length.** Live, 2 to 3 minutes (8 to 10 sniffs each, 20 s per sniff, 30 s to hide). By post, 3 to 6 days.

**Art.** New: covered mud tile, warm steam puff, dug hole, plus the icon (4). Reused: truffle, pebble for cold, nose.

**Audio.** Reused: scrape for a sniff, `truffle_pop` for a find, shimmer for warm. New: a soft thud for cold (1).

**Implementation blueprint.**

- `multiplayer/games/sniff_out/rules.ts`. State follows the spec's `SniffState`: `phase` (hide, sniff or over),
  `hidden` per seat, `sniffs` per seat, `dug` per seat, `autoHid`.
- `view`: your own hidden squares, your sniffs on them, and their sniffs on you. Never their undug truffles.
- `secretsOf`: `truffle@<seat>:<tile>`.
- `onTimeout`: a hide uses `rng` and the seat is told *we hid them for you*. A sniff plays the default (most
  informative) square.
- Board: `components/play/games/sniff_out/` with `Board`, `TheirPatch` (large), `MyPatch` (small) and `HideTray`.

**QA specifics.**

- The secrecy fuzz is the point of this game: zero leaks across 200 tables per pace.
- Warm counts only undug truffles. Adjacent hides are allowed.
- The catch-up rule under bursts (equal sniff counts, not equal turns), both timeouts, and the rematch swap.

**Metrics and the cut line.**

- First-sniffer win rate at most 55 %. Median 8 to 10 sniffs.
- *Felt random* tags under 30 %. By post completion at least 60 %.

### 2.5 Supper Scrum

**Pitch and lens.**

- One sentence: *Six dishes come out one at a time; secretly decide how hard to shove; the hardest shover eats it, but
  you only have nine shoves for the whole supper.*
- Pillars: Connect (a table of three or four, the natural invite) and Contend.
- Fair by construction: the menu and every pig's remaining oomph are public, and spills carry the stakes forward.
- Warm loss: nobody is eliminated, everyone usually eats, and a spilled last dish goes to the chickens.
- Spec: `explorations/02` §4.2.

**Mechanics.**

1. The public menu, in seeded order:
   - Acorn Mash 1, Clover Salad 1, Apple Crumble 2, Honey Oats 2, Berry Pie 3, Slop of the Day 4 (13 helpings);
   - the 4 is never first at two seats.
2. Every pig has 9 oomph. Each dish is one sealed beat: shove 0 to 3, never more than you have left.
3. The single highest shove eats the dish. Shoves are spent whether or not they win.
4. A tie at the top **spills** the helpings onto the next dish. A spill off the last dish goes to the chickens.
5. **A match is two suppers** (new here; seat order rotates). One supper is 40 to 77 s, under the audit's 2 to 5 minute
   floor. Two give time to read the table.
6. **Envelope (by post):** six shoves summing to 9 or less, in one envelope, resolved as a 15 s reel.
   - A missing envelope is **all zeros**, never a Practice pig: an absent pig can't win.
   - If both envelopes are missing, it's a no contest.
   - The deadline is 36 h.

**Player goal.** Eat the most helpings.

**Controls.**

- Four big shove chips (0 · 1 · 2 · 3) under the dish: one tap, and the beat closes early when everyone is in.
- The menu strip shows what's coming. Every pig's oomph is shown on its seat.

**Core loop.** Read the menu and everyone's oomph → shove → shoves slam down → eat or spill → next dish → tally →
second supper → rematch.

**Difficulty curve.**

- The budget squeeze: 9 can't cover six dishes at 3. Spills raise the stakes just as the fighters run low.
- 3 to 4 seats tie often and get rowdy.
- Practice pigs: **Greedy** (spends early), **Planner** (values helpings against the expected fight), **Spoiler** (ties
  the leader).
- Knobs: `oomph`, `menu`, `suppers`, `commitMs`.

**Win / lose.** Most helpings across both suppers; ties share. The result line names dishes, not losers.

**Session length.** Live, 1.5 to 2.5 minutes. Envelope, one decision each.

**Art.** New: six dish bowls, an oomph chip, a spill splash, plus the icon (9). **Audio.** New: plate clatter, a spill
splash, a chicken cluck (3). No money sounds (`ka_ching` stays with the shop).

**Implementation blueprint.**

- `multiplayer/games/supper_scrum/rules.ts`, following the spec's `ScrumState` plus a `supper` index.
- It's a simultaneous beat: `activeSeats` is every seat that hasn't shoved. `deadlineMs` gives 9 s to commit, then a
  2.4 s reveal.
- `parseAction` and `apply` enforce the shove range and remaining oomph, and the envelope's sum of 9 or less.
- `view` strips this dish's other shoves until the reveal. `secretsOf` is `shove@<seat>:<dish>`.
- The board reuses Mud Volley's sealed-beat reveal choreography (`components/play/games/mud_volley/scene.ts`).
  `components/play/games/supper_scrum/` holds `Board`, `Menu`, `ShoveChips`, `Reveal` and `ResultDetail`.

**QA specifics.**

- Spill chains across several dishes, and the last-dish spill.
- Oomph never goes negative.
- Early close with four seats.
- A seat leaving at 3 to 4 seats defaults to 0.
- The envelope resolves identically to the same shoves played live.

**Metrics and the cut line.**

- Does 3 to 4 seats beat 2 on the fun vote?
- The last dish decided by arithmetic before anyone shoves: under 50 % of matches.
- Spills: 0.5 to 2 per supper.

### 2.6 Acorn Arc

**Pitch and lens.**

- One sentence: *Lob acorns over the hedge at your rival's hay fort; the wind shifts every turn, and your last splotch
  shows how far off you were.*
- Pillars: Connect (a stranger becomes a three-day pen pal) and Contend.
- Fair by construction: the wind is public before you aim, there are no reflexes, and one deterministic sim runs on
  every machine.
- Warm loss: a fort with acorns stuck in it is a trophy, and both pigs wave over the hedge.
- Spec: `explorations/02` §4.3.

**Mechanics.**

1. Two hay forts of three bales each, with a hedge between them.
2. Five acorns each, alternating. A shot is an **angle** (15 to 85°) and a **power** (1 to 20).
3. Each turn's wind (−3 to +3) is dealt from the seed and shown before you aim. Future winds are hidden.
4. One closed-form sim, using a 71-entry fixed trig table and IEEE `sqrt`, gives the same landing on the server and
   both phones.
5. A bale hit knocks it down. Clipping the hedge is a bonk. Landing on your own side is a dud.
6. The last splotch stays on the field as your ruler.
7. **By post:** two acorns per hand-off (`acornsPerTurn.async = 2`), so a match takes about 3 hand-offs each.

**Player goal.** Knock down more bales than your rival.

**Controls.**

- An aim pad: drag back from the sling to set angle and power. The dotted first fifth of the arc and a numeric readout
  are shown.
- ± steppers on both numbers for precision and VoiceOver, so the control isn't drag-only. Tap **Lob**.

**Core loop.** Read the wind and your last splotch → adjust → lob → watch the arc → hit, miss or bonk → wait (20 s
live, or a push) → repeat.

**Difficulty curve.**

- Correction is the skill. Wind range can widen per round (tuning).
- Practice pigs: **Rookie** (noisy aim) and **Steady** (solves the sim, with noise that shrinks every shot, so it
  visibly learns).
- Knobs: `windRange`, `acorns`, `turnMs`, `acornsPerTurn`.

**Win / lose.** Most bales down after all the acorns; equal shares the win.

**Session length.** Live, 2.5 to 3.5 minutes. By post, 2 to 4 days.

**Art.** New: hay bale, hedge, windsock, sling, mud splotch, plus the icon (6). Reused: the dig's acorn and boom
glyphs.

**Audio.** New: sling twang, bale thump, hedge rustle (3). Reused: boom for a hit.

**Implementation blueprint.**

- `multiplayer/games/acorn_arc/` with `rules.ts`, `sim.ts` and `trig.ts` (the table as literal constants).
- `view` reveals `winds[shotIndex]` only.
- `onTimeout` re-lobs the pig's last settings (or 45° · 15).
- Two async timeouts in a row means *trotted off*, unrated.
- Missed shots replay on open through `lastSeenShot`.
- Board: `components/play/games/acorn_arc/` with `Board`, `Field`, `AimPad`, `Windsock`, `Replay` and `ResultDetail`.
  The arc animates on the UI thread (Reanimated).

**QA specifics.**

- A golden fixture of 10,000 random shots (landing, hit, bonk), run by both jest and the server test suite.
- Hedge-boundary and clamp cases.
- Own-side duds.
- The replay reel after several missed shots.
- The aim pad on the smallest phone with Large Text.

**Metrics and the cut line.**

- Median shots to first hit: 2 to 3.
- Steady beats Rookie at least 70 % of the time (skill matters).
- By post completion at least 60 %.
- Aim-pad stray taps.

---

## 3. How the set gets built (shared)

### 3.1 Iteration plan

**Milestones.**

| Milestone | Deliverable | Gate to leave it |
| --- | --- | --- |
| **M0 · Unblock** (this week) | 201 through the ladder; the season fix pushed; a branch that builds on Xcode 27 unpatched | 201 submitted; `active_season()` past 2027-01-04; a local build succeeds |
| **M1 · Shell fixes** (3–5 days) | The audit's "before anyone plays" list (§3.2). Per-room server tuning. By-post clocks. Telemetry JSONL. *Was that fun?* vote. `server/scripts/balance.ts` with 3+ bot policies, nightly | All tests, fuzz and e2e green; balance report for the five |
| **M2 · Playtest surface** (1–2 days) | Web playtest build (`expo export --platform web` plus a playtest switch and a server playtest-ticket mode), play server on the Mac behind a tunnel. Fallback: dev client over a Metro tunnel | Four testers reach a table in 3 taps |
| **M3 · Night 1: the five** | The 100-minute runbook (`fun-audit/playtest-and-distribution.md` §4) | **G1:** at least two of the five meet the ship bar. Otherwise repeat M1 to M3 before any new game |
| **M4 · Wave 1** | Dig kernel, then Who Woke Him, then Light Sleeper, then Same Patch, each through P0 to P3 below | Night 2 (live) and a three-day by-post run (Same Patch) |
| **M5 · Release train R1** | The shell to production with the passing five plus wave 1 (§3.5, §5 Phase D) | Door opened in stages, a week of metrics |
| **M6 · Wave 2** | Sniff Out, then Supper Scrum, then Acorn Arc, then night 3, then release train R2 | Same bars |

**Each game moves through the same four steps.**

- **P0 · Rules and sims (day 1, no UI).** Rules module, jest, fuzz, and balance sims with three or more policies. Answer
  the game's one design question in numbers:
  - Who Woke Him: the poach rate.
  - Sniff Out: first-sniffer advantage.
  - Supper Scrum: how often the last dish is decided by arithmetic.
  - Acorn Arc: Steady against Rookie.
- **P1 · Playable (days 2–4).** Board, how-to, Practice pigs and placeholder art (`StubBoard` grammar). e2e green. Two
  to four people play it in the dev client or on web.
- **P2 · Proven (a playtest night).** Compare against the bars. Pick one hypothesis, make one change through a server
  tuning variant, and re-test. Never change a running room's rules underneath it.
- **P3 · Finished (2–3 days).** Final stickers and SFX, motion with Reduce Motion, VoiceOver labels, Large Text, the
  smallest-phone layout.

**Rough sizes, P0 through P3, for an Opus implementer.**

| Work | Days |
| --- | --- |
| Dig kernel + parity test | 1–2 |
| Who Woke Him | 4–6 |
| Light Sleeper | +1–2 |
| Same Patch | 3–4 |
| Sniff Out | 2–3 |
| Supper Scrum | 3–4 |
| Acorn Arc | 5–7 |
| Art lane | 2–3 per wave |

**Metrics, per game and per tuning variant.** The first night's numbers come from JSONL on the Mac; after the rollout
they come from `play_results` plus a feedback table.

| Metric | Definition | Why it matters |
| --- | --- | --- |
| **Unprompted rematch** (the deciding metric) | Share of finished tables where a pig starts the same game within 2 min without being asked; split winners and losers | The audit's test: do losers want another? |
| Fun vote | *Yes · So-so · No* share, and the share who leave early without voting | Finishers-only votes overstate fun |
| Comprehension | Time to first intentional move; *confusing* tags; refused or illegal taps per match | A how-to problem looks like a rules problem |
| Length | Live median against 2–5 min; share of time spent waiting (not owing a decision) | The audit found every game off target |
| Completion | Live tables ending normally; by-post tables finishing within their window | By post was broken in all five |
| Fairness and depth | Seat-order win rate; skilled-bot vs random-bot win rate; dominant-action share; draw rate | Fair by construction, checked |
| Social | Invite acceptance; crew-invite fill time; emotes per table | Connect is the first pillar |

**Bars** (starting values; revisit after night 1, since four testers give direction, not proof):

- **Ship:**
  - unprompted rematch ≥ 40 % (losers ≥ 30 %);
  - fun *Yes* ≥ 50 % and *No* ≤ 20 %;
  - live completion ≥ 85 %, by post ≥ 70 %;
  - live median length 2–5 min;
  - two-seat seat skew ≤ 55/45;
  - skilled bot beats random ≥ 65 % (competitive games);
  - zero secret leaks, no P0 or P1 defects.
- **Refine:** fun ≥ 40 % but rematch under 40 %. The core works and the packaging doesn't, so fix the how-to, the
  length or the clocks first, then the rules.
- **Cut:** two nights, two different variants, both under 25 % rematch and under 30 % *Yes*. Shelve the game back to the
  explorations, with its numbers.

### 3.2 Shared implementation (do once, before wave 1)

**1. The audit's "before anyone plays" list.**

- Hide by post until the clocks are fixed.
- Mud Volley:
  - no random fill for a missing envelope;
  - `ratedPair` (`server/src/results.ts`) requires both seats to have acted.
- Replace Rootle's *Trot home now* line.
- Make matching Snout Says clues merge instead of cancelling.
- Show Out Looking's sharing order.
- Rewrite all five how-tos.
- Play Fence the Pen at 2 seats only.

**2. Per-room server tuning.**

- `SetupContext.tuning`, validated per game (`defaults` plus `sanitizeTuning`) and frozen into room state, with a
  `variantId` and `configVersion` in snapshots and results.
- Source: `app_settings.multiplayer.tuning.<id>`. The compiled fallback lives in `rules.ts`, following the owner's
  "server config over constants" rule.
- Practice uses the compiled baseline and says so.

**3. By-post clocks** that match "a move a day":

- 36 h decision windows, a 24 h reminder push, and no short clocks inside an async turn.

**4. Evidence.**

- Structured per-match events from `server/src/rooms.ts` to JSONL: room, variant, seats, human or bot, queue wait,
  decision latency, timeouts, disconnects, end reason, score, rematch.
- The *Was that fun?* row on `components/play/ResultSheet.tsx`, sent as a new `room.feedback` frame. That's a protocol
  minor bump, so the server must accept old clients.

**5. Balance.**

- `server/scripts/balance.ts`: a fixed seed set on each PR, thousands nightly, failing on stalls, leaks or regressions.

**6. Contract.**

- New `GameId`s, added as each game lands.
- `multiplayer/kernels/` for shared pure maths (the dig first).
- The boundary rule is unchanged: nothing under `multiplayer/` imports React, Expo, Supabase, Node or `@/` paths.

### 3.3 Asset and content pipeline

**Where things go.**

```
assets/images/play/icons/<game_id>.png         256 px fan icon, one per game
assets/images/play/<game_id>/<piece>.png       256 px stickers new to this game (reuse via Glyph first)
assets/images/play/PROMPTS.md                  every prompt that produced a kept image (append)
assets/images/play/PLACEHOLDERS.md             what is still a stand-in, per game
assets/sounds/play/<game_id>/<cue>.mp3         only cues new to the game; shared cues stay in assets/sounds/ and deeproot/
components/play/playArt.ts                     <GAME>_ART registries (require lines) + GAME_ICONS
components/play/games/<game_id>/copy.ts        how-to cards and result lines (cozy words, no emoji)
multiplayer/games/<game_id>/README.md          rules in four lines, tuning, deviations, board per phase, tests
app_settings.multiplayer.tuning.<game_id>      server variants (JSON); compiled fallback in rules.ts
```

**Art steps.**

1. **Brief.** Use the house style from `playArt.ts`: painted 256 px sticker, thick warm ink outline, soft cel shade,
   two gold sparkles, subject about 88 % of the box.
2. **Generate.** Use `tools/gen_play_art.py` (the Codex ImageGen lane).
   - Pass `--model`.
   - Images now arrive transparent, so don't magenta-key them (keying eats dark ink).
3. **Review.** The founder sees every image.
4. **Optimize** (`npm run optimize`) and register.
5. **Check.** `__tests__/multiplayer/playArt.test.ts` asserts every `GameId` has an icon and every piece resolves.

**What to make.** About 25 stickers for all six:

| Game | Stickers |
| --- | --- |
| Who Woke Him | 3 |
| Light Sleeper | 1 |
| Same Patch | 2 |
| Sniff Out | 4 |
| Supper Scrum | 9 |
| Acorn Arc | 6 |

Wave 1 is six stickers, well inside the reward-pipeline lens.

**Animation.**

- Pig motion is `PigStage` poses only (walk, `face`, `face_sit`, surprise, happy). No new sprite families.
- Board motion follows the existing mud and splash language.
- Reduce Motion drops every event to one frame.

**Audio.**

- Reuse first: `deeproot/` for the dig trio; laughs and oinks for reactions.
- New cues: about 12, each short (under 1 s, under 50 KB), peak-normalized, played through `utils/sound.ts` and the
  player's sound setting.
- **No VO.** TTP's pigs speak in laughs, and accessibility is VoiceOver labels.

**Content and variant data.**

- No hand-built levels. Every board is seeded server-side, so the seed never leaves the server.
- A "variant" is a tuning JSON.
- A fixed daily seed (a *patch of the day* for Same Patch) is a later option.
- Copy: the `GameDefinition.tagline` is the how-to card's first line. Technical names in code, cozy names on screen,
  no emoji.

### 3.4 QA plan

**Automated** (every game, all runnable locally and in CI):

- **Rules:** every rule and edge case, every `onTimeout`, determinism (replaying a log gives the same state), and
  `fuzz(game, 200)` per pace and seat count. Zero unfinished tables, zero illegal bot moves, zero leaks.
- **Dig kernel:** the parity test (1,000 seeds, the live `utils/rooting.ts` against `multiplayer/kernels/dig.ts`).
- **Acorn Arc:** the golden shot fixture.
- **App:** board render smoke tests, copy tests, the `playArt` registry test.
- **Server:** `cd server && npm test` and `npm run e2e` for each new game (queue, link invite, direct invite, reconnect,
  forfeit, async open seat, rematch).
- **Balance:** a PR seed set plus the nightly run.
- **Repo gates:**
  - `npx tsc --noEmit`;
  - `npm run lint` (enforces the `multiplayer/` boundary);
  - `npm run lint:web`;
  - `npm run scorecard` (design-system conformance stays 0);
  - `npx jest --ci --testPathIgnorePatterns '/\.claude/' '/server/'`.
- **Database:** the harness (`00z_matchmade_play_prep.sql` + `96_matchmade_play_smoke.sql`) before the
  `matchmade_play` push.

**Edge cases** (every game):

- Connection and lifecycle:
  - reconnect inside the 20 s grace and past it;
  - background and resume mid-reveal;
  - a push tap cold, warm and in the foreground (`/match/<room>`, `/play/<code>`).
- Invites: expired, used, blocked pig, a crew invite racing for the last seat.
- Leaving and idling: a leave at 3 to 4 seats; everyone idle (no contest); the rematch window.
- Versions and the server:
  - a `rulesVersion` mismatch (only equal versions pair);
  - a server restart mid-live (no contest) and mid-async (resumes);
  - clock skew (the `welcome` server-time offset).

**Accessibility and devices:**

- Accessibility: VoiceOver labels carrying state (the dig's pattern: *row 2, column 3, half cleared, scent 2*),
  Large Text, Reduce Motion, and contrast with the `SEAT_TINTS`.
- Device floor: 375 × 667 pt on iOS 16.4.
- Performance:
  - 60 fps through splashes and arcs on the oldest supported phone, with animation on the UI thread;
  - image weight per game under 1 MB after optimize;
  - `npm run performance:poor-network` (about 300 ms RTT with loss) with live beats still playable.

**Playtests:**

1. **P1, per game:** the founder plus 1 to 3 testers on the dev client or web.
2. **Nights:** 4 to 8 testers on the runbook, with observer notes, JSONL and the fun vote. Ask *what did you think would
   happen?* and *when was it decided?*
3. **On TestFlight:** the two-device run (`docs/multiplayer/README.md` §8.2) with `is_test` accounts against Render.
4. **Crew beta:** one or two Sounders by `feature_overrides` for a week before everyone.

### 3.5 Final integration

**Menus.**

- The path: Friends → **Play together** door (`PlayDoor`, already behind the flag) → `PlayHub` (`app/play/index.tsx`) →
  game fan and cards (icon, tagline, seat and pace chips) → **Find a pig · Invite · Practice** → `MatchScreen`
  (`app/match/[roomId].tsx`) → `ResultSheet` (rematch, fun vote) → wins board (`app/play/wins.tsx`).
- New games appear through the registry plus the server's `welcome.catalog`.
- Order and a "new" sticker come from server settings (`app_settings.multiplayer.catalog`), not client constants.
- Later, at most one door each from where the fiction lives (never a popup; the Barn doesn't nag):
  - Who Woke Him from the dig receipt (*Dig with friends*);
  - Light Sleeper on the Sounder card (*Dig together*).

**Progression and unlocking.**

- None gates play: every game is open when its server switch is on. The only public progression is wins this month.
- One optional Collect hook needs a founder ruling, because it amends 2026-10-04's no-inventory rule: a **keepsake stamp
  for a pig's first completed table** in each game.
  - It would be server-granted from `play_results` and capped at one per game (six in all), so it can't be ground out.

**Save state.**

- The server is the authority.
  - Live tables are held in memory on one Render instance and persisted to `play_matches` every revision, for async and
    restarts.
  - Results go to `play_results` (UTC month), hidden ratings to `play_ratings` (two-seat competitive only), invites to
    `play_invites`.
- The client keeps snapshots by revision and resumes from `welcome.resume`. Practice is local and never saved.
- No new table per game; state is JSON.
- A rules change bumps `rulesVersion`. A tuning change makes a new variant for new rooms only.

**Switches, top down.**

1. `app_config.multiplayer` (global, off) and `feature_overrides.multiplayer` (`is_test` on).
2. `app_settings.multiplayer.games.<id>` (per game).
3. `app_settings.multiplayer.tuning.<id>`.
4. `app_settings.multiplayer.url`.

To roll back: switch a game off, then the door, with no binary. Deploy the server only when no live rooms are open
(`/healthz` reports counts).

**Validation before each deploy.**

1. Automated gates green, plus e2e for every game.
2. The balance report against the last one.
3. The build's expectations JSON, asserting:
   - `matchmade_play` is applied;
   - the door is off except for `is_test`;
   - the game switches are as intended.
4. Acceptance-template rows per game (with the two-device run).
5. The ladder: binary → server → sim → device → go.
6. Submit, release, and open the door in stages.

---

## 4. Release checklist: build 201 to production

### 4.1 Status, 2026-12-13

| Rung | State | Evidence or owner |
| --- | --- | --- |
| candidate | pass | commit `5c71539e`; IPA SHA-256 `39eba30d…7f17f` |
| binary | **pass** (re-run 2026-12-13) | 1.3.1 (201), `com.broeking.ttp`, production APS, `get-task-allow` false, applinks, `codesign --deep --strict` OK, app inputs unchanged since the candidate |
| server | **pass** (re-run 2026-12-13) | 408/408 migrations with the three held unapplied; `market_tuning` open, 3 / 2 / 1, impact 0.05, wiggle 0.02, 48 h; shelf one per pig a day; trader tuning; costumes on every pig; `min_build` 0 |
| sim | **pending: one tap** | Rebuilt on Xcode 27.2 with RevenueCat's upstream fix applied to the generated Pods only (never committed); `main.jsbundle` byte-identical to the IPA's. Booted, installed, launched, alive 20 s. The signed-in smoke waits behind the simulator's Apple Account alert: the founder taps Not Now, then `sim 201` is re-run |
| device | pending | founder: the 27 rows of `build-201-acceptance-template.json` on the TestFlight binary |
| verified / go | pending | founder: `promote_build.py go 201` |
| App Store | unknown | 1.3 (200) review state and 201's TestFlight processing need the founder's sign-in. The public store serves 1.2 |

### 4.2 What to verify, by area

**Build.**

- `promote_build.py binary 201`: already passing.
- In App Store Connect, the processed 201 shows 1.3.1 (201) with no processing warnings.
- Its capabilities match the local inspection.

**Configs and server.**

- `promote_build.py server 201`: PASS again 2026-12-13 after the season push (409 of 409). Re-run on the day of go.
- Expected: `market_tuning.enabled` true, `bullion_board` on, `multiplayer` off for everyone but `is_test`, and
  `min_build` 0 until after the release.

**Assets.**

- Bullion's art and copy are in the bundle (inspected 2026-11-07).
- What's new: `constants/release_notes.ts` 1.18.0.
- App Store *What's New* text and screenshots for 1.3.1 (the market).

**Migrations.**

- **None to push for 201.**
- Keep `20261004230000_matchmade_play`, `20261014180000_seasonal_card_item_unlocks` and
  `20261014200000_halloween_login_costume_gift` unapplied. Never `--include-all`.
- The season fix (§4.4) is its own migration with its own go.

**Smoke tests.**

- The pre-ship five (`docs/pre-ship-smoke-checklist.md`) on the TestFlight binary, as a non-admin.
- The 27 acceptance rows. **Upgrade from App Store 1.2** (`upgrade-from-1-2`) was added 2026-12-13: it's the real
  public path, and the template only had upgrade-from-200.
- In production after release:
  - a clean install;
  - tickle, visit, market counter and board;
  - the Ghost Sheep;
  - pushes cold, warm and in the foreground;
  - subscriptions (purchase and restore);
  - Sentry release `com.broeking.ttp@1.3.1+201` clean.

**Store.**

- *What's New*, screenshots, reviewer notes (how the market works, plus the demo account), age rating, privacy.
- The Slop Club subscription group must ride with the **first** version Apple approves.
- Release mode: manual, or **phased** so a bad binary can be paused.

### 4.3 The App Store path (pick the row that matches 1.3's state)

| 1.3 (200) in App Store Connect | Path to 1.3.1 (201) live |
| --- | --- |
| **Pending Developer Release** (approved) | **The founder's own plan** (the 201 changelog): `device 200` + `go 200`, then release 1.3. Then add version 1.3.1, select 201, submit, release. One-review alternative: reject the 200 binary yourself, change the version to 1.3.1, select 201 and resubmit with the subscriptions (this throws away the approval) |
| **Waiting for Review / In Review** | Remove it from review, change the version to 1.3.1, select 201, resubmit (subscriptions attached) |
| **Rejected** | Read the Resolution Center. Metadata only: select 201 under 1.3.1 and resubmit. Binary issue: a 202 hotfix, which needs the toolchain fix first |
| **201 not in TestFlight** | Transporter: Deliver `artifacts/build-201/build-201.ipa` (SHA-256 above), wait for processing, then the row above |

### 4.4 Risks to clear before or with the release

1. **The season cliff (P0, deadline 2027-01-04 00:00 UTC).** Pushed 2026-12-13 about 21:28 UTC on the founder's go,
   and verified (below). The next cliff is 2027-03-01 00:00 UTC: Season 3 flips before it.
   - `20261213190000_extend_the_feast_to_0301.sql` moves The Feast's cutoff to Monday 2027-03-01 00:00 UTC. It only
     extends, never reopens a season a successor has replaced, and fails if the row is missing.
   - `scripts/db-harness/run-extend-the-feast.sh` (disposable Postgres, production's rows): extend, re-run as a no-op,
     a later cutoff kept, a flipped successor kept closed, a dark successor ignored, a missing row fails. All green.
   - `migration list --linked` (2026-12-13): the pending files are the three held ones plus this one. So the push, on
     the founder's go, with the Homebrew CLI (2.x):
     1. move `20261004230000_*`, `20261014180000_*` and `20261014200000_*` out of `supabase/migrations/`;
     2. `supabase db push --linked --dry-run` must list only `20261213190000`;
     3. `supabase db push --linked`, then put the three files back;
     4. read back: `snout_season_2` ends 2027-03-01, and `active_season()` as a real user (set_config
        `request.jwt.claims`) returns it.
   - Push by about Dec 18. If it slips past the lapse, the same file reopens The Feast on the same rows.
   - Season 3 gets designed calmly after; it can flip any Monday before March 1.
2. **The build lane.** Fixed on a branch 2026-12-13; no old Xcode needed.
   - Cause: Swift 6.4 (Xcode 27) breaks RevenueCat 5.70.0's `PaywallColor`. RevenueCat fixed it in 5.78.0
     (purchases-ios PR #6949).
   - Branch `build/xcode27-lane` (committed 2026-12-13, not yet pushed): `react-native-purchases`
     and `react-native-purchases-ui` 10.1.0 to 10.16.2 (the maintained `hotfix-10` line), which pins
     PurchasesHybridCommon 19.17.4 and RevenueCat 5.106.0. Three files: `package.json`, `pnpm-lock.yaml`,
     `ios/Podfile.lock`.
   - Proven: an unpatched `production-simulator` build on Xcode 27.2 succeeded (`artifacts/xcode27-lane-sim/`). The
     app launched on an iPhone 17 Pro simulator, stayed up 25 s with no crash and reached a signed-in Home. `tsc` is
     clean (as on main) and the purchase test suite passes.
   - Not yet proven: a sandbox purchase and restore on a device. That belongs to the next binary's acceptance rows.
   - A 202 hotfix should start from this branch. 201 itself is not rebuilt.
   - Apple usually raises the minimum SDK for uploads each spring; until then 201 (iOS 26.4 SDK) can be submitted.
3. **The legacy Supabase key.**
   - 1.2, 1.3 and 1.3.1 all hardcode the legacy `anon` JWT (`utils/supabase.ts`).
   - Supabase's API-keys docs now say the legacy `anon` and `service_role` keys are deprecated in **early 2027** (it
     used to say late 2026). Legacy keys keep working until they're disabled in the dashboard.
   - The next binary (202 or R1) should switch to `sb_publishable_…`, check that the installed `supabase-js` sends it
     correctly, and ship early so old binaries can age out.
   - The play server's legacy HS256 verification is the same issue.
   - Sources: [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys),
     [discussion #29260](https://github.com/orgs/supabase/discussions/29260).
4. **Holiday review.** To be live before the holidays, submit by about Dec 18.
5. **`min_build`.** Raise it to 201 only after 1.3.1 is live and stable for 48 h, on the founder's go. It nudges 1.3
   players only: 1.2 predates the nudge.
6. **The Feast's Larder can't fill (P1, found in the 2026-12-13 edge-case audit; not caused by the extension).**
   - Production, day 34: the meter holds **115** truffles (`hunger_meter()`: stage 0 of 5, next at 600). Its thresholds
     are still Season 1's defaults (600 / 1,800 / 3,600 / 6,000 / 9,000; `app_settings.season_meter` has no
     `thresholds`), built for Season 1's pace of about 40 finds a day. The Feast credits truffles only, about 3.4 a day.
     By March 1 that's about 380: the Larder stays bare all season while the Season tab says "Fill it by day 112".
   - The fix is data only. The Season tab's meter (`StageMeter` in `components/season1/almanac/FeedPanel.tsx`) draws
     the stage index `hunger_meter()` returns, so every shipped binary, 201 included, follows a retune. (The one
     surface that took its bar's floor from Season 1's compiled ladder, `GreatHungerMeter`, was dead code and went in
     the 2026-12-13 cleanup.) Only the season guide's level labels (`SeasonGuideModal`, from the compiled
     `HUNGER_LEVEL_CREDIT_PREVIEW`) keep Season 1's numbers until a binary reads them from the server.
   - Decided (founder's delegation): The Feast's `thresholds` become **100 / 150 / 210 / 280 / 360**. `hunger_meter()`
     takes any five ascending positive ints (latest definition: `20261029190000`). At today's pace the herd reaches
     stage 1 the moment it lands and fills the Larder about Feb 23, a week before the cutoff. No reward moves: the
     reward function reads the raw total against its own constants.
   - On the founder's go: a dated migration (`UPDATE public.app_settings SET value = value ||
     jsonb_build_object('thresholds', jsonb_build_array(100, 150, 210, 280, 360)) WHERE key = 'season_meter' AND
     value->>'season_id' = 'snout_season_2'`, plus a RAISE guard), pushed like the season fix. It isn't in
     `supabase/migrations/` yet: an unpushed file there turns `server 201` red.
   - Stage rewards are Season 1's: `grant_reached_hunger_stage_rewards` reads the raw `hunger_drain.total` (4,859
     today) against Season 1's thresholds and copy, and its unlock table has no season column (stuffed, full and
     peckish were claimed in July and August). So The Feast's own crossings pay nothing, and at raw 6,000 (The Feast's
     1,256) it would pay 15 Golden Truffles per digger saying "You helped starve the Great Hungerer". About 335 days
     away at today's pace, so not this season; make rewards season-aware, or switch them off, before Season 3.
7. **A pushed migration is committed but not yet on GitHub.** `20261213190000` is applied on production and
   committed (with its harness and these docs) on the local branch `chore/feast-extension-and-cleanup`. If the
   file were lost, `migration list` would show a remote-only version and the next `db push` would refuse until a
   `migration repair`. Push and merge the branch before the next migration.
8. **The quality contract is red, and no release step runs it (found 2026-12-13; not caused by the cleanup).**
   `npm run test:quality` fails the same way at HEAD and on the cleaned tree:
   - six SECURITY DEFINER functions are never revoked from the default roles: `my_drives` (`20260916140000`),
     `daily_shop` (`20261029170000`, `20261029220000`), `active_season` (`20261029190000`) and `buy_hat`
     (`20261029220000`, `20261029250000`);
   - 133 text line clamps against a budget of 91 (138 before the cleanup).
   - Decided: the budget stays at 91, because raising it would hide the drift. The revokes go in the next migration
     the founder says go to, alongside the Larder thresholds (risk 6). Before writing it, check whether any
     signed-out surface calls these four functions with the anon key. The clamps need their own design pass.
     Once the contract is green, add it to the `candidate` rung so it can't drift unseen again.

### 4.5 Rollback plan

An iOS binary can't be rolled back. The levers, from lightest to heaviest:

1. **Server switches (no binary).**
   - `market_tuning.enabled = false` closes the market: every market RPC answers `closed`.
   - `bullion_board.daily_listings = 0` hides the shelf.
   - Leave `min_build` at 0 so nobody is pushed onto a bad build.
2. **Pause the phased release** (if phased was chosen).
3. **Hotfix 202**, with the changelog first, the full ladder, and an expedited review if severe. It builds from
   `build/xcode27-lane` (RevenueCat 5.106) on Xcode 27.2; no old Xcode (risk 2).
4. **Database:** forward repair migrations only, on the founder's go. Never ad-hoc destructive SQL.

Triggers and decision owner: `docs/RELEASE_CHECKLIST.md` "Rollback / hotfix decision" (core action failing silently,
crash loop, broken upgrade, wrong purchase or entitlement, data exposure). The founder decides.

---

## 5. End-to-end deployment and iteration checklist

Owner in brackets. **[F]** is the founder, **[A]** the agent. "Go" means the founder's explicit word before a production
write.

### Phase A: ship 201 and clear production risks

1. [F] Sign in to App Store Connect. Record 1.3 (200)'s state and whether 201 is processed in TestFlight.
2. [F] If 201 isn't there, Transporter → Deliver `artifacts/build-201/build-201.ipa` (SHA-256 `39eba30d…7f17f`).
3. Done 2026-12-13 (delegated): extend The Feast to Monday 2027-03-01 00:00 UTC.
4. Done 2026-12-13: `20261213190000_extend_the_feast_to_0301.sql`, five cases green on the harness.
5. Done 2026-12-13: [F] said go; [A] pushed per §4.4 (held files set aside, the dry run listed one file, put back).
   `snout_season_2` ends 2027-03-01; `active_season()` as an authenticated test player returns it; `server 201` PASS.
6. Dropped 2026-12-13: no Xcode 26.4.1. The sim copy is patched in Pods (step 7); new builds use the lane (step 14).
7. Done 2026-12-13 except one tap: sim app rebuilt on Xcode 27.2 with the upstream RevenueCat fix in Pods, JS bundle
   identical to the IPA's, `sim 201` pending. [F] Tap Not Now on the simulator's Apple Account alert. [A] Re-run
   `promote_build.py sim 201`.
8. [F] Install 1.3.1 (201) from TestFlight on a physical iPhone. Fill the 27 rows (upgrade from 1.2 included). Run
   `promote_build.py device 201 --record <filled copy>`.
9. [A] Re-run `binary 201` and `server 201` the same day. Run `status 201` (expect verified).
10. [F] `promote_build.py go 201 --by "<name>" --decision go --note "…"`.
11. [F] Follow the §4.3 row for 1.3's state:
    - What's New, reviewer notes, subscriptions;
    - choose manual or phased release;
    - submit.
12. [F] Release on approval. [A] Then:
    - confirm the iTunes lookup shows 1.3.1;
    - run `npm run release:followups -- release --version 1.3.1`;
    - smoke a clean install and upgrades from 1.2 and from 1.3;
    - watch Sentry and Supabase logs at the first hour and the first day;
    - update the 201 changelog.
13. [F] Go after 48 h stable. Raise `app_settings.min_build` to 201.
14. [A] Branch `build/xcode27-lane`:
    - done 2026-12-13: `react-native-purchases` 10.16.2 builds and launches on Xcode 27.2 unpatched (§4.4);
    - [F] create a publishable key in Supabase (the project has only the legacy `anon` and `service_role` keys).
      [A] Then switch `utils/supabase.ts` to it (`supabase-js` 2.112.3 supports it);
    - gates, 2026-12-13 (jest re-run that evening): 345 suites passed and 1 skipped (4,098 tests), `tsc` clean;
      lint is unaffected (no source file changes, and main lints with 0 errors). Re-run them once the key switch
      lands.
    - post-release checks queued on the branch: `revenuecat-5-106-xcode27-lane` in `docs/release-followups.json`
      (purchase and restore, every paywall result, 48 h of Sentry).

### Phase B: make the shell worth building on

15. [A] Done 2026-12-13 on branch `fix/play-before-anyone-plays` (committed, not yet pushed): all seven of
    §3.2 item 1.
    - By post rests and Fence seats two, through one registry switch (`BY_POST_RESTING`, `SEAT_CAPS` in
      `multiplayer/games/index.ts`; no `rulesVersion` move, since no rule changes).
    - Mud Volley: a missed envelope means the pig left (forfeit, or no contest when nobody sealed). Rating needs both
      pigs to have moved, and so does a forfeit on the wins board (otherwise it's a no contest).
    - Rootle reads "A barn of 53 starts the last round"; Snout Says' matching clues merge ("same thought!", peach,
      logged in the taste standard); Out Looking shows today's line; all five how-tos rewritten.
    - `rulesVersion`: Mud Volley and Snout Says 1 to 2.
    - Checks: app jest 346 suites (4,121 tests), server 88 of 88, both typechecks clean, server e2e green.
    - Carried to step 17: Rootle's bot still trots home at 50; Out Looking's oldest find has no visual marker yet
      (VoiceOver says it).
16. [A] Per-room server tuning and by-post clocks (36 h windows plus a 24 h reminder).
17. [A] Telemetry JSONL, the *Was that fun?* vote, and `balance.ts` with three or more bot policies, nightly.
18. [A] Playtest surface: a web playtest build with playtest tickets and a tunnel (or the dev client over a tunnel).
19. [F] Playtest night 1 on the five (100-minute runbook, 4 to 8 testers). [A] File replay, revise or shelve per game.
20. **Gate G1:** at least two games meet the ship bar. If not, repeat 15 to 19 before building anything new.

### Phase C: wave 1, the dig kernel

21. [A] `multiplayer/kernels/dig.ts` and the 1,000-seed parity test against `utils/rooting.ts`.
22. [A] Who Woke Him P0: rules, jest, fuzz, sims. Report the poach rate and seat skew.
23. [A] Who Woke Him P1: board on `components/play/dig/`, Practice pigs, placeholder art, e2e. Internal play.
24. [A] Light Sleeper on `who_woke_him/core.ts` (P0 and P1).
25. [F] Playtest night 2 (Who Woke Him, Light Sleeper, the two best of the five). [A] Tune through server variants;
    decide `claimRule`.
26. [A] Same Patch, P0 and P1. [F + A] A three-day by-post run with 4 to 6 pigs.
27. [A] Wave 1 art and audio:
    - about 6 stickers through `gen_play_art.py`;
    - about 6 cues;
    - Reduce Motion, VoiceOver, Large Text, the smallest-phone layout.

    [F] Review every image.

### Phase D: release train R1 (the first production Play together)

28. [A] Write the build changelog **first** (`docs/builds/YYYY-MM-DD-build-N.md`). Write the expectations JSON
    (`matchmade_play` applied, door off for all but `is_test`, intended game switches) and acceptance rows for each
    game.
29. [F] Go: push `20261004230000_matchmade_play.sql`.
    - First, re-check `migration list --linked`.
    - Set aside other pending files. The dry run must list only this one.

    [A] Then regenerate `utils/database.types.ts` and confirm `play_leaderboard()` as a test user.
30. [F] Render:
    - create `ttp-play` from `render.yaml` and set its secrets;
    - check `/healthz`;
    - set `app_settings.multiplayer.url`.
31. [F] Landing deploy with the `/play/*` AASA path and rewrite, at least 24 h before testers. [A] Verify Apple's AASA
    CDN lists `/play/*`.
32. [A] Local build on the fixed toolchain. Ladder: binary, server, sim. [F] Device rows, including the two-device run;
    go; submit; release.
33. [F] Go for each step of opening the door:
    - `is_test` (already on);
    - one or two Sounders by `feature_overrides`;
    - everyone (`app_config.multiplayer = true`), with only the games that met the bar switched on.
34. [A] Week-one watch per game (rematch, fun, completion, length, skew). Tune by variants. Log the decisions in
    `SKILL.md`.

### Phase E: wave 2

35. [A] Sniff Out, P0 to P3 (by post as bursts of 3 sniffs).
36. [A] Supper Scrum, P0 to P3 (two suppers a match; a missing envelope is zeros).
37. [A] Acorn Arc, P0 to P3 (golden sim fixture; aim pad with steppers; by post two acorns a hand-off).
38. [F] Playtest night 3, then the ship bar. Release train R2 repeats steps 28 to 34, minus the one-time server and
    landing setup.

### Phase F: keep it honest

39. [A] Two weeks after each release, refine or shelve each game on its numbers. Bump `rulesVersion` on every rule
    change. Never change a running room.
40. [F] After R2, revisit the reserve: Two Noses (if Light Sleeper's success and rematch are strong), Whose Barn (if crew
    invites are how tables fill), Sniff Test (if three-human tables fill).

---

## Decisions (made 2026-12-13, on the founder's delegation)

The founder asked Claude to answer these itself. The product calls are in `SKILL.md`'s log (2026-12-13).

1. **App Store path.** 1.3.1 (201) is the release. App Store Connect needs the founder's sign-in and Transporter keeps
   no delivery history, so 1.3's review state and 201's upload stay unknown until then. By state:
   - 201 missing from TestFlight: deliver it first (§4.3, last row).
   - 1.3 approved (Pending Developer Release): the founder's own plan stands. `device 200` and `go 200`, release 1.3
     now so players get it before the holidays, then 1.3.1 on 201 after its ladder. It also leaves players on 1.3 if
     201's review stalls.
   - 1.3 rejected or still in review: put 201 on version 1.3.1 and submit once 201 is verified.
2. **The season fix.** Extend The Feast to Monday 2027-03-01 00:00 UTC, a ceiling Season 3 can beat. Migration
   `20261213190000_extend_the_feast_to_0301.sql`, five cases green on `scripts/db-harness/run-extend-the-feast.sh`.
   It pushes on the founder's go (CLAUDE.md), with the three held files set aside (§4.4).
3. **Gate G1:** yes. No new game until two of the five meet the ship bar.
4. **The set and its order:** as proposed. Wave 1 is the dig trio (it extends the 2026-10-04 next wave), then wave 2.
5. **The keepsake stamp:** no, for now. The 2026-10-04 "no match touches inventory" stands until R1's numbers argue
   otherwise.
6. **The README's open questions:** keep today's rules. A bot never sits in a real match, and 3 to 4 seat tables do not
   feed the hidden rating.
7. **The build lane (was "install Xcode 26.4.1").** No old Xcode: it needs the founder's Apple ID, and the cause is
   known. 201's simulator copy is built on Xcode 27.2 with RevenueCat's upstream fix applied to the generated Pods only
   (§4.1). The next binary upgrades `react-native-purchases` so RevenueCat compiles on Xcode 27 unpatched.
