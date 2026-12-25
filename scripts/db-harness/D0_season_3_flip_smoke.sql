-- Run after 20261224170000_season_3_flip.sql and the habitat pass chain.
BEGIN;

ALTER TABLE public.user_items ADD COLUMN IF NOT EXISTS sponsor_tickle_count integer NOT NULL DEFAULT 0;

-- The harness stub omits the initial public catalog grants and policies.
-- Recreate that access surface within the rollback-only smoke fixture.
GRANT SELECT ON public.seasons, public.season_tiers, public.titles TO anon, authenticated;
GRANT SELECT ON public.user_titles TO authenticated;
ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.titles ENABLE ROW LEVEL SECURITY;
CREATE POLICY d0_seasons_read ON public.seasons FOR SELECT USING (true);
CREATE POLICY d0_tiers_read ON public.season_tiers FOR SELECT USING (true);
CREATE POLICY d0_titles_read ON public.titles FOR SELECT USING (true);

SET LOCAL ROLE authenticated;
DO $dark_catalog$
BEGIN
	IF EXISTS (SELECT 1 FROM public.seasons WHERE id = 'snout_season_3')
		OR EXISTS (SELECT 1 FROM public.season_tiers WHERE season_id = 'snout_season_3')
		OR EXISTS (SELECT 1 FROM public.titles WHERE id IN ('farmhand', 'feast_companion'))
	THEN RAISE EXCEPTION 'The authenticated catalog leaked dark Season 3 rewards'; END IF;
END;
$dark_catalog$;
RESET ROLE;
SET LOCAL TIME ZONE 'America/New_York';

DO $smoke$
DECLARE
	companion uuid := '00000000-0000-0000-0000-000000d03001';
	finisher uuid := '00000000-0000-0000-0000-000000d03002';
	spectator uuid := '00000000-0000-0000-0000-000000d03003';
	lapped uuid := '00000000-0000-0000-0000-000000d03004';
	expected_bank integer;
	expected_rank integer;
	invalid_at timestamptz;
	monday_utc timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	feast_end timestamptz := now() + interval '30 days';
	old_meter jsonb;
	res jsonb;
BEGIN
	IF has_function_privilege('anon', 'public.my_season_2_finale()', 'EXECUTE')
		OR NOT has_function_privilege('authenticated', 'public.my_season_2_finale()', 'EXECUTE')
		OR has_function_privilege('authenticated', 'public.flip_season_3(timestamptz,integer)', 'EXECUTE')
		OR has_function_privilege('authenticated', 'public.unflip_season_3()', 'EXECUTE')
		OR has_function_privilege('authenticated', 'public.grant_season2_finale()', 'EXECUTE')
		OR NOT has_function_privilege('service_role', 'public.flip_season_3(timestamptz,integer)', 'EXECUTE')
		OR has_table_privilege('authenticated', 'public.season2_tickle_standings', 'SELECT')
	THEN RAISE EXCEPTION 'Season 3 privileges are incorrect'; END IF;

	INSERT INTO auth.users (id) VALUES (companion), (finisher), (spectator), (lapped);
	INSERT INTO public.profiles
		(id, username, tickles_earned, tickles_board_baseline, tickles_lifetime_base,
		 counter, golden_truffles, wallow_count, feature_overrides)
	VALUES (companion, 's3-companion', 100, 75, 400, 60, 9, 4, '{"season_preview":"snout_season_3"}'),
		(finisher, 's3-finisher', 300, 75, 0, 0, 0, 0, '{"season_preview":"snout_season_1"}'),
		(spectator, 's3-spectator', 0, 0, 0, 0, 0, 0, '{}'),
		(lapped, 's3-lapped', 0, 0, 0, 0, 0, 1, '{}')
	ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username,
		tickles_earned = EXCLUDED.tickles_earned, tickles_board_baseline = EXCLUDED.tickles_board_baseline,
		tickles_lifetime_base = EXCLUDED.tickles_lifetime_base, counter = EXCLUDED.counter,
		golden_truffles = EXCLUDED.golden_truffles, wallow_count = EXCLUDED.wallow_count,
		feature_overrides = EXCLUDED.feature_overrides;
	UPDATE public.profiles SET is_test = false, hide_from_leaderboard = false WHERE id IN (companion, finisher);
	INSERT INTO auth.users (id) VALUES
		('00000000-0000-0000-0000-000000d03005'), ('00000000-0000-0000-0000-000000d03006'),
		('00000000-0000-0000-0000-000000d03007'), ('00000000-0000-0000-0000-000000d03008');
	INSERT INTO public.profiles (id, username, tickles_earned, is_test, hide_from_leaderboard)
	VALUES
		('00000000-0000-0000-0000-000000d03005', NULL, 2000000, false, false),
		('00000000-0000-0000-0000-000000d03006', '', 2000000, false, false),
		('00000000-0000-0000-0000-000000d03007', 's3-test', 2000000, true, false),
		('00000000-0000-0000-0000-000000d03008', 's3-hidden', 2000000, false, true)
	ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, tickles_earned = EXCLUDED.tickles_earned,
		is_test = EXCLUDED.is_test, hide_from_leaderboard = EXCLUDED.hide_from_leaderboard;
	SELECT count(*) + 1 INTO expected_rank FROM public.profiles p JOIN auth.users u ON u.id = p.id
	WHERE p.username IS NOT NULL AND p.username <> '' AND p.is_test = false AND p.hide_from_leaderboard = false
		AND (p.season_tickles_earned > 25 OR (p.season_tickles_earned = 25 AND p.id < companion));

	INSERT INTO public.user_items (user_id, item_count, last_increment, sponsor_tickle_count)
	VALUES (companion, 11, now() - interval '10 days', 3)
	ON CONFLICT (user_id) DO UPDATE SET item_count = EXCLUDED.item_count, last_increment = EXCLUDED.last_increment,
		sponsor_tickle_count = EXCLUDED.sponsor_tickle_count;
	expected_bank := public.tickle_balance(companion);
	IF expected_bank <= 11 THEN RAISE EXCEPTION 'fixture must exercise virtual regen'; END IF;
	INSERT INTO public.satchel_items (user_id, find_id, source) VALUES (companion, 'river_pebble', 'dig');
	INSERT INTO public.user_season_progress (user_id, season_id, xp, wallow_count)
	VALUES (companion, 'snout_season_2', 1, 0), (finisher, 'snout_season_2', 3000, 0),
		   (lapped, 'snout_season_2', 0, 1);
	UPDATE public.seasons SET starts_at = now() - interval '40 days', ends_at = feast_end
	WHERE id = 'snout_season_2';
	UPDATE public.seasons SET starts_at = now() + interval '100 days', ends_at = now() + interval '110 days'
	WHERE id = 'snout_season_1';
	UPDATE public.seasons SET starts_at = now() - interval '200 days', ends_at = now() - interval '100 days'
	WHERE id NOT IN ('snout_season_1', 'snout_season_2', 'snout_season_3');

	UPDATE public.hunger_drain SET total = 24000 WHERE id = true;
	DELETE FROM public.app_settings WHERE key = 'board_sort_column';
	INSERT INTO public.app_settings (key, value, description) VALUES
		('season_meter', '{"baseline":23900,"thresholds":[10,20,30,40,50]}', 'Prior meter')
	ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, description = EXCLUDED.description;
	SELECT to_jsonb(a) INTO old_meter FROM public.app_settings a WHERE key = 'season_meter';

	PERFORM set_config('smoke.uid', companion::text, true);
	IF (SELECT id FROM public.active_season()) IS DISTINCT FROM 'snout_season_2'
		OR public.my_season_2_finale() ->> 'granted' <> 'false'
		OR (SELECT count(*) FROM public.season_tiers WHERE season_id = 'snout_season_3' AND track = 'free') <> 30
		OR (SELECT count(*) FROM public.season_tiers WHERE season_id = 'snout_season_3' AND track = 'premium') <> 6
		OR EXISTS (
			SELECT 1 FROM public.season_tiers t LEFT JOIN public.habitat_items h ON h.id = t.reward_value ->> 'item_id'
			WHERE t.season_id = 'snout_season_3' AND t.track = 'premium'
				AND (t.reward_type <> 'habitat' OR h.id IS NULL OR NOT h.active OR NOT h.is_for_sale OR h.prestige_rank IS NOT NULL)
		)
	THEN RAISE EXCEPTION 'Season 3 seed or darkness failed'; END IF;

	-- A deleted flag or a manually toggled one can separate the season
	-- window and bank reset from the player-visible launch. Fail before writes.
	BEGIN
		DELETE FROM public.app_config WHERE key = 'season3_flipped';
		PERFORM public.flip_season_3();
		RAISE EXCEPTION 'flip reset banks without its launch flag';
	EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
	END;
	BEGIN
		UPDATE public.app_config SET enabled = true WHERE key = 'season3_flipped';
		PERFORM public.flip_season_3();
		RAISE EXCEPTION 'flip treated a missing snapshot as a successful launch';
	EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
	END;

	FOREACH invalid_at IN ARRAY ARRAY[
		monday_utc + interval '1 minute', monday_utc + interval '24 hours',
		monday_utc - interval '168 hours', monday_utc + interval '168 hours', now() + interval '1 microsecond'
	] LOOP
		BEGIN
			PERFORM public.flip_season_3(invalid_at);
			RAISE EXCEPTION 'invalid flip unexpectedly succeeded at %', invalid_at;
		EXCEPTION WHEN invalid_parameter_value THEN NULL;
		END;
	END LOOP;
	IF public.tickle_balance(companion) IS DISTINCT FROM expected_bank
		OR (SELECT enabled FROM public.app_config WHERE key = 'season3_flipped')
	THEN RAISE EXCEPTION 'invalid flip mutated live state'; END IF;

	res := public.flip_season_3();
	IF res ->> 'ok' <> 'true' OR res -> 'finale' ->> 'granted' <> '5'
		OR NOT EXISTS (
			SELECT 1 FROM public.seasons WHERE id = 'snout_season_3'
				AND starts_at = monday_utc AND ends_at = monday_utc + interval '1344 hours'
		)
	THEN
		RAISE EXCEPTION 'flip or finale grant failed: %', res;
	END IF;
	IF public.flip_season_3() ->> 'already_flipped' <> 'true'
		OR public.grant_season2_finale() ->> 'granted' <> '0'
		OR NOT (public.my_season_reset() @> '{"kinds":["tickle_bank"]}'::jsonb)
		OR NOT (public.my_season_2_finale() @> '{"granted":true,"finished":false,"xp":1,"title_ids":["feast_companion"]}'::jsonb)
	THEN RAISE EXCEPTION 'repeat flip or participant finale receipt failed'; END IF;
	BEGIN
		UPDATE public.app_config SET enabled = false WHERE key = 'season3_flipped';
		PERFORM public.unflip_season_3();
		RAISE EXCEPTION 'rollback ignored an outstanding snapshot';
	EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
	END;
	IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = companion AND tickles_earned = 100
		AND tickles_lifetime_base = 400 AND season_tickles_earned = 0 AND counter = 60
		AND golden_truffles = 9 AND wallow_count = 4)
		OR public.tickle_balance(companion) <> 0
		OR (SELECT sponsor_tickle_count FROM public.user_items WHERE user_id = companion) IS DISTINCT FROM 3
		OR NOT EXISTS (SELECT 1 FROM public.satchel_items WHERE user_id = companion AND find_id = 'river_pebble')
		OR NOT EXISTS (SELECT 1 FROM public.season2_tickle_standings WHERE user_id = companion AND tickles_earned = 25 AND rank = expected_rank AND NOT hidden)
		OR (SELECT count(*) FROM public.season2_tickle_standings
			WHERE username IN ('s3-test', 's3-hidden') AND hidden AND rank > expected_rank) <> 2
		OR EXISTS (SELECT 1 FROM public.season2_tickle_standings WHERE username IS NULL OR username = '')
	THEN RAISE EXCEPTION 'flip changed protected balances or lost standings'; END IF;

	PERFORM set_config('smoke.uid', finisher::text, true);
	IF (SELECT id FROM public.active_season()) IS DISTINCT FROM 'snout_season_3'
		OR NOT (public.my_season_2_finale() @> '{"granted":true,"finished":true,"title_ids":["feast_companion","feast_finisher"]}'::jsonb)
	THEN RAISE EXCEPTION 'Feast finisher receipt or precedence over old preview failed'; END IF;
	PERFORM set_config('smoke.uid', lapped::text, true);
	IF NOT (public.my_season_2_finale() @> '{"granted":true,"finished":true,"xp":0,"wallow_laps":1}'::jsonb)
	THEN RAISE EXCEPTION 'Feast lap failed to qualify without XP'; END IF;
	PERFORM set_config('smoke.uid', spectator::text, true);
	IF NOT (public.my_season_2_finale() @> '{"eligible":false,"granted":false,"title_ids":[]}'::jsonb)
	THEN RAISE EXCEPTION 'Spectator received a finale award'; END IF;

	IF NOT (public.hunger_meter() @> '{"total":0,"stage_index":0,"next_threshold":25}'::jsonb)
		OR public.grant_reached_hunger_stage_rewards() <> 0
	THEN RAISE EXCEPTION 'Season 3 should start with an empty meter and no legacy prizes'; END IF;
	UPDATE public.hunger_drain SET total = total + 200 WHERE id = true;
	IF NOT (public.hunger_meter() @> '{"total":200,"stage_index":5,"next_threshold":null}'::jsonb)
	THEN RAISE EXCEPTION 'Truffles must still fill the farm meter'; END IF;

	PERFORM set_config('smoke.uid', companion::text, true);
	INSERT INTO public.user_season_progress (user_id, season_id, xp, premium_unlocked)
	VALUES (companion, 'snout_season_3', 3000, false);
	IF public.claim_season_tier(5, 'premium', 'snout_season_3', 0) ->> 'reason' <> 'premium_locked' THEN
		RAISE EXCEPTION 'Premium heirloom should require premium access';
	END IF;
	UPDATE public.user_season_progress SET premium_unlocked = true
	WHERE user_id = companion AND season_id = 'snout_season_3';
	res := public.claim_season_tier(5, 'premium', 'snout_season_3', 0);
	IF res ->> 'ok' <> 'true' OR NOT EXISTS (
		SELECT 1 FROM public.user_habitat_items WHERE user_id = companion AND item_id = 'strawberry_jam_jar'
	) THEN RAISE EXCEPTION 'Premium heirloom claim failed: %', res; END IF;
	res := public.claim_season_tier(30, 'free', 'snout_season_3', 0);
	IF res ->> 'ok' IS DISTINCT FROM 'true'
		OR NOT EXISTS (SELECT 1 FROM public.user_titles WHERE user_id = companion AND title_id = 'of_rosie''s_farm')
	THEN RAISE EXCEPTION 'Final farm title claim failed: %, titles %', res,
		(SELECT array_agg(title_id) FROM public.user_titles WHERE user_id = companion); END IF;

	UPDATE public.user_items SET item_count = 19 WHERE user_id = companion;
	UPDATE public.profiles SET tickles_earned = tickles_earned + 12 WHERE id = companion;
	res := public.unflip_season_3();
	IF res ->> 'ok' <> 'true' OR public.unflip_season_3() ->> 'already_unflipped' <> 'true'
		OR (SELECT ends_at FROM public.seasons WHERE id = 'snout_season_2') IS DISTINCT FROM feast_end
		OR (SELECT starts_at FROM public.seasons WHERE id = 'snout_season_3') IS DISTINCT FROM '2099-01-01 UTC'::timestamptz
		OR (SELECT to_jsonb(a) FROM public.app_settings a WHERE key = 'season_meter') IS DISTINCT FROM old_meter
		OR EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'board_sort_column')
		OR public.tickle_balance(companion) IS DISTINCT FROM expected_bank + 19
		OR (SELECT season_tickles_earned FROM public.profiles WHERE id = companion) IS DISTINCT FROM 37::bigint
		OR (SELECT (public.my_season_2_finale() ->> 'granted')::boolean) IS NOT TRUE
	THEN RAISE EXCEPTION 'Unflip failed to restore the prior settings/balances additively: %', res; END IF;

	res := public.flip_season_3(monday_utc);
	IF res ->> 'ok' <> 'true' OR res -> 'finale' ->> 'granted' <> '0'
		OR NOT EXISTS (SELECT 1 FROM public.season2_tickle_standings WHERE user_id = companion AND tickles_earned = 37)
		OR public.tickle_balance(companion) <> 0
	THEN RAISE EXCEPTION 'Reflip did not capture the new baseline exactly once: %', res; END IF;

	RAISE NOTICE 'chk Season 3 dark seed, service cutover, pass claims, finale and reversal ok';
END;
$smoke$;
ROLLBACK;
