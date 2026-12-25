# Rosie’s Farm cutover

The Feast ends **March 1, 2027 at 00:00 UTC**. Make the go or no-go decision before that deadline. If the launch gates are still open, the owner decides whether to extend The Feast through a separate approved change or accept a gap. The calendar schedules no flip and resets no balances on its own.

Choose a Monday at 00:00 UTC. The RPC accepts only the current UTC week’s Monday and defaults to an eight-week window. Use the approved timestamp explicitly. If the operator runs the flip later that week, the season window still starts on Monday, but the snapshots use the balances, Board standings and Dig totals committed at the time of the flip. Season 3 is live from its start through the instant before its end.

## 1. Clear the gates

- Read the [local verification record](VERIFICATION.md) and confirm the remaining device, billing and legacy client checks on the candidate.
- Record the commit, release build, approved Monday, operator, and rollback decision owner. Follow the [release checklist](../RELEASE_CHECKLIST.md) for distributable builds and the stricter lane for release candidates.
- Record `npm run quality:check:full`, the [design conformance scorecard](../design/audit-2026-09/02-conformance-scorecard.md) (`npm run scorecard`), and `npm run release:followups -- check`. The full gate runs the disposable harness with its configured migrations and checks, then linked database lint. Use authorized access and confirm the linked project first. Record any failed or skipped checks.
- Probe the bundled film and verify the fallback on device. Use `ffprobe -v error -show_streams -show_format assets/video/season3_farm_awakening.mp4`. Check silent portrait playback, skip, reduced motion and the still path. Check farm Home on small and large phones.
- Rehearse dark reads, a real flip, repeat flip, rollback and repeat rollback in disposable Postgres. Cover a full regular bank, sponsored tickles, a zero-bank new pig, a returning player with and without finale titles, and activity between flip and rollback.
- Test the previous public build against the dark and flipped server. Check Home tickles, Barn, the pass, Dig, Monday draw and the Board. The old binary may use its bundled season copy. Keep the flip on hold if it cannot play safely. Confirm the farm-capable build is live and installable before cutover. Read `app_settings.min_build` to confirm the update prompt. It is a dismissible nudge, and builds that predate its reader ignore it. Changing it requires a separate operator decision. Record its previous value if you change it.
- The Season screen opens RevenueCat’s `slop_club` offering. On the candidate build, confirm the catalog, prices and `tickle_the_pig_pro` entitlement in the approved test environment. Test purchase, restore, cancellation, expiry and the store-disabled path. Confirm the webhook updates membership and that `season_state` reports the right premium access for a free player, a Season 2 pass owner and a Slop Club member. Season 2 ownership alone must never unlock Season 3. Check all six premium furnishings, the jam jar’s farm display and the Barn inventory. Verify Wallow and Monday draw. Record the results before go.
- Attach `season-3-farm-economy`, `season-3-farm-home` and `season-3-fair-guestbook` to the first distributable build containing each change. Mark them notified only after the version is confirmed live on the public store. See [release follow-ups](../release-followups.md).

## 2. Push the dormant migrations

This is the first approval. Compare the linked migration list and dry-run against the approved commit and target project. Expect the Season 3 flip, RPC permissions and farm migrations in that order. Investigate any unexpected pending migration before continuing.

```sh
npx supabase migration list --linked
npx supabase db push --dry-run
```

Run `npm run db:push` only after the owner explicitly approves the database push. That approval covers deploying the dormant schema. A live cutover needs its own go.

## 3. Inspect the dormant state

Run the following inspection as a privileged database operator with read access. Keep aggregate results and timestamps in the release record.

```sql
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT current_database(), current_user, now() AS checked_at,
       date_trunc('week', now() AT TIME ZONE 'UTC') AS monday_utc;

SELECT key, enabled
FROM public.app_config
WHERE key = 'season3_flipped';

SELECT id, starts_at, ends_at, total_tiers, xp_per_tier
FROM public.seasons
WHERE id IN ('snout_season_2', 'snout_season_3')
ORDER BY id;

SELECT key, value
FROM public.app_settings
WHERE key IN ('season3_flip', 'season_meter', 'board_sort_column', 'min_build')
ORDER BY key;

SELECT has_function_privilege('service_role', 'public.flip_season_3(timestamptz,integer)', 'EXECUTE') AS service_flip,
       has_function_privilege('authenticated', 'public.flip_season_3(timestamptz,integer)', 'EXECUTE') AS player_flip,
       has_function_privilege('anon', 'public.farm_state()', 'EXECUTE') AS anonymous_farm,
       has_table_privilege('authenticated', 'public.season3_farms', 'SELECT') AS player_direct_farm;
ROLLBACK;
```

Before a first launch, the flag is false, Season 3 has a future placeholder window, and the `season3_flip` snapshot is absent. The four privilege checks should be true, false, false, false. An earlier rehearsal followed by rollback can leave farm history in that database.

Both operator calls stop with SQLSTATE `55000` if the flag is missing or disagrees with the saved snapshot. Stop the cutover and reconcile the approved change history, calendar and archives with the database owner. Never toggle the flag by hand to force a retry.

Check the actual app with a non-admin account. Home should remain the Barn and the unreleased catalog should stay hidden. A read-only SQL check can confirm player-facing access without initializing a farm. Run it from a trusted operator session that can assume the `authenticated` role, and use an approved test account’s user ID for `smoke_uid`.

```sql
BEGIN READ ONLY;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'smoke_uid', true);
SELECT id FROM public.active_season();
SELECT count(*) AS visible_season3_tiers
FROM public.season_tiers
WHERE season_id = 'snout_season_3';
SELECT public.my_season_reset(), public.my_season_2_finale();
ROLLBACK;
```

Use `psql -v smoke_uid=<test-user-uuid>` for the variable in that block. Before first cutover, an ordinary account should see The Feast while its window is open and zero Season 3 tiers. Check `farm_state()` through the app. When the farm is live, the first successful call can create farm rows, so keep it out of a read-only inspection transaction.

## 4. Flip on explicit go

Confirm the exact UTC Monday and the preflight record with the owner. In a `psql` session that can assume `service_role`, set `cutover_utc` with `-v cutover_utc='YYYY-MM-DD 00:00:00+00'` and run the approved transaction.

```sql
BEGIN;
SET LOCAL ROLE service_role;
SET LOCAL lock_timeout = '5s';
SELECT public.flip_season_3(:'cutover_utc'::timestamptz, 8);
COMMIT;
```

A first success returns `ok: true`, `already_flipped: false` and the finale grant summary. The flip grants both eligible Feast titles as part of the same transaction. A standalone `grant_season2_finale()` is a separate service write and needs explicit approval. It is safe to repeat, but it grants permanent titles immediately.

If the statement hits lock contention, roll back the failed transaction and retry the same approved timestamp in a fresh transaction after a short pause. If the connection drops around commit, rerun the read-only inspection first. A retry after a committed flip returns `already_flipped: true` and leaves new play intact. Confirm the saved window matches the approved one, since this reply alone cannot confirm which invocation landed. Never unflip automatically to recover from a lost acknowledgement.

## 5. Verify after commit

Keep one updated client on Home through cutover. After the next successful check, the Barn should switch to the farm and refetch the regular bank. The app checks an inactive season every five minutes while Home is visible. A foreground or new Home visit checks immediately. A fresh player can gather the ripe Clover with an empty bank.

On a returning test account, leave the story while the receipts are pending. Reopen Home with a working connection. Expect a single note with the actual title grants and any regular bank reset. The film should stay closed. An account without a grant or a reset should continue directly to Home.

Rerun both inspection blocks. Expect the flag on, the approved Season 3 start plus 56 days, The Feast end capped at the cutover, and the meter settings for Season 3. The authenticated inspection should show Season 3 and 36 visible tier rows. A returning smoke account with a pre-flip regular bank should see its own reset receipt. A new pig should have an empty receipt and no Feast titles.

Use a privileged read-only session for the archive and meter checks.

```sql
BEGIN READ ONLY;
SELECT count(*) AS frozen_visible_standings
FROM public.season2_tickle_standings
WHERE NOT hidden;

SELECT kind, count(*) AS archived_rows
FROM public.season_reset_archive
WHERE season_id = 'snout_season_3'
GROUP BY kind
ORDER BY kind;

SELECT value ->> 'season_id' AS meter_season, value -> 'thresholds' AS thresholds
FROM public.app_settings
WHERE key = 'season_meter';

SELECT public.hunger_meter();
ROLLBACK;
```

Expect the thresholds 25, 60, 100, 150 and 200. The new meter and Board start at zero on commit. By the time you read them, real play may already have moved both. Check the Board and a known returning account against the archive. Confirm the regular bank reset and regeneration, sponsored bank untouched, old equipped pig retained, and finale titles present for eligible accounts.

On the live build, use approved smoke accounts to verify the first ripe Clover, a harvest and deliberate replant, sponsored and regular tickles, private-by-default visits, the opening film and still path, and a legacy client’s Barn and pass. Verify that a real Dig moves the valley meter without the old stage reward or push. Check errors, missing RPCs, duplicate grants, purchase and restore behavior, and friend consent before announcing. Investigate any discrepancy before continuing.

### Check the first picnic and the next visit

On an approved test account with no tickles, gather the first Clover without the bonus. Serve Pip the three Lunches. Check for one note, the blue ribbon and 8 total farm XP. Choose Dot, plant both beds and check the plan on a second device. The choice costs nothing. The server should reject a second meal that UTC day.

Once both beds are ripe and the next UTC day has started, gather both crops. Serve Dot for two Lunches and one Moonberry. Check that the note survives the next weekly reset and stays private on a neighbor visit. A guestbook opened during the reset should update on the next successful server check. If the valley already has 72 crates, a player who contributed none can still give the Fair three of either crop for bunting. Confirm the herd total stays at 72.

On the last Fair day, check the local closing time and the tickle estimate on late plantings. Serving the final meal should turn the sign into a link to the notes. Leave one device on the Fair. When the season ends, the next successful server read should dismiss the sheet, show the ordinary Barn and refresh the bank.

### Measure repeat play

Run this read-only query after launch with an authorized operator account. Compare the counts at the end of the first week and again in week two. A gap between first harvests and first meals points to the handoff from the bed to the Fair. A gap after one meal is a reason to check planting, return times and the next guest.

```sql
WITH farm_counts AS (
    SELECT f.harvests, totals.days_served, totals.guests, totals.notes
    FROM public.season3_farms AS f
    JOIN public.profiles AS p ON p.id = f.user_id AND p.is_test IS FALSE
    CROSS JOIN LATERAL (
        SELECT sum(value::integer) AS days_served,
               count(*) FILTER (WHERE value::integer > 0) AS guests,
               sum(least(value::integer, 5)) AS notes
        FROM jsonb_each_text(f.fair_visits)
    ) AS totals
)
SELECT count(*) AS opened,
       count(*) FILTER (WHERE harvests > 0) AS harvested,
       count(*) FILTER (WHERE days_served >= 1) AS first_meal,
       count(*) FILTER (WHERE days_served >= 2) AS two_fair_days,
       count(*) FILTER (WHERE days_served >= 7) AS seven_fair_days,
       count(*) FILTER (WHERE guests = 9) AS met_everyone,
       count(*) FILTER (WHERE notes = 45) AS finished_all_stories
FROM farm_counts;
```

The server allows one meal per UTC day. Two meals can fall on either side of midnight in the same session. These totals measure participation across Fair days. They cannot establish day-one or day-seven retention, or show that the farm caused someone to return.

## 6. Roll back on explicit go

Roll back for a confirmed data integrity, entitlement, privacy, or core play failure when the owner authorizes it. Use a fresh operator session.

```sql
BEGIN;
SET LOCAL ROLE service_role;
SET LOCAL lock_timeout = '5s';
SELECT public.unflip_season_3();
COMMIT;
```

| Area | After rollback |
| --- | --- |
| Season calendar and settings | Restore both prior windows, the prior meter baseline and thresholds, and the prior Board sort. Dig finds during Season 3 stay in the shared total. The farm becomes inaccessible. If the restored Feast window has already ended, players can have a gap with no active season. |
| Board and regular bank | Restore prior Board baselines and count play earned since the flip. Add the archived regular bank to the current effective balance once. The temporary standings, reset archive and cutover snapshot clear. |
| Other balances and account data | Keep lifetime tickles, sponsored tickles, Snouts, Satchel, Wallow rank, memberships, social graph, pigs and purchases. |
| Earned progress and keepsakes | Keep Season 3 XP and claims, finale titles, farm stock, decorations and history. Season 3 claims still owned by the account remain earned. |
| Update prompt | Any separately approved `min_build` edit needs a separate operator restoration to its recorded previous value. |

Rerun the inspections, verify Farm is inactive and confirm the known smoke account’s restored bank and Board. Keep Home open on one phone. After its next successful minute refresh, the regular Barn and restored bank should appear together. A repeat rollback returns `already_unflipped: true` without crediting the bank again. If commit status is unclear, inspect before retrying. A subsequent flip needs a fresh go and takes fresh archives from the resumed state.
