-- Seed Rosie's Farm with no calendar or account-preview activation. The
-- service handover sets the window and guard together with the board reset.
INSERT INTO public.app_config (key, enabled)
VALUES ('season3_flipped', false)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.seasons
	(id, name, starts_at, ends_at, total_tiers, xp_per_tier, premium_price_cents, premium_plus_price_cents)
VALUES ('snout_season_3', 'Rosie''s Farm', '2099-01-01 UTC', '2099-02-26 UTC', 30, 100, 299, 999)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.titles (id, name, placement, description, source, for_sale, display_order)
VALUES
	('farmhand', 'Farmhand', 'pre', 'Helped Rosie with the first jobs on the farm.', 'season', false, 518),
	('of_the_red_barn', 'Of the Red Barn', 'post', 'Made a home under the red barn roof.', 'season', false, 519),
	('orchard_keeper', 'Orchard Keeper', 'pre', 'Tended the orchard from blossom to harvest.', 'season', false, 520),
	('of_rosie''s_farm', 'Of Rosie''s Farm', 'post', 'Brought in the harvest with Rosie.', 'season', false, 521),
	('feast_companion', 'Feast Companion', 'pre', 'Shared in The Feast.', 'season', false, 522),
	('feast_finisher', 'Feast Finisher', 'pre', 'Finished the season pass during The Feast.', 'season', false, 523),
	('fair_host', 'Fair Host', 'pre', 'Welcomed three different guests at the County Fair.', 'season', false, 524),
	('friend_of_the_valley', 'Friend of the Valley', 'pre', 'Welcomed every County Fair guest.', 'season', false, 525),
	('keeper_of_the_guestbook', 'Keeper of the Guestbook', 'pre', 'Welcomed every County Fair guest five times.', 'season', false, 526)
ON CONFLICT (id) DO NOTHING;

-- Each free tier has a reward. Premium heirlooms are existing Barn furnishings
-- and use the habitat claim branch without changing any shop/catalog rows.
INSERT INTO public.season_tiers (season_id, tier, track, reward_type, reward_value, display_label)
SELECT 'snout_season_3', tier, 'free', 'title', jsonb_build_object('title', title), 'Title: ' || title
FROM (VALUES (3, 'Farmhand'), (10, 'Of the Red Barn'), (20, 'Orchard Keeper'), (30, 'Of Rosie''s Farm')) rewards(tier, title)
UNION ALL
SELECT 'snout_season_3', tier, 'free', 'tickles', jsonb_build_object('amount', amount), amount || ' tickles'
FROM generate_series(1, 30) tiers(tier)
CROSS JOIN LATERAL (SELECT 25 + 25 * ((tier - 1) / 5) AS amount) pay
WHERE tier NOT IN (3, 10, 20, 30)
UNION ALL
SELECT 'snout_season_3', tier, 'premium', 'habitat', jsonb_build_object('item_id', item), label
FROM (VALUES
	(5, 'strawberry_jam_jar', 'Strawberry Jam Jar'),
	(10, 'folded_quilt_bench', 'Folded Quilt Bench'),
	(15, 'barrel_side_table', 'Barrel Side Table'),
	(20, 'harvest_moon_print', 'Harvest Moon Print'),
	(25, 'calico_dance_banner', 'Calico Dance Banner'),
	(30, 'mini_fiddle_case', 'Mini Fiddle Case')
) heirlooms(tier, item, label)
ON CONFLICT (season_id, tier, track) DO NOTHING;

-- Restrictive policies preserve the existing SELECT rules for earlier seasons
-- and keep direct API reads of Season 3 dark until the service handover.
CREATE FUNCTION public._season3_flipped()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
	SELECT COALESCE((SELECT enabled FROM public.app_config WHERE key = 'season3_flipped'), false);
$function$;
REVOKE ALL ON FUNCTION public._season3_flipped() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._season3_flipped() TO authenticated;

CREATE POLICY season3_seasons_dark ON public.seasons AS RESTRICTIVE FOR SELECT TO authenticated
	USING (id <> 'snout_season_3' OR public._season3_flipped());
CREATE POLICY season3_tiers_dark ON public.season_tiers AS RESTRICTIVE FOR SELECT TO authenticated
	USING (season_id <> 'snout_season_3' OR public._season3_flipped());

CREATE POLICY season3_seasons_anon ON public.seasons AS RESTRICTIVE FOR SELECT TO anon
	USING (id <> 'snout_season_3');
CREATE POLICY season3_tiers_anon ON public.season_tiers AS RESTRICTIVE FOR SELECT TO anon
	USING (season_id <> 'snout_season_3');

-- The title picker loads the whole catalog. A permanent award stays visible
-- to its owner if the season is rolled back.
CREATE POLICY season3_titles_dark ON public.titles AS RESTRICTIVE FOR SELECT TO authenticated
	USING (
		id NOT IN ('farmhand', 'of_the_red_barn', 'orchard_keeper', 'of_rosie''s_farm', 'feast_companion', 'feast_finisher',
			'fair_host', 'friend_of_the_valley', 'keeper_of_the_guestbook')
		OR public._season3_flipped()
		OR EXISTS (SELECT 1 FROM public.user_titles u WHERE u.title_id = titles.id AND u.user_id = auth.uid())
	);
CREATE POLICY season3_titles_anon ON public.titles AS RESTRICTIVE FOR SELECT TO anon
	USING (id NOT IN ('farmhand', 'of_the_red_barn', 'orchard_keeper', 'of_rosie''s_farm', 'feast_companion', 'feast_finisher',
		'fair_host', 'friend_of_the_valley', 'keeper_of_the_guestbook'));

CREATE OR REPLACE FUNCTION public.active_season()
RETURNS public.seasons
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH pv AS (
    SELECT p.feature_overrides ->> 'season_preview' AS season_id
    FROM public.profiles p
    WHERE auth.uid() IS NOT NULL AND p.id = auth.uid()
  )
  SELECT s.* FROM public.seasons s
  WHERE (s.id <> 'snout_season_3' OR public._season3_flipped())
    AND (
      (s.id <> 'snout_season_3' AND s.id = (SELECT season_id FROM pv) AND s.starts_at > now())
      OR (s.starts_at <= now() AND
        CASE WHEN s.id = 'snout_season_3' THEN s.ends_at > now() ELSE s.ends_at >= now() END)
    )
  ORDER BY
    (s.id = 'snout_season_3') DESC,
    (s.id = (SELECT season_id FROM pv) AND s.starts_at > now()) DESC NULLS LAST,
    s.starts_at DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.active_season() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.active_season() TO authenticated;


-- The shared truffle ledger and meter still advance. Its legacy grant function
-- must return before reading old stage thresholds or issuing prizes/pushes.
CREATE OR REPLACE FUNCTION public.grant_reached_hunger_stage_rewards(
	p_send_push boolean DEFAULT true
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	v_total       bigint;
	v_stage       record;
	v_recipient   record;
	v_stage_landed int;
	v_reward_landed int;
	v_actual      int;
	v_grants      int := 0;
BEGIN
	IF (SELECT enabled FROM public.app_config WHERE key = 'season3_flipped') THEN
		RETURN 0;
	END IF;
	SELECT total INTO v_total FROM public.hunger_drain WHERE id = true;

	FOR v_stage IN
		SELECT * FROM (VALUES
			('stuffed'::text,  600::bigint,  'Stuffed'::text, 'gorged'::text),
			('full'::text,    1800::bigint,  'Full'::text,    'stuffed'::text),
			('peckish'::text, 3600::bigint,  'Peckish'::text, 'full'::text),
			('hungry'::text,  6000::bigint,  'Hungry'::text,  'peckish'::text),
			('famished'::text,9000::bigint,  'Famished'::text,'hungry'::text)
		) AS stages(stage_key, threshold, stage_name, contribution_stage)
		ORDER BY threshold
	LOOP
		IF COALESCE(v_total, 0) < v_stage.threshold THEN CONTINUE; END IF;

		INSERT INTO public.hunger_stage_unlocks (stage_key, threshold)
			VALUES (v_stage.stage_key, v_stage.threshold)
			ON CONFLICT (stage_key) DO NOTHING;
		GET DIAGNOSTICS v_stage_landed = ROW_COUNT;
		IF v_stage_landed = 0 THEN CONTINUE; END IF;

		-- A live crossing pays only pigs who dug during the stage just completed.
		-- A migration-time backfill cannot reconstruct the old global ordering
		-- precisely, so it generously includes every historical contributor.
		FOR v_recipient IN
			SELECT DISTINCT user_id
			FROM public.war_rootings
			WHERE submitted_at IS NOT NULL
			  AND credited_finds > 0
			  AND (NOT p_send_push OR hunger_stage_key = v_stage.contribution_stage)
		LOOP
			INSERT INTO public.hunger_stage_rewards (stage_key, user_id)
				VALUES (v_stage.stage_key, v_recipient.user_id)
				ON CONFLICT (stage_key, user_id) DO NOTHING;
			GET DIAGNOSTICS v_reward_landed = ROW_COUNT;
			IF v_reward_landed = 0 THEN CONTINUE; END IF;

			v_actual := public.mint_truffles(
				v_recipient.user_id,
				15,
				'hunger_stage_' || v_stage.stage_key,
				NULL
			);
			UPDATE public.hunger_stage_rewards
				SET reward = v_actual
				WHERE stage_key = v_stage.stage_key AND user_id = v_recipient.user_id;
			v_grants := v_grants + 1;

			BEGIN
				INSERT INTO public.system_announcements (user_id, kind, title, body, data)
				VALUES (
					v_recipient.user_id,
					'hunger_stage_reward',
					'The herd reached ' || v_stage.stage_name,
					CASE WHEN v_actual > 0
						THEN '+' || v_actual || ' Golden Truffles. You helped starve the Great Hungerer.'
						ELSE 'You helped starve the Great Hungerer. Your truffle pouch is already full.'
					END,
					jsonb_build_object(
						'stage', v_stage.stage_key,
						'threshold', v_stage.threshold,
						'reward', v_actual,
						'screen', 'season'
					)
				);
			EXCEPTION WHEN OTHERS THEN NULL;
			END;

			IF p_send_push AND v_actual > 0 THEN
				BEGIN
					PERFORM public.send_push_to_user(
						v_recipient.user_id,
						'The herd reached ' || v_stage.stage_name,
						'+' || v_actual || ' Golden Truffles — the Hungerer is weakening.',
						jsonb_build_object(
							'kind', 'hunger_stage_reward',
							'stage', v_stage.stage_key,
							'reward', v_actual,
							'screen', 'season',
							'foreground', 'quiet'
						)
					);
				EXCEPTION WHEN OTHERS THEN NULL;
				END;
			END IF;
		END LOOP;
	END LOOP;

	RETURN v_grants;
END;
$function$;

REVOKE ALL ON FUNCTION public.grant_reached_hunger_stage_rewards(boolean)
	FROM PUBLIC, anon, authenticated;


-- Historical Board reads and handover snapshots are private to the backend.
CREATE TABLE public.season2_tickle_standings (
	user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
	username text,
	tickles_earned bigint NOT NULL,
	rank integer NOT NULL,
	hidden boolean NOT NULL,
	archived_at timestamptz NOT NULL
);
ALTER TABLE public.season2_tickle_standings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.season2_tickle_standings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.season2_tickle_standings TO service_role;

CREATE FUNCTION public.grant_season2_finale()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	n_granted integer;
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended('season3_flip', 0));

	INSERT INTO public.user_titles (user_id, title_id)
	SELECT p.user_id, reward.title_id
	FROM public.user_season_progress p
	JOIN public.seasons s ON s.id = p.season_id
	CROSS JOIN LATERAL (
		SELECT 'feast_companion' AS title_id WHERE p.xp > 0 OR p.wallow_count > 0
		UNION ALL
		SELECT 'feast_finisher' WHERE p.xp >= s.total_tiers * s.xp_per_tier OR p.wallow_count > 0
	) reward
	WHERE p.season_id = 'snout_season_2'
	ON CONFLICT (user_id, title_id) DO NOTHING;

	GET DIAGNOSTICS n_granted = ROW_COUNT;
	RETURN jsonb_build_object('ok', true, 'granted', n_granted);
END;
$function$;
REVOKE ALL ON FUNCTION public.grant_season2_finale() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_season2_finale() TO service_role;

CREATE FUNCTION public.my_season_2_finale()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	uid uuid := auth.uid();
	s2_xp integer;
	laps integer;
	finish_xp integer;
	title_ids text[];
BEGIN
	IF uid IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;

	SELECT COALESCE(p.xp, 0), COALESCE(p.wallow_count, 0), s.total_tiers * s.xp_per_tier
	INTO s2_xp, laps, finish_xp
	FROM public.seasons s
	LEFT JOIN public.user_season_progress p ON p.user_id = uid AND p.season_id = s.id
	WHERE s.id = 'snout_season_2';

	SELECT COALESCE(array_agg(title_id ORDER BY title_id), ARRAY[]::text[]) INTO title_ids
	FROM public.user_titles
	WHERE user_id = uid AND title_id IN ('feast_companion', 'feast_finisher');

	RETURN jsonb_build_object(
		'ok', true, 'eligible', s2_xp > 0 OR laps > 0, 'finished', s2_xp >= finish_xp OR laps > 0,
		'xp', s2_xp, 'wallow_laps', laps, 'granted', cardinality(title_ids) > 0, 'title_ids', title_ids
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.my_season_2_finale() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_season_2_finale() TO authenticated;

-- Refuse an incomplete handover instead of reporting success after a missing
-- flag, or resetting balances when only the flag has been edited by hand.
CREATE FUNCTION public._lock_season3_handover()
RETURNS boolean
LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE
	flipped boolean;
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended('season3_flip', 0));
	SELECT enabled INTO flipped FROM public.app_config
	WHERE key = 'season3_flipped' FOR UPDATE NOWAIT;
	IF flipped IS NULL OR flipped IS DISTINCT FROM (
		EXISTS (SELECT FROM public.app_settings WHERE key = 'season3_flip')
	) THEN
		RAISE EXCEPTION 'Season 3 flag and handover snapshot are inconsistent'
			USING ERRCODE = '55000';
	END IF;
	RETURN flipped;
END;
$function$;
REVOKE ALL ON FUNCTION public._lock_season3_handover() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.flip_season_3(
	p_at timestamptz DEFAULT (date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
	p_weeks integer DEFAULT 8
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	s2 public.seasons%ROWTYPE;
	s3 public.seasons%ROWTYPE;
	saved_settings jsonb;
	cutover jsonb;
	meter_total bigint;
	monday_utc timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	season_end timestamptz;
BEGIN
	IF public._lock_season3_handover() THEN
		RETURN jsonb_build_object('ok', true, 'already_flipped', true);
	END IF;

	IF p_at IS DISTINCT FROM monday_utc THEN
		RAISE EXCEPTION 'flip_season_3: p_at must be this week''s Monday at 00:00 UTC' USING ERRCODE = '22023';
	END IF;
	IF p_weeks IS NULL OR p_weeks NOT BETWEEN 1 AND 26 THEN
		RAISE EXCEPTION 'flip_season_3: p_weeks must be between 1 and 26' USING ERRCODE = '22023';
	END IF;

	season_end := p_at + make_interval(hours => 168 * p_weeks);

	-- Fail cleanly on contending writes. Every snapshot and reset uses the same
	-- committed balances, baselines and meter, including newly inserted rows.
	LOCK TABLE public.seasons, public.user_season_progress, public.hunger_drain,
		public.profiles, public.user_items, public.app_settings IN SHARE ROW EXCLUSIVE MODE NOWAIT;

	SELECT * INTO STRICT s2 FROM public.seasons WHERE id = 'snout_season_2';
	SELECT * INTO STRICT s3 FROM public.seasons WHERE id = 'snout_season_3';
	IF p_at <= s2.starts_at OR season_end <= now()
		OR EXISTS (
			SELECT 1 FROM public.seasons s
			WHERE s.id NOT IN (s2.id, s3.id) AND s.starts_at > s2.starts_at AND s.starts_at <= now()
		)
	THEN
		RAISE EXCEPTION 'flip_season_3: invalid handover from The Feast' USING ERRCODE = '22023';
	END IF;

	SELECT COALESCE(jsonb_agg(to_jsonb(a)), '[]'::jsonb) INTO saved_settings
	FROM public.app_settings a WHERE key IN ('season_meter', 'board_sort_column');

	cutover := jsonb_build_object(
		'flipped_at', p_at, 's2_ends_at', s2.ends_at, 's3_starts_at', s3.starts_at,
		's3_ends_at', s3.ends_at, 'settings', saved_settings
	);
	INSERT INTO public.app_settings (key, value) VALUES ('season3_flip', cutover)
	ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

	DELETE FROM public.season2_tickle_standings WHERE user_id IS NOT NULL;
	INSERT INTO public.season2_tickle_standings
		(user_id, username, tickles_earned, rank, hidden, archived_at)
	SELECT p.id, p.username, p.season_tickles_earned,
		row_number() OVER (ORDER BY
			p.is_test IS NOT FALSE OR p.hide_from_leaderboard IS NOT FALSE,
			p.season_tickles_earned DESC, p.id),
		p.is_test IS NOT FALSE OR p.hide_from_leaderboard IS NOT FALSE, p_at
	FROM public.profiles p
	JOIN auth.users u ON u.id = p.id
	WHERE p.season_tickles_earned > 0 AND p.username IS NOT NULL AND p.username <> '';

	INSERT INTO public.season_reset_archive (user_id, season_id, kind, payload, archived_at)
	SELECT p.id, s3.id, 'board', jsonb_build_object('tickles_board_baseline', p.tickles_board_baseline), p_at
	FROM public.profiles p JOIN auth.users u ON u.id = p.id;

	INSERT INTO public.season_reset_archive (user_id, season_id, kind, payload, archived_at)
	SELECT ui.user_id, s3.id, 'tickle_bank',
		jsonb_build_object('balance', COALESCE(public.tickle_balance(ui.user_id), ui.item_count)), p_at
	FROM public.user_items ui JOIN auth.users u ON u.id = ui.user_id;

	UPDATE public.profiles p SET tickles_board_baseline = COALESCE(p.tickles_earned, 0)
	FROM public.season_reset_archive a
	WHERE a.user_id = p.id AND a.season_id = s3.id AND a.kind = 'board';

	UPDATE public.user_items ui SET item_count = 0, last_increment = now(), regen_progress = 0
	FROM public.season_reset_archive a
	WHERE a.user_id = ui.user_id AND a.season_id = s3.id AND a.kind = 'tickle_bank';

	SELECT total INTO meter_total FROM public.hunger_drain WHERE id = true;
	INSERT INTO public.app_settings (key, value)
	VALUES
		('season_meter', jsonb_build_object('season_id', s3.id, 'baseline', COALESCE(meter_total, 0),
			'set_at', p_at, 'thresholds', ARRAY[25, 60, 100, 150, 200])),
		('board_sort_column', '{"column": "season_tickles_earned"}')
	ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

	UPDATE public.seasons SET ends_at = LEAST(ends_at, p_at) WHERE id = s2.id;
	UPDATE public.seasons SET starts_at = p_at, ends_at = season_end
	WHERE id = s3.id;
	UPDATE public.app_config SET enabled = true, updated_at = now() WHERE key = 'season3_flipped';

	RETURN jsonb_build_object('ok', true, 'already_flipped', false, 'finale', public.grant_season2_finale());
END;
$function$;

CREATE FUNCTION public.unflip_season_3()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	cutover jsonb;
BEGIN
	IF NOT public._lock_season3_handover() THEN
		RETURN jsonb_build_object('ok', true, 'already_unflipped', true);
	END IF;

	LOCK TABLE public.seasons, public.profiles, public.user_items, public.app_settings
		IN SHARE ROW EXCLUSIVE MODE NOWAIT;
	SELECT value INTO STRICT cutover FROM public.app_settings WHERE key = 'season3_flip';

	UPDATE public.seasons SET ends_at = (cutover ->> 's2_ends_at')::timestamptz
	WHERE id = 'snout_season_2';
	UPDATE public.seasons SET starts_at = (cutover ->> 's3_starts_at')::timestamptz,
		ends_at = (cutover ->> 's3_ends_at')::timestamptz
	WHERE id = 'snout_season_3';

	-- Restore original baselines. Earnings made on the farm now count on the
	-- resumed Board. A pig created after the flip has no archived baseline.
	UPDATE public.profiles p SET tickles_board_baseline = (a.payload ->> 'tickles_board_baseline')::bigint
	FROM public.season_reset_archive a
	WHERE a.user_id = p.id AND a.season_id = 'snout_season_3' AND a.kind = 'board';

	-- Combine the old effective bank with the current effective bank. The
	-- normal regen cap limits future regeneration but permits an over-cap
	-- stored balance. Settle elapsed regeneration before adding so no earned
	-- tickles disappear when the sum exceeds the cap.
	UPDATE public.user_items ui
	SET item_count = COALESCE(public.tickle_balance(ui.user_id), ui.item_count) + (a.payload ->> 'balance')::integer,
		last_increment = now(),
		regen_progress = (SELECT fraction FROM public._tickle_regen_snapshot(ui.user_id, ui.last_increment, ui.regen_progress))
	FROM public.season_reset_archive a
	WHERE a.user_id = ui.user_id AND a.season_id = 'snout_season_3' AND a.kind = 'tickle_bank'
		AND (a.payload ->> 'balance')::integer > 0;

	DELETE FROM public.season_reset_archive WHERE season_id = 'snout_season_3';
	DELETE FROM public.season2_tickle_standings WHERE user_id IS NOT NULL;
	DELETE FROM public.app_settings WHERE key IN ('season_meter', 'board_sort_column', 'season3_flip');
	INSERT INTO public.app_settings (key, value, description, updated_at)
	SELECT r.key, r.value, r.description, r.updated_at
	FROM jsonb_populate_recordset(NULL::public.app_settings, cutover -> 'settings') r;

	UPDATE public.app_config SET enabled = false, updated_at = now() WHERE key = 'season3_flipped';
	RETURN jsonb_build_object('ok', true, 'already_unflipped', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.flip_season_3(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flip_season_3(timestamptz, integer) TO service_role;
REVOKE ALL ON FUNCTION public.unflip_season_3() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unflip_season_3() TO service_role;
