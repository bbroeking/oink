# Rosie's Farm · Season 3

A seed fell under the long table at the end of The Feast. Rosie found it the next morning. When she laughed, the first clover shook the dew off its leaves.

Home opens on a working farm. Tickle the pig you already own, gather something you can use, then leave the next crop growing. The first visit starts with a ripe Clover bed so a pig with an empty tickle bank can play immediately. The second visit pays off a choice the player made. Crops wait without spoiling. Missing a day never costs stock.

## What brings the player back

**Pick a guest, grow their meal, then see what they write in your guestbook.**

Pip the field mouse is waiting at the first Fair. The free Clover harvest makes three Lunches, enough to feed Pip even if the player skips the rhythm. Serving Pip earns the first note, a blue ribbon and 5 pass XP. Pip stays in the yard. The next invitation is for Luna, a barn owl who likes Moonberries. The player can tend the roots now or choose another guest.

The beds and the Fair have different clocks. A player can harvest, replant, use Compost and help the valley throughout the season. Each successful manual Home tickle brings both growing beds ten minutes closer to harvest. Serving a meal uses stock and counts as the day's one Fair entry. Players can plan the next picnic for free, even after today's meal.

| Picnic | What it costs | Visitors in order |
| --- | --- | --- |
| Clover picnic | 3 Lunches | Pip the mouse, Hazel the squirrel, Moss the tortoise |
| Moonberry tart | 5 Moonberries | Luna the owl, Fern the frog, Bramble the hedgehog |
| Fair tray | 2 Lunches and 1 Moonberry | Dot the fawn, Ash the badger, Maple the fox |

One visitor from each row is available. Only the row served advances, wrapping after its third visitor. The Fair suggests the next row and the player can change it. A missed day leaves the choices and signatures intact. No random roll, extra currency or paid catch-up enters the loop.

Home names the next guest and what to do now. When the crop is growing or the meal is ready early, the sign shows a local time. Once the next meal is covered, the Fair suggests a helper, a building or a crate using the surplus. The suggestion leaves the meal’s ingredients out of the calculation. The player can still use them elsewhere.

The first five visits from each guest tell a short story. Further visits still count and earn the usual daily reward. The private guestbook keeps the notes when the weekly ribbon card turns over. Hosting three different guests earns **Fair Host**, hosting all nine earns **Friend of the Valley**, and hosting each guest five times earns **Keeper of the Guestbook**. These titles stay with the player after the farm closes. Hosts can earn every title without sharing their farm.

Finishing the book takes at least 45 Fair days. Following the suggested rotation leaves 11 days to spare in a full eight-week season. A late launch, a late start or extra visits from a favorite can use up that time. The book only suggests titles and visitors still within reach.

Before planting, the bed shows the minimum tickles needed if the crop would ripen at or after closing. Compost changes that estimate immediately. On the last Fair day, players can still choose a guest and serve a meal. After that meal, the sign points back to the notes. The player can read them until the farm closes. The server rejects any further invitations.

## Season boundary

The season id is `snout_season_3`. The default length is eight weeks from an operator-selected Monday at 00:00 UTC. The Feast currently ends March 1, 2027 at 00:00 UTC. That ceiling is a deadline for an operator decision. There is no scheduled switch.

* Ship dormant data and code first. An authenticated farm read requires the service flip flag **and** the live half-open date window. Previewing an unreleased pass must never open a farm or change a balance. An old server, an unrecognized payload, no season or an unavailable account retains the ordinary Barn. A transient connection loss must never turn local animation into a grant.
* Only a service operator may run `flip_season_3`, `unflip_season_3` or `grant_season2_finale`. The flip serializes changes, freezes the outgoing board, saves the outgoing configuration and baselines, archives the spendable regular tickle balance, resets that bank and starts the new board from zero. Keep lifetime tickles, sponsored tickles, Snouts, Satchel, Wallow rank, earned items and titles, memberships, social graph, pigs and purchases. No clock-driven retroactive reset. Retrying the flip must not wipe new play.
* On rollback restore prior board baselines, season window and settings, add the archived bank back once, preserve intervening play, and make the farm inaccessible. Retain earned keepsakes and farm history. Never issue an automatic reversal on a network error.
* Any Season 2 XP or Wallow lap earns **Feast Companion**. A completed pass (3,000 XP or a lap) also earns **Feast Finisher**. The grant is permanent and repeat-safe. `my_season_2_finale()` is an account-scoped receipt. Use granted title ids and the caller's actual reset receipt for the opening. A new pig sees a welcome without a fabricated past.
* Keep the 30-tier, 100 XP per tier pass, existing entitlement and claim machinery, Wallow, Dig, Monday draw and six server stage ids. Premium rewards are decorative only. Valley Growth uses the existing Dig total since the flip. Each Golden Truffle a herd ties off counts once. Catching a returning gilded truffle adds its gild level, up to three bonus points. Solo digs, when enabled, earn finds and XP without adding points. The valley grows at 25, 60, 100, 150 and 200 points. Never grant the Great Hungerer's old stage prizes for this meter. Valley Projects track donated crates separately.

## Economy contract

All times and stock changes belong to Postgres. A UTC day resets only daily allowances. A week starts Monday at 00:00 UTC. Dates on the device are for presentation. Quantities below are initial tuning for this season.

| Bed | Plant or tend | Time | Guaranteed harvest | Optional rhythm |
| --- | --- | --- | --- | --- |
| Clover | 1 Clover Seed | 4 h | 3 Clover Lunches and 1 replacement Seed | Left, right, up |
| Moonberry | Permanent roots after the first harvest | 8 h | 5 Moonberries | Down, left, right, up |

* The first field has one ripe unboosted Clover, one seed in reserve and one Compost. Bed 2 opens after the first harvest. Harvesting returns Clover to empty and Moonberry to dormant roots. Tending is always deliberate.
* Spend one optional Compost at planting to remove two hours and add one unit. A successful manual Home tickle advances **each growing bed by ten minutes**, clamped at ready. A tickle never auto-harvests, never banks future time and never counts twice for a lucky bonus. Existing successful Home tickles include the sponsored route. Visits, automatic tickles, rejected taps and unrelated earned totals do not move beds. Normal growth continues away from Home.
* Normal gathering is always available. Swipe in order or tap the matching arrows for one extra unit of produce. Mistakes still gather the base yield. Clover follows a light pull and snaps back. Moonberries move less and settle more slowly. Reduced motion keeps the crop still. None of these choices changes the scoring or adds a time limit.
* The RPC checks a bounded sequence of directions and computes the yield. A client can reproduce the phrase, so the economy allows a one-unit bonus on every real crop.
* Award 3 pass XP for each of the first six harvests per UTC day. The County Fair awards another 5 XP once a day. Maximum new daily XP is 23, or 1,288 over eight weeks. No path mints paid currency, Snouts, Motes, bank tickles, truffles or market inventory. The 3,000 XP pass still rewards other play.
* A welcome-back basket accrues one Compost per four elapsed hours, capped at three. Claiming collects the whole basket once and resets its clock. A nearly full basket never forces an early return. An empty claim costs nothing.
* Four one-time improvements use only harvested produce. Duckling costs 6 Lunches and adds one Compost to a nonempty basket. Rabbit costs 8 berries and adds one Lunch to each subsequent Clover harvest. The Glasshouse costs 10 Lunches and 5 berries and shortens future growth by 30 minutes. The Mill costs 15 Lunches and 10 berries and raises the basket cap to six. A newly built structure cannot change an in-flight crop's duration. Helpers are farm companions, independent of the Pen, errands, Auto-Tickler and paid roster.
* The herd rebuilds a footbridge, plants an orchard and lights the fairground at 12, 36 and 72 cumulative crates. One crate costs three Lunches **or** three berries. Accept at most three per pig per UTC day, stop at the last goal and serialize the final crate. Show personal and herd progress together.
* Enter the County Fair once per UTC day with any one of the three meals above. A personal weekly ribbon improves from blue at one entry to silver at three and gold at five. Monday starts a new card. Keep the best ribbon earned. The first entry unlocks a ribbon for the yard.
* Farm visits are off by default. Only an accepted, unblocked friend of a sharing host may read the public scene. Return the host's name, crop stages, decorations and improvements. Keep balances, receipts, exact timings and the guest list private. Visits cannot affect either player's stock or progression. Opting out takes effect on the next server read. A player can complete the season alone.
* Heirlooms decorate the farm. A first Fair entry, a contribution to a completed project and a qualifying Season 3 pass claim unlock separate choices. After the last project closes, anyone who missed the building work can supply one crate of either crop to the Fair for Bridge bunting. This adds no project credit or XP and leaves the herd total at 72. The server checks ownership on selection. Barn furnishings claimed through the pass remain usable in the Barn.

## Interfaces and invariants

`farm_state()` opens the authenticated pig's farm lazily, then returns a complete snapshot with server time, season id, `season_ends_at`, revision, beds, stock, improvements, basket, project, fair, guestbook, display and sharing. The guestbook has a `reopens_at` time only after today’s meal and only if another Fair day remains.

`farm_action(p_action, p_revision, p_args)` takes a named intent and the last observed revision. All actions serialize on the same player's row. Every successful mutation advances the revision. A repeat with an old revision is harmless and returns a fresh snapshot. The UI disables duplicate submits, drops outdated responses, and reconciles after lost acknowledgements, focus and foreground. Existing tickles maintain their public contract. No RPC accepts a balance, harvest count, XP amount or impersonated owner.

Both `plan` and `enter` take a guest id from the current offers. A legacy `enter` with an empty object still buys the mixed tray at the original price. Postgres returns the guest, visit number, weekly entry, XP and any new title after a successful meal. `supply` takes one crop id. Guest names, visits and meal plans never appear in a neighbor's response.

`farm_neighbors()` lists consenting friends. `farm_visit(p_host)` repeats the authorization check before returning the public view. Internal helpers and tables have no player grants. Fix search paths, enable RLS, revoke default access, use the authenticated caller for every account-scoped operation and retain the normal deletion cascade. No production backfill or client-side persistence of private farm payloads is necessary.

## Presentation and verification

* Retain the existing Barn's equipped, animated pig, tickle feedback, effects, HUD, navigation, errands and quick actions. The farm should read as a place with two tappable beds. Put longer decisions in the existing adaptive sheets. Use the game's illustrated assets, WHIMSY tokens and motion policy. Every swipe has an accessible alternative.
* Check the season on Home focus and foreground. While Home stays open, refresh a live farm every minute and a confirmed inactive season every five minutes. Bring the next read forward to the Fair’s next opening or the season’s close. Only the server can confirm a new Fair day. A season change in either direction triggers a fresh bank read. A missing RPC starts no timer.
* Introduce the season once per account after a verified farm read. The bundled, skippable portrait film has a readable still path for reduced motion, playback errors and unsupported platforms. Returning pigs can review the story. Do not play the Season 1 cinematic.
* If the player leaves before both receipts arrive, save a reminder on that device. Check again on the next Home visit. Show any confirmed awards and bank reset together without repeating the film. Clear a verified empty reminder silently. Local storage contains only a viewing marker per account.
* Test the actual SQL surface in a disposable Postgres harness including dark reads, hostile inputs, permissions, duplicates, rollback, clocks, progression and privacy. Jest owns the pure snapshot and time projections, harvest input, receipt copy, season routing, hook lifecycle, modal and Home interactions. Local simulator verification covers representative sizes and real production components with controlled fixture data. No development fixture can grant live rewards.
* Run the fast quality loop while authoring. Before handoff run the full gate, scorecard, release queue validation and media probes. Record failures as failures. Only the operator can authorize a database push, a live flip or a distributable build. See [the operator runbook](FLIP_RUNBOOK.md) for exact gates and recovery.
