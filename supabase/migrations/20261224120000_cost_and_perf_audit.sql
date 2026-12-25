-- Cost & performance audit migration (adversarially verified):
--   1. Missing hot-path indexes (bounties, tickle triggers, friendships, market,
--      auto-tickler cron, username autocomplete, alignment/pair boards, play invites).
--   2. supa-01: Indexed valid_time_zones lookup table + set-based
--      dispatch_feeding_open_pushes() + reschedule feeding-open-pushes to */15.
--   3. supa-02: Compute active 3 slots first in my_weekly_bounties() and
--      notify_ready_bounties() (fixes production 57014 timeouts).
--   4. supa-03: Eliminate full season_state() + 10 correlated hats subqueries
--      from _home_stats_before_streak() (keeps home_stats() wrapper intact) and
--      deduplicate _regen_secs_for_wallow() calls in season_state() (4x -> 2x).
--   5. supa-04: UNION index scans in friend_ids() / record_leaderboard_passes()
--      and zero-write non-milestone tickles in try_claim_achievements_pre_relics().
--   6. supa-06: Skip roll_lucky_numbers() after 1st tickle/day and shorten
--      daily_lucky_state global lock hold in _update_profile_and_item_count_before_streak().
--   7. supa-07: Skip idle settle_tickles() and repeat no-op writes in
--      _process_auto_tickler_user() (preserving initial last_processed_at stamp).
--   8. supa-10 & trades: Drop unused tickle_info() in finalize_rewarded_ad(),
--      add atomic service_role-only deactivate_revenuecat_vip(), and bound
--      fulfilled rows (keeping all pending rows) in my_tickle_trades().

-- ════════════════════════════════════════════════════════════════════════════
-- 1. Missing hot-path indexes
-- ════════════════════════════════════════════════════════════════════════════

-- Bounties & Inbox (supa-02)
CREATE INDEX IF NOT EXISTS blessings_receiver_sent_idx
	ON public.blessings (receiver_id, sent_at DESC);

CREATE INDEX IF NOT EXISTS curses_receiver_sent_idx
	ON public.curses (receiver_id, sent_at DESC);

CREATE INDEX IF NOT EXISTS curses_receiver_cleared_idx
	ON public.curses (receiver_id, cleared_at DESC)
	WHERE cleared_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS tickle_trades_target_fulfilled_idx
	ON public.tickle_trades (target_id, fulfilled_at DESC)
	INCLUDE (created_at, requester_id)
	WHERE status = 'fulfilled';

CREATE INDEX IF NOT EXISTS tickle_trades_requester_fulfilled_idx
	ON public.tickle_trades (requester_id, fulfilled_at DESC)
	INCLUDE (created_at, target_id)
	WHERE status = 'fulfilled';

-- Accepted friendships receiver side + pass dedupe (supa-04, srv-02)
CREATE INDEX IF NOT EXISTS friendships_accepted_receiver_idx
	ON public.friendships (receiver_id, requester_id)
	WHERE status = 'accepted';

CREATE INDEX IF NOT EXISTS leaderboard_events_dedupe_idx
	ON public.leaderboard_events (passer_id, passed_id, created_at DESC);

-- Market direct offers ping (supa-05)
CREATE INDEX IF NOT EXISTS market_offers_open_target_idx
	ON public.market_offers (target_id, id DESC)
	WHERE status = 'open' AND target_id IS NOT NULL;

-- Auto-tickler cron sweep (supa-07)
CREATE INDEX IF NOT EXISTS user_contraptions_active_idx
	ON public.user_contraptions (contraption_id, active_until)
	WHERE active_until IS NOT NULL;

-- Username prefix autocomplete + alignment leaderboard without tickle write-amp (supa-08)
CREATE INDEX IF NOT EXISTS profiles_username_lower_pattern_idx
	ON public.profiles (lower(username) text_pattern_ops)
	WHERE username IS NOT NULL;

CREATE INDEX IF NOT EXISTS profiles_alignment_pos_idx
	ON public.profiles (alignment_score DESC)
	WHERE alignment_score > 0
	  AND username IS NOT NULL
	  AND username <> ''
	  AND COALESCE(hide_from_leaderboard, false) = false;

CREATE INDEX IF NOT EXISTS profiles_alignment_neg_idx
	ON public.profiles (alignment_score ASC)
	WHERE alignment_score < 0
	  AND username IS NOT NULL
	  AND username <> ''
	  AND COALESCE(hide_from_leaderboard, false) = false;

-- Pair / enemy leaderboards user_b lookup (supa-09)
CREATE INDEX IF NOT EXISTS pair_bonds_user_b_idx
	ON public.pair_bonds (user_b);

-- Play server open-invite boot scan (srv-06)
CREATE INDEX IF NOT EXISTS play_invites_active_expires_idx
	ON public.play_invites (expires_at)
	WHERE status IN ('open', 'full', 'accepted');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. supa-01: Indexed valid_time_zones + set-based feeding push dispatch + */15
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.valid_time_zones (
	name text PRIMARY KEY
);
ALTER TABLE public.valid_time_zones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.valid_time_zones FROM PUBLIC, anon, authenticated;

INSERT INTO public.valid_time_zones (name)
SELECT name FROM pg_catalog.pg_timezone_names
ON CONFLICT (name) DO NOTHING;

CREATE OR REPLACE FUNCTION public._valid_feeding_time_zone(p_zone text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
	SELECT p_zone IS NOT NULL
	   AND length(p_zone) BETWEEN 1 AND 100
	   AND EXISTS (SELECT 1 FROM public.valid_time_zones WHERE name = p_zone);
$function$;
REVOKE ALL ON FUNCTION public._valid_feeding_time_zone(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_feeding_time_zone(p_time_zone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	p public.profiles%ROWTYPE;
	setting_mode text;
	has_rootings boolean;
	boundary timestamptz;
	effective_zone text;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;
	IF NOT public._valid_feeding_time_zone(p_time_zone) THEN
		-- Fallback to pg_timezone_names on cache miss so future OS tzdata
		-- updates are absorbed automatically without a migration.
		IF p_time_zone IS NOT NULL
			AND length(p_time_zone) BETWEEN 1 AND 100
			AND EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_time_zone)
		THEN
			INSERT INTO public.valid_time_zones (name)
			VALUES (p_time_zone)
			ON CONFLICT (name) DO NOTHING;
		ELSE
			RETURN jsonb_build_object('ok', false, 'reason', 'invalid_time_zone');
		END IF;
	END IF;

	SELECT * INTO p FROM public.profiles WHERE id = caller_id FOR UPDATE;
	IF p.feeding_time_zone_effective_at IS NOT NULL
		AND p.feeding_time_zone_effective_at <= now()
		AND public._valid_feeding_time_zone(p.pending_feeding_time_zone) THEN
		UPDATE public.profiles
		SET feeding_time_zone = p.pending_feeding_time_zone,
			pending_feeding_time_zone = NULL,
			feeding_time_zone_effective_at = NULL
		WHERE id = caller_id
		RETURNING * INTO p;
	END IF;
	SELECT COALESCE(value->>'mode', 'uniform')
	INTO setting_mode
	FROM public.app_settings
	WHERE key = 'feeding_schedule';

	IF p.feeding_time_zone_changed_at IS NOT NULL
		AND p.feeding_time_zone_changed_at > now() - interval '30 days'
		AND p_time_zone IS DISTINCT FROM COALESCE(p.pending_feeding_time_zone, p.feeding_time_zone) THEN
		RETURN jsonb_build_object(
			'ok', false,
			'reason', 'time_zone_change_cooldown',
			'feeding_time_zone', COALESCE(public._feeding_zone_at(caller_id, now()), 'America/New_York'),
			'pending_feeding_time_zone', p.pending_feeding_time_zone,
			'pending_effective_at', p.feeding_time_zone_effective_at,
			'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
		);
	END IF;
	IF p.feeding_time_zone IS NOT NULL
		AND p_time_zone = COALESCE(public._feeding_zone_at(caller_id, now()), 'America/New_York') THEN
		RETURN jsonb_build_object(
			'ok', true,
			'feeding_time_zone', p_time_zone,
			'pending_feeding_time_zone', p.pending_feeding_time_zone,
			'pending_effective_at', p.feeding_time_zone_effective_at,
			'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
		);
	END IF;

	SELECT EXISTS (SELECT 1 FROM public.war_rootings WHERE user_id = caller_id)
	INTO has_rootings;
	IF setting_mode <> 'commuter_local' OR NOT has_rootings THEN
		UPDATE public.profiles
		SET feeding_time_zone = p_time_zone,
			pending_feeding_time_zone = NULL,
			feeding_time_zone_effective_at = NULL,
			feeding_time_zone_changed_at = now()
		WHERE id = caller_id;
	ELSE
		boundary := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '7 days';
		UPDATE public.profiles
		SET pending_feeding_time_zone = p_time_zone,
			feeding_time_zone_effective_at = boundary,
			feeding_time_zone_changed_at = now()
		WHERE id = caller_id;
	END IF;

	SELECT * INTO p FROM public.profiles WHERE id = caller_id;
	effective_zone := COALESCE(public._feeding_zone_at(caller_id, now()), 'America/New_York');
	RETURN jsonb_build_object(
		'ok', true,
		'feeding_time_zone', effective_zone,
		'pending_feeding_time_zone', p.pending_feeding_time_zone,
		'pending_effective_at', p.feeding_time_zone_effective_at,
		'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.set_feeding_time_zone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_feeding_time_zone(text) TO authenticated;

-- Set-based dispatch: read app_settings once, evaluate _patch_clock_at_zone
-- once per DISTINCT effective timezone, anti-join already-delivered/already-dug
-- users in SQL, and keep public.send_push_to_user() for failure isolation and
-- db-harness smoke compatibility.
CREATE OR REPLACE FUNCTION public.dispatch_feeding_open_pushes(p_at timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	v_schedule jsonb;
	target record;
	delivery_window bigint;
	push_result jsonb;
	queued int := 0;
	suppressed int := 0;
BEGIN
	SELECT value INTO v_schedule
	FROM public.app_settings
	WHERE key = 'feeding_schedule';

	FOR target IN
		WITH eligible AS (
			SELECT DISTINCT
				p.id,
				CASE
					WHEN p.feeding_time_zone_effective_at IS NOT NULL
						AND p.feeding_time_zone_effective_at <= p_at
						AND tz_p.name IS NOT NULL
						THEN tz_p.name
					WHEN tz_c.name IS NOT NULL
						THEN tz_c.name
					ELSE 'America/New_York'
				END AS zone_name
			FROM public.profiles p
			JOIN public.crew_members cm ON cm.user_id = p.id
			JOIN public.crews c ON c.id = cm.crew_id AND c.is_bot = false
			LEFT JOIN public.valid_time_zones tz_p ON tz_p.name = p.pending_feeding_time_zone
			LEFT JOIN public.valid_time_zones tz_c ON tz_c.name = p.feeding_time_zone
			WHERE p.feeding_push_enabled = true
			  AND p.push_permission_granted = true
			  AND p.expo_push_token IS NOT NULL
			  AND p.expo_push_token <> ''
		),
		zones AS (
			SELECT DISTINCT zone_name FROM eligible
		),
		open_zones AS (
			SELECT z.zone_name, clk.window_index
			FROM zones z
			CROSS JOIN LATERAL public._patch_clock_at_zone(p_at, z.zone_name, v_schedule) clk
			WHERE clk.phase_open = true
		)
		SELECT e.id, oz.window_index
		FROM eligible e
		JOIN open_zones oz ON oz.zone_name = e.zone_name
		WHERE NOT EXISTS (
			SELECT 1 FROM public.feeding_push_deliveries fd
			WHERE fd.user_id = e.id AND fd.window_index = oz.window_index
		)
		AND NOT EXISTS (
			SELECT 1 FROM public.war_rootings wr
			WHERE wr.user_id = e.id
			  AND wr.window_index = oz.window_index
			  AND wr.submitted_at IS NOT NULL
		)
	LOOP
		delivery_window := NULL;
		INSERT INTO public.feeding_push_deliveries (user_id, window_index, queued_at)
		VALUES (target.id, target.window_index, p_at)
		ON CONFLICT DO NOTHING
		RETURNING window_index INTO delivery_window;

		IF delivery_window IS NULL THEN
			suppressed := suppressed + 1;
			CONTINUE;
		END IF;

		BEGIN
			push_result := public.send_push_to_user(
				target.id,
				'The patch is open',
				'The Hungerer is gorging — come dig with your Sounder.',
				jsonb_build_object(
					'kind', 'feeding_open',
					'screen', 'season',
					'window_index', target.window_index
				)
			);
			IF COALESCE((push_result->>'ok')::boolean, false) THEN
				UPDATE public.feeding_push_deliveries
				SET request_id = NULLIF(push_result->>'request_id', '')::bigint
				WHERE user_id = target.id AND window_index = target.window_index;
				queued := queued + 1;
			ELSE
				DELETE FROM public.feeding_push_deliveries
				WHERE user_id = target.id AND window_index = target.window_index;
				suppressed := suppressed + 1;
			END IF;
		EXCEPTION WHEN OTHERS THEN
			DELETE FROM public.feeding_push_deliveries
			WHERE user_id = target.id AND window_index = target.window_index;
			suppressed := suppressed + 1;
		END;
	END LOOP;

	RETURN jsonb_build_object('ok', true, 'queued', queued, 'suppressed', suppressed);
END;
$function$;
REVOKE ALL ON FUNCTION public.dispatch_feeding_open_pushes(timestamptz) FROM PUBLIC, anon, authenticated;

-- All IANA timezone offsets are multiples of 15 min, so feeding windows only
-- open on :00 / :15 / :30 / :45; cuts cron runs 15x (43,200 -> 2,880/month).
DO $cron$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
		PERFORM cron.schedule(
			'feeding-open-pushes',
			'*/15 * * * *',
			$$SELECT public.dispatch_feeding_open_pushes();$$
		);
	END IF;
END;
$cron$;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. supa-02: Active-only weekly bounty evaluation (<=4 queries vs 11)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public._bounty_progress_for_code(
	p_user_id uuid,
	p_code text,
	p_wk_start date,
	p_wk_ts timestamptz
)
RETURNS int
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	v_count int := 0;
	v_a int := 0;
	v_b int := 0;
BEGIN
	CASE p_code
		WHEN 'generous_hoof' THEN
			SELECT COUNT(*)::int INTO v_count
			FROM public.tickle_trades
			WHERE target_id = p_user_id AND status = 'fulfilled' AND fulfilled_at >= p_wk_ts;
		WHEN 'well_asked' THEN
			SELECT COUNT(*)::int INTO v_count
			FROM public.tickle_trades
			WHERE requester_id = p_user_id AND status = 'fulfilled' AND fulfilled_at >= p_wk_ts;
		WHEN 'daily_light' THEN
			SELECT COUNT(*)::int INTO v_count
			FROM public.blessings
			WHERE sender_id = p_user_id AND sent_on >= p_wk_start;
		WHEN 'mischief_maker' THEN
			SELECT COUNT(*)::int INTO v_count
			FROM public.curses
			WHERE sender_id = p_user_id AND sent_on >= p_wk_start;
		WHEN 'even_hand' THEN
			SELECT COUNT(*)::int INTO v_a
			FROM public.tickle_trades
			WHERE target_id = p_user_id AND status = 'fulfilled' AND fulfilled_at >= p_wk_ts;
			SELECT COUNT(*)::int INTO v_b
			FROM public.tickle_trades
			WHERE requester_id = p_user_id AND status = 'fulfilled' AND fulfilled_at >= p_wk_ts;
			v_count := LEAST(v_a, 2) + LEAST(v_b, 2);
		WHEN 'social_butterfly' THEN
			SELECT COUNT(DISTINCT partner)::int INTO v_count
			FROM (
				SELECT target_id AS partner
				FROM public.tickle_trades
				WHERE requester_id = p_user_id AND status = 'fulfilled' AND created_at >= p_wk_ts
				UNION
				SELECT requester_id AS partner
				FROM public.tickle_trades
				WHERE target_id = p_user_id AND status = 'fulfilled' AND created_at >= p_wk_ts
			) p;
		WHEN 'lucky_hog' THEN
			SELECT (
				(SELECT COUNT(*)::int FROM public.daily_lucky_claims WHERE user_id = p_user_id AND claimed_at >= p_wk_ts)
				+ (SELECT COUNT(*)::int FROM public.lucky_pig_hits WHERE user_id = p_user_id AND claimed_at >= p_wk_ts)
			) INTO v_count;
		WHEN 'got_blessed' THEN
			SELECT COUNT(*)::int INTO v_count
			FROM public.blessings
			WHERE receiver_id = p_user_id AND sent_at >= p_wk_ts;
		WHEN 'cleanser' THEN
			SELECT COUNT(*)::int INTO v_count
			FROM public.curses
			WHERE receiver_id = p_user_id AND cleared_at IS NOT NULL AND cleared_at >= p_wk_ts;
		WHEN 'bless_distinct' THEN
			SELECT COUNT(DISTINCT receiver_id)::int INTO v_count
			FROM public.blessings
			WHERE sender_id = p_user_id AND sent_on >= p_wk_start;
		WHEN 'curse_distinct' THEN
			SELECT COUNT(DISTINCT receiver_id)::int INTO v_count
			FROM public.curses
			WHERE sender_id = p_user_id AND sent_on >= p_wk_start;
		ELSE
			v_count := 0;
	END CASE;
	RETURN COALESCE(v_count, 0);
END;
$function$;
REVOKE ALL ON FUNCTION public._bounty_progress_for_code(uuid, text, date, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_weekly_bounties()
RETURNS TABLE (
	code          text,
	slot_code     text,
	rerolled      boolean,
	name          text,
	description   text,
	goal          int,
	progress      int,
	reward_snouts int,
	claimed       boolean
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	wk_start  date := public.current_week_start();
	wk_ts     timestamptz := (wk_start::timestamp AT TIME ZONE 'UTC');
	week_num  int := EXTRACT(WEEK FROM (now() AT TIME ZONE 'UTC'))::int;
	pool_size int := 11;
	rot       int;
BEGIN
	IF caller_id IS NULL THEN RETURN; END IF;
	rot := week_num % pool_size;

	RETURN QUERY
	WITH pool(idx, code, name, description, goal, reward_snouts) AS (
		VALUES
		(0,  'generous_hoof',   'Generous Hoof',   'Fulfill 3 trade requests this week.',          3, 150),
		(1,  'well_asked',      'Asked & Answered','Have 3 of your requests fulfilled this week.', 3, 200),
		(2,  'daily_light',     'Daily Light',     'Send 5 blessings this week.',                  5, 100),
		(3,  'mischief_maker',  'Mischief Maker',  'Send 5 curses this week.',                     5, 100),
		(4,  'even_hand',       'Even Hand',       'Give 2 trades and receive 2 this week.',       4, 150),
		(5,  'social_butterfly','Social Butterfly','Trade with 3 different friends this week.',    3, 200),
		(6,  'lucky_hog',       'Lucky Hog',       'Hit a Lucky Pig this week.',                   1, 100),
		(7,  'got_blessed',     'Well-Wished',     'Receive 2 blessings this week.',               2, 100),
		(8,  'cleanser',        'Cleanser',        'Cleanse a curse this week.',                   1,  75),
		(9,  'bless_distinct',  'Patron',          'Bless 3 different friends this week.',         3, 150),
		(10, 'curse_distinct',  'Hexsmith',        'Curse 3 different friends this week.',         3, 150)
	),
	rotation AS (
		SELECT pl.code AS slot_code
		FROM pool pl
		WHERE pl.idx IN (rot, (rot + 1) % pool_size, (rot + 2) % pool_size)
	),
	resolved AS (
		SELECT
			r.slot_code,
			COALESCE(rr.new_code, r.slot_code) AS visible_code,
			(rr.new_code IS NOT NULL) AS rerolled
		FROM rotation r
		LEFT JOIN public.user_bounty_rerolls rr
			ON rr.user_id = caller_id
		   AND rr.week_start = wk_start
		   AND rr.slot_code = r.slot_code
	),
	with_claims AS (
		SELECT
			pl.idx,
			pl.code,
			res.slot_code,
			res.rerolled,
			pl.name,
			pl.description,
			pl.goal,
			pl.reward_snouts,
			EXISTS (
				SELECT 1 FROM public.user_bounty_claims ubc
				WHERE ubc.user_id = caller_id
				  AND ubc.bounty_code = pl.code
				  AND ubc.week_start = wk_start
			) AS is_claimed
		FROM resolved res
		JOIN pool pl ON pl.code = res.visible_code
	)
	SELECT
		wc.code,
		wc.slot_code,
		wc.rerolled,
		wc.name,
		wc.description,
		wc.goal,
		-- Already-claimed slots skip the live counter query while keeping full bar.
		CASE
			WHEN wc.is_claimed THEN wc.goal
			ELSE LEAST(
				public._bounty_progress_for_code(caller_id, wc.code, wk_start, wk_ts),
				wc.goal
			)
		END,
		wc.reward_snouts,
		wc.is_claimed
	FROM with_claims wc
	ORDER BY wc.idx;
END;
$function$;
REVOKE ALL ON FUNCTION public.my_weekly_bounties() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_weekly_bounties() TO authenticated;

CREATE OR REPLACE FUNCTION public.notify_ready_bounties(target_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
	wk_start  date := public.current_week_start();
	wk_ts     timestamptz := (wk_start::timestamp AT TIME ZONE 'UTC');
	pool_size int  := 11;
	rot       int  := EXTRACT(WEEK FROM (now() AT TIME ZONE 'UTC'))::int % pool_size;
	b         record;
BEGIN
	IF target_user_id IS NULL THEN RETURN; END IF;

	FOR b IN
		WITH pool(idx, code, name, goal) AS (
			VALUES
			(0,  'generous_hoof',   'Generous Hoof',    3),
			(1,  'well_asked',      'Asked & Answered', 3),
			(2,  'daily_light',     'Daily Light',      5),
			(3,  'mischief_maker',  'Mischief Maker',   5),
			(4,  'even_hand',       'Even Hand',        4),
			(5,  'social_butterfly','Social Butterfly', 3),
			(6,  'lucky_hog',       'Lucky Hog',        1),
			(7,  'got_blessed',     'Well-Wished',      2),
			(8,  'cleanser',        'Cleanser',         1),
			(9,  'bless_distinct',  'Patron',           3),
			(10, 'curse_distinct',  'Hexsmith',         3)
		),
		rotation AS (
			SELECT pl.code AS slot_code
			FROM pool pl
			WHERE pl.idx IN (rot, (rot + 1) % pool_size, (rot + 2) % pool_size)
		),
		resolved AS (
			SELECT COALESCE(rr.new_code, r.slot_code) AS visible_code
			FROM rotation r
			LEFT JOIN public.user_bounty_rerolls rr
				ON rr.user_id = target_user_id
			   AND rr.week_start = wk_start
			   AND rr.slot_code = r.slot_code
		)
		SELECT pl.code, pl.name, pl.goal
		FROM resolved res
		JOIN pool pl ON pl.code = res.visible_code
		WHERE NOT EXISTS (
			SELECT 1 FROM public.user_bounty_claims c
			WHERE c.user_id = target_user_id
			  AND c.bounty_code = pl.code
			  AND c.week_start = wk_start
		)
		AND NOT EXISTS (
			SELECT 1 FROM public.user_bounty_notified n
			WHERE n.user_id = target_user_id
			  AND n.bounty_code = pl.code
			  AND n.week_start = wk_start
		)
	LOOP
		IF public._bounty_progress_for_code(target_user_id, b.code, wk_start, wk_ts) < b.goal THEN
			CONTINUE;
		END IF;
		INSERT INTO public.user_bounty_notified (user_id, bounty_code, week_start)
		VALUES (target_user_id, b.code, wk_start)
		ON CONFLICT DO NOTHING;
		IF FOUND THEN
			BEGIN
				PERFORM public.send_push_to_user(
					target_user_id,
					'Bounty ready: ' || b.name,
					'Tap Season to claim your snouts.',
					jsonb_build_object(
						'kind', 'bounty_ready',
						'bounty_code', b.code,
						'screen', 'season'
					)
				);
			EXCEPTION WHEN OTHERS THEN
				NULL;
			END;
		END IF;
	END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public.notify_ready_bounties(uuid) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. supa-03: Optimize _home_stats_before_streak() & season_state()
-- ════════════════════════════════════════════════════════════════════════════

-- Keeps outer home_stats() wrapper intact (A5_halloween_costumes_smoke.sql mocks
-- _home_stats_before_streak directly) while eliminating full season_state(),
-- 10 correlated hats subqueries, duplicate user_items read, and duplicate regen_secs_for().
CREATE OR REPLACE FUNCTION public._home_stats_before_streak()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	prof record;
	ui_row record;
	v_cap int := 25;
	v_balance int := 0;
	v_sponsor int := 0;
	v_next_regen int := NULL;
	v_regen_secs int;
	v_hats jsonb := '{}'::jsonb;
	v_season public.seasons;
	v_progress public.user_season_progress;
	v_cycle_xp int;
	v_visible_xp int;
	v_current_tier int := 1;
	v_total_tiers int := 30;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;

	SELECT counter, tickles_earned, is_vip, active_hat_id, active_bow_id,
		active_glasses_id, active_mask_id, active_neck_id, active_aura_id,
		active_background_id, active_held_id, active_tickle_particle_id,
		active_flag_id, seen_67_at
	INTO prof
	FROM public.profiles
	WHERE id = caller_id;

	v_cap := CASE WHEN COALESCE(prof.is_vip, false) THEN 50 ELSE 25 END;

	SELECT
		ui.item_count,
		COALESCE(ui.sponsor_tickle_count, 0) AS sponsor_tickle_count,
		snap.intervals_elapsed,
		snap.fraction,
		snap.current_regen_secs
	INTO ui_row
	FROM public.user_items ui
	CROSS JOIN LATERAL public._tickle_regen_snapshot(
		caller_id, ui.last_increment, ui.regen_progress
	) snap
	WHERE ui.user_id = caller_id;

	IF FOUND THEN
		v_balance := GREATEST(ui_row.item_count, LEAST(v_cap, ui_row.item_count + ui_row.intervals_elapsed));
		v_sponsor := ui_row.sponsor_tickle_count;
		v_regen_secs := ui_row.current_regen_secs;
		v_next_regen := CASE
			WHEN v_balance >= v_cap THEN NULL
			ELSE GREATEST(1, ceil((1 - ui_row.fraction) * ui_row.current_regen_secs)::int)
		END;
	ELSE
		v_cap := 25;
		v_balance := 0;
		v_sponsor := 0;
		v_next_regen := NULL;
		v_regen_secs := public.regen_secs_for(caller_id);
	END IF;

	-- Single batched lookup across all equipped cosmetic IDs instead of 10 subqueries.
	SELECT COALESCE(
		jsonb_object_agg(
			h.id,
			jsonb_build_object('id', h.id, 'category', h.category, 'emoji', h.emoji)
		),
		'{}'::jsonb
	)
	INTO v_hats
	FROM public.hats h
	WHERE h.id = ANY(ARRAY[
		prof.active_hat_id,
		prof.active_bow_id,
		prof.active_glasses_id,
		prof.active_mask_id,
		prof.active_neck_id,
		prof.active_aura_id,
		prof.active_background_id,
		prof.active_held_id,
		prof.active_tickle_particle_id,
		prof.active_flag_id
	]);

	-- Lightweight current_tier / total_tiers without season_state()'s tier/claim/regen JSONB.
	SELECT * INTO v_season FROM public.active_season();
	IF v_season.id IS NOT NULL THEN
		v_total_tiers := v_season.total_tiers;
		SELECT * INTO v_progress
		FROM public.user_season_progress
		WHERE user_id = caller_id AND season_id = v_season.id;

		v_cycle_xp := GREATEST(1, v_season.total_tiers * v_season.xp_per_tier);
		v_visible_xp := GREATEST(
			0,
			COALESCE(v_progress.xp, 0) - COALESCE(v_progress.wallow_count, 0) * v_cycle_xp
		);
		v_current_tier := LEAST(
			v_season.total_tiers,
			GREATEST(1, v_visible_xp / v_season.xp_per_tier + 1)
		);
		IF v_visible_xp >= v_cycle_xp THEN
			v_current_tier := v_season.total_tiers;
		END IF;
	END IF;

	RETURN jsonb_build_object(
		'ok', true,
		'counter', COALESCE(prof.counter, 0),
		'tickles_earned', COALESCE(prof.tickles_earned, 0),
		'happiness', public.happiness_now(caller_id),
		'active_hat_id', prof.active_hat_id,
		'active_hat', CASE WHEN prof.active_hat_id IS NOT NULL THEN v_hats->prof.active_hat_id ELSE NULL END,
		'active_bow_id', prof.active_bow_id,
		'active_bow', CASE WHEN prof.active_bow_id IS NOT NULL THEN v_hats->prof.active_bow_id ELSE NULL END,
		'active_glasses_id', prof.active_glasses_id,
		'active_glasses', CASE WHEN prof.active_glasses_id IS NOT NULL THEN v_hats->prof.active_glasses_id ELSE NULL END,
		'active_mask_id', prof.active_mask_id,
		'active_mask', CASE WHEN prof.active_mask_id IS NOT NULL THEN v_hats->prof.active_mask_id ELSE NULL END,
		'active_neck_id', prof.active_neck_id,
		'active_neck', CASE WHEN prof.active_neck_id IS NOT NULL THEN v_hats->prof.active_neck_id ELSE NULL END,
		'active_aura_id', prof.active_aura_id,
		'active_aura', CASE WHEN prof.active_aura_id IS NOT NULL THEN v_hats->prof.active_aura_id ELSE NULL END,
		'active_background_id', prof.active_background_id,
		'active_background', CASE WHEN prof.active_background_id IS NOT NULL THEN v_hats->prof.active_background_id ELSE NULL END,
		'active_held_id', prof.active_held_id,
		'active_held', CASE WHEN prof.active_held_id IS NOT NULL THEN v_hats->prof.active_held_id ELSE NULL END,
		'active_tickle_particle_id', prof.active_tickle_particle_id,
		'active_tickle_particle', CASE WHEN prof.active_tickle_particle_id IS NOT NULL THEN v_hats->prof.active_tickle_particle_id ELSE NULL END,
		'active_flag_id', prof.active_flag_id,
		'active_flag', CASE WHEN prof.active_flag_id IS NOT NULL THEN v_hats->prof.active_flag_id ELSE NULL END,
		'balance', v_balance + v_sponsor,
		'sponsor_balance', v_sponsor,
		'cap', v_cap,
		'next_regen_seconds', v_next_regen,
		'regen_seconds', v_regen_secs,
		'seen_67_at', prof.seen_67_at,
		'current_tier', v_current_tier,
		'total_tiers', v_total_tiers
	);
END;
$function$;
REVOKE ALL ON FUNCTION public._home_stats_before_streak() FROM PUBLIC, anon, authenticated;

-- Inline 6-rank wallow tuning + single profiles lookup in season_state() so
-- _regen_secs_for_wallow() runs 2x instead of 4x.
CREATE OR REPLACE FUNCTION public.season_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	season public.seasons;
	progress public.user_season_progress;
	current_tier int;
	caller_is_vip boolean := false;
	caller_wallow_count int := 0;
	caller_motes int := 0;
	cycle_xp int;
	visible_xp int;
BEGIN
	SELECT * INTO season FROM public.active_season();
	IF season.id IS NULL THEN
		RETURN jsonb_build_object('active', false);
	END IF;

	IF caller_id IS NOT NULL THEN
		SELECT * INTO progress
		FROM public.user_season_progress
		WHERE user_id = caller_id AND season_id = season.id;

		SELECT
			COALESCE(is_vip, false),
			COALESCE(wallow_count, 0),
			COALESCE(mote_balance, 0)
		INTO caller_is_vip, caller_wallow_count, caller_motes
		FROM public.profiles
		WHERE id = caller_id;
	END IF;

	cycle_xp := GREATEST(1, season.total_tiers * season.xp_per_tier);
	visible_xp := GREATEST(
		0,
		COALESCE(progress.xp, 0) - COALESCE(progress.wallow_count, 0) * cycle_xp
	);
	current_tier := LEAST(
		season.total_tiers,
		GREATEST(1, visible_xp / season.xp_per_tier + 1)
	);
	IF visible_xp >= cycle_xp THEN
		current_tier := season.total_tiers;
	END IF;

	RETURN jsonb_build_object(
		'active', true,
		'season', to_jsonb(season),
		'tiers', (
			SELECT jsonb_agg(to_jsonb(t) ORDER BY t.tier, t.track)
			FROM public.season_tiers t
			WHERE t.season_id = season.id
		),
		'xp', visible_xp,
		'lifetime_season_xp', COALESCE(progress.xp, 0),
		'current_tier', current_tier,
		'premium_unlocked', (COALESCE(progress.premium_unlocked, false) OR caller_is_vip),
		'premium_plus_unlocked', COALESCE(progress.premium_plus_unlocked, false),
		'wallow_count', caller_wallow_count,
		'motes', caller_motes,
		'season_wallow_count', COALESCE(progress.wallow_count, 0),
		'can_wallow', visible_xp >= cycle_xp,
		'wallow_power_level', LEAST(6, caller_wallow_count),
		'wallow_regen_percent', public._wallow_regen_percent(caller_wallow_count),
		'wallow_next_regen_percent', public._wallow_regen_percent(caller_wallow_count + 1),
		'wallow_regen_seconds', public._regen_secs_for_wallow(caller_id, caller_wallow_count),
		'wallow_next_regen_seconds', public._regen_secs_for_wallow(caller_id, caller_wallow_count + 1),
		'wallow_visit_hours', public._wallow_visit_hours(caller_wallow_count),
		'wallow_next_visit_hours', public._wallow_visit_hours(caller_wallow_count + 1),
		'wallow_tiers', COALESCE((
			SELECT jsonb_agg(jsonb_build_object(
				'tier', wt.tier,
				'track', 'free',
				'reward_type', wt.reward_type,
				'reward_value', wt.reward_value,
				'display_label', wt.display_label
			) ORDER BY wt.tier)
			FROM public._eligible_wallow_tiers() wt
			WHERE wt.tier <= season.total_tiers
		), '[]'::jsonb),
		'wallow_claims', COALESCE((
			SELECT jsonb_agg(jsonb_build_object('tier', c.tier, 'track', 'free'))
			FROM public.user_wallow_tier_claims c
			WHERE c.user_id = caller_id
			  AND c.season_id = season.id
			  AND c.wallow_lap = COALESCE(progress.wallow_count, 0)
		), '[]'::jsonb),
		'claims', COALESCE((
			SELECT jsonb_agg(jsonb_build_object('tier', tier, 'track', track))
			FROM public.user_tier_claims
			WHERE user_id = caller_id AND season_id = season.id
		), '[]'::jsonb)
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.season_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.season_state() TO authenticated, anon;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. supa-04: UNION friendship index scans & zero-write non-milestone tickles
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.friend_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
	SELECT receiver_id
	FROM public.friendships
	WHERE status = 'accepted' AND requester_id = auth.uid()
	UNION
	SELECT requester_id
	FROM public.friendships
	WHERE status = 'accepted' AND receiver_id = auth.uid();
$function$;
REVOKE ALL ON FUNCTION public.friend_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.friend_ids() TO authenticated;

CREATE OR REPLACE FUNCTION public.record_leaderboard_passes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	friend_row record;
BEGIN
	IF NEW.tickles_earned IS NULL
	   OR OLD.tickles_earned IS NULL
	   OR NEW.tickles_earned <= OLD.tickles_earned THEN
		RETURN NEW;
	END IF;

	FOR friend_row IN
		WITH friend_ids AS (
			SELECT receiver_id AS uid
			FROM public.friendships
			WHERE status = 'accepted' AND requester_id = NEW.id
			UNION
			SELECT requester_id AS uid
			FROM public.friendships
			WHERE status = 'accepted' AND receiver_id = NEW.id
		)
		SELECT p.id AS friend_id, p.tickles_earned AS friend_tickles
		FROM public.profiles p
		JOIN friend_ids f ON f.uid = p.id
		WHERE p.tickles_earned > OLD.tickles_earned
		  AND p.tickles_earned <= NEW.tickles_earned
		  AND p.id <> NEW.id
		LIMIT 25
	LOOP
		IF EXISTS (
			SELECT 1 FROM public.leaderboard_events
			WHERE passer_id = NEW.id
			  AND passed_id = friend_row.friend_id
			  AND created_at > now() - interval '60 seconds'
		) THEN
			CONTINUE;
		END IF;

		INSERT INTO public.leaderboard_events
			(passer_id, passed_id, passer_tickles, passed_tickles)
		VALUES
			(NEW.id, friend_row.friend_id, NEW.tickles_earned, friend_row.friend_tickles);
	END LOOP;

	RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_leaderboard_passes() FROM PUBLIC, anon, authenticated;

-- Carries all 13 categories verbatim from 20260714000000_coop_dig_rebuild.sql
-- under its renamed internal name (20260771000000_relic_achievements.sql wraps it).
-- Skips already-claimed non-top tiers and performs 0 writes on non-milestone tickles.
CREATE OR REPLACE FUNCTION public.try_claim_achievements_pre_relics(
	target_user_id uuid,
	cat text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	current_progress int;
	a                record;
	claims_made      int := 0;
	new_level        int;
	existing_level   int;
	bonus_snouts     int;
BEGIN
	current_progress := CASE cat
		WHEN 'trade_giver'        THEN public.trade_given_total(target_user_id)
		WHEN 'trade_receiver'     THEN public.trade_received_total(target_user_id)
		WHEN 'bless_distinct'     THEN (
			SELECT COUNT(DISTINCT receiver_id)::int
			FROM public.blessings WHERE sender_id = target_user_id)
		WHEN 'curse_distinct'     THEN (
			SELECT COUNT(DISTINCT receiver_id)::int
			FROM public.curses WHERE sender_id = target_user_id)
		WHEN 'alignment_positive' THEN
			GREATEST(0, COALESCE(
				(SELECT alignment_max_pos FROM public.profiles WHERE id = target_user_id),
				0))
		WHEN 'alignment_negative' THEN
			GREATEST(0, -COALESCE(
				(SELECT alignment_max_neg FROM public.profiles WHERE id = target_user_id),
				0))
		WHEN 'blessings_received' THEN (
			SELECT COUNT(*)::int FROM public.blessings WHERE receiver_id = target_user_id)
		WHEN 'friend_count'       THEN (
			SELECT COUNT(*)::int FROM (
				SELECT receiver_id FROM public.friendships
				WHERE status = 'accepted' AND requester_id = target_user_id
				UNION
				SELECT requester_id FROM public.friendships
				WHERE status = 'accepted' AND receiver_id = target_user_id
			) f)
		WHEN 'lucky_count'        THEN (
			(SELECT COUNT(*)::int FROM public.daily_lucky_claims WHERE user_id = target_user_id)
			+ (SELECT COUNT(*)::int FROM public.lucky_pig_hits WHERE user_id = target_user_id))
		WHEN 'tickle_volume'      THEN
			GREATEST(0, COALESCE(
				(SELECT tickles_earned FROM public.profiles WHERE id = target_user_id),
				0))
		WHEN 'truffles_dug'       THEN (
			SELECT COUNT(*)::int FROM public.war_truffles WHERE user_id = target_user_id)
		WHEN 'dig_count'          THEN (
			SELECT COUNT(*)::int FROM public.war_rootings
			WHERE user_id = target_user_id AND submitted_at IS NOT NULL)
		WHEN 'echo_claims'        THEN (
			SELECT COUNT(*)::int FROM public.echo_claims WHERE user_id = target_user_id)
		ELSE 0
	END;

	FOR a IN
		SELECT
			ach.*,
			ua.achievement_id AS claimed_id,
			ua.level AS claimed_level
		FROM public.achievements ach
		LEFT JOIN public.user_achievements ua
			ON ua.user_id = target_user_id
		   AND ua.achievement_id = ach.id
		WHERE ach.category = cat
		  AND ach.threshold <= current_progress
		  AND (ua.achievement_id IS NULL OR ach.is_top_tier)
		ORDER BY ach.tier ASC
	LOOP
		IF a.is_top_tier THEN
			new_level := GREATEST(0, FLOOR(LOG(2, GREATEST(1, current_progress::numeric / a.threshold)))::int);
			IF a.claimed_id IS NULL THEN
				INSERT INTO public.user_achievements (user_id, achievement_id, progress, level)
				VALUES (target_user_id, a.id, current_progress, new_level)
				ON CONFLICT (user_id, achievement_id) DO NOTHING;
				-- Preserve exact pre-existing semantics: first insert on top tier
				-- also checks for any level jump if a concurrent tx raced in.
				SELECT level INTO existing_level
				FROM public.user_achievements
				WHERE user_id = target_user_id AND achievement_id = a.id;
				IF new_level > COALESCE(existing_level, 0) THEN
					bonus_snouts := (new_level - COALESCE(existing_level, 0)) * 500;
					UPDATE public.user_achievements
					SET level = new_level, progress = current_progress
					WHERE user_id = target_user_id AND achievement_id = a.id;
					UPDATE public.profiles SET counter = counter + bonus_snouts
					WHERE id = target_user_id;
					claims_made := claims_made + (new_level - COALESCE(existing_level, 0));
				END IF;
			ELSIF new_level > COALESCE(a.claimed_level, 0) THEN
				bonus_snouts := (new_level - COALESCE(a.claimed_level, 0)) * 500;
				UPDATE public.user_achievements
				SET level = new_level, progress = current_progress
				WHERE user_id = target_user_id AND achievement_id = a.id;
				UPDATE public.profiles SET counter = counter + bonus_snouts
				WHERE id = target_user_id;
				claims_made := claims_made + (new_level - COALESCE(a.claimed_level, 0));
			END IF;
		ELSIF a.claimed_id IS NULL THEN
			INSERT INTO public.user_achievements (user_id, achievement_id, progress, level)
			VALUES (target_user_id, a.id, current_progress, 0)
			ON CONFLICT (user_id, achievement_id) DO NOTHING;
			IF FOUND THEN
				IF a.reward_title_id IS NOT NULL THEN
					INSERT INTO public.user_titles (user_id, title_id)
					VALUES (target_user_id, a.reward_title_id)
					ON CONFLICT DO NOTHING;
				END IF;
				IF a.reward_item_id IS NOT NULL THEN
					INSERT INTO public.user_hats (user_id, hat_id)
					VALUES (target_user_id, a.reward_item_id)
					ON CONFLICT DO NOTHING;
				END IF;
				IF a.reward_snouts > 0 THEN
					UPDATE public.profiles
					SET counter = counter + a.reward_snouts
					WHERE id = target_user_id;
				END IF;
				claims_made := claims_made + 1;
			END IF;
		END IF;
	END LOOP;

	RETURN jsonb_build_object('ok', true, 'claims_made', claims_made, 'progress', current_progress);
END;
$function$;
REVOKE ALL ON FUNCTION public.try_claim_achievements_pre_relics(uuid, text) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 6. supa-06: Skip roll_lucky_numbers() after 1st tickle/day & shorten lock
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public._update_profile_and_item_count_before_streak(uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	is_vip boolean;
	caller_last_date date;
	caller_referred_by uuid;
	caller_referral_completed_at timestamptz;
	cap_val int;
	ui_last_inc timestamptz;
	ui_regen_prog numeric;
	intervals_elapsed int;
	fraction numeric;
	current_balance int;
	prev_count int;
	wasted_this int;
	new_balance int;
	active_season_id text;
	bumped_counter bigint;
	lucky_numbers integer[];
	lucky_won int := NULL;
	checkpoint timestamptz := now();
BEGIN
	SELECT
		COALESCE(p.is_vip, false),
		p.last_active_date,
		p.referred_by,
		p.referral_completed_at
	INTO is_vip, caller_last_date, caller_referred_by, caller_referral_completed_at
	FROM public.profiles p
	WHERE p.id = uid;

	cap_val := CASE WHEN is_vip THEN 50 ELSE 25 END;

	SELECT item_count, last_increment, regen_progress
	INTO current_balance, ui_last_inc, ui_regen_prog
	FROM public.user_items
	WHERE user_id = uid
	FOR UPDATE;

	IF current_balance IS NULL THEN
		RAISE EXCEPTION 'No user_items row for user %', uid;
	END IF;

	SELECT snap.intervals_elapsed, snap.fraction
	INTO intervals_elapsed, fraction
	FROM public._tickle_regen_snapshot(uid, ui_last_inc, ui_regen_prog, checkpoint) snap;

	prev_count := current_balance;
	current_balance := GREATEST(prev_count, LEAST(cap_val, prev_count + intervals_elapsed));
	wasted_this := intervals_elapsed - (current_balance - prev_count);
	IF wasted_this > 0 THEN
		UPDATE public.profiles
		SET tickles_wasted_total = tickles_wasted_total + wasted_this
		WHERE id = uid;
	END IF;

	IF current_balance <= 0 THEN
		UPDATE public.user_items
		SET item_count = current_balance,
			last_increment = checkpoint,
			regen_progress = fraction
		WHERE user_id = uid;
		RETURN jsonb_build_object('balance', current_balance, 'lucky_won', null);
	END IF;

	new_balance := current_balance - 1;

	UPDATE public.user_items
	SET item_count = new_balance,
		last_increment = checkpoint,
		regen_progress = fraction
	WHERE user_id = uid;

	UPDATE public.profiles
	SET counter = counter + 1,
		tickles_earned = tickles_earned + 1
	WHERE id = uid;

	BEGIN
		PERFORM public.apply_happiness(uid, 1.0);
	EXCEPTION WHEN OTHERS THEN
		RAISE WARNING 'home tickle side-effect apply_happiness failed for %: %', uid, SQLERRM;
	END;

	BEGIN
		SELECT id INTO active_season_id
		FROM public.seasons
		WHERE starts_at <= now() AND ends_at >= now()
		ORDER BY starts_at DESC
		LIMIT 1;

		IF active_season_id IS NOT NULL THEN
			INSERT INTO public.user_season_progress (user_id, season_id, xp)
			VALUES (uid, active_season_id, 3)
			ON CONFLICT (user_id, season_id) DO UPDATE
				SET xp = public.user_season_progress.xp + 3;
		END IF;
	EXCEPTION WHEN OTHERS THEN
		RAISE WARNING 'home tickle side-effect season_xp failed for %: %', uid, SQLERRM;
	END;

	BEGIN
		IF caller_last_date IS DISTINCT FROM CURRENT_DATE THEN
			UPDATE public.profiles
			SET distinct_active_days = COALESCE(distinct_active_days, 0) + 1,
				last_active_date = CURRENT_DATE
			WHERE id = uid;
		END IF;
	EXCEPTION WHEN OTHERS THEN
		RAISE WARNING 'home tickle side-effect active_day failed for %: %', uid, SQLERRM;
	END;

	IF caller_referred_by IS NOT NULL AND caller_referral_completed_at IS NULL THEN
		BEGIN
			PERFORM public.complete_referral_if_eligible(uid);
		EXCEPTION WHEN OTHERS THEN
			RAISE WARNING 'home tickle side-effect referral_gate failed for %: %', uid, SQLERRM;
		END;
	END IF;

	-- Acquire global daily_lucky_state lock at the end of the base transaction,
	-- and use an UPDATE fast path so roll_lucky_numbers() only runs once/day.
	BEGIN
		UPDATE public.daily_lucky_state
		SET global_counter = global_counter + 1
		WHERE d = CURRENT_DATE
		RETURNING global_counter, numbers
		INTO bumped_counter, lucky_numbers;

		IF NOT FOUND THEN
			INSERT INTO public.daily_lucky_state (d, global_counter, numbers)
			VALUES (CURRENT_DATE, 1, public.roll_lucky_numbers())
			ON CONFLICT (d) DO UPDATE
				SET global_counter = daily_lucky_state.global_counter + 1
			RETURNING global_counter, numbers
			INTO bumped_counter, lucky_numbers;
		END IF;

		IF bumped_counter = ANY(lucky_numbers) THEN
			INSERT INTO public.daily_lucky_claims (d, number, user_id)
			VALUES (CURRENT_DATE, bumped_counter::int, uid)
			ON CONFLICT (d, number) DO NOTHING;

			IF FOUND THEN
				lucky_won := bumped_counter::int;
				UPDATE public.profiles
				SET counter = counter + 5,
					tickles_earned = tickles_earned + 5
				WHERE id = uid;
			END IF;
		END IF;
	EXCEPTION WHEN OTHERS THEN
		lucky_won := NULL;
		RAISE WARNING 'home tickle side-effect lucky_pig failed for %: %', uid, SQLERRM;
	END;

	-- If a lucky +5 bonus pushed an uncompleted invitee across the referral
	-- threshold, complete on the same tickle.
	IF lucky_won IS NOT NULL
		AND caller_referred_by IS NOT NULL
		AND caller_referral_completed_at IS NULL THEN
		BEGIN
			PERFORM public.complete_referral_if_eligible(uid);
		EXCEPTION WHEN OTHERS THEN
			RAISE WARNING 'home tickle side-effect referral_gate failed for %: %', uid, SQLERRM;
		END;
	END IF;

	RETURN jsonb_build_object(
		'balance', new_balance,
		'lucky_won', lucky_won,
		'global_counter', bumped_counter
	);
END;
$function$;
REVOKE ALL ON FUNCTION public._update_profile_and_item_count_before_streak(uuid) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 7. supa-07: Zero idle WAL writes in _process_auto_tickler_user()
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public._process_auto_tickler_user(p_user_id uuid)
RETURNS int
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	service public.user_contraptions%ROWTYPE;
	cap_val int;
	reserve_val int;
	balance int;
	spent int := 0;
BEGIN
	-- Nobody is in the yard to tickle: the greeter is out looking (2026-09-18).
	IF public._errand_pig_away(p_user_id) IS NOT NULL THEN
		RETURN 0;
	END IF;

	SELECT * INTO service
	FROM public.user_contraptions
	WHERE user_id = p_user_id
	  AND contraption_id = 'auto_tickler'
	FOR UPDATE;

	IF service.user_id IS NULL OR service.active_until IS NULL
		OR service.active_until <= now()
	THEN
		RETURN 0;
	END IF;

	SELECT CASE WHEN COALESCE(is_vip, false) THEN 50 ELSE 25 END
	INTO cap_val
	FROM public.profiles
	WHERE id = p_user_id;
	reserve_val := GREATEST(0, cap_val - 5);

	-- Fast read check before settling: skip settle_tickles() UPDATE when there
	-- is no surplus above reserve_val.
	IF public.tickle_balance(p_user_id) > reserve_val THEN
		balance := public.settle_tickles(p_user_id);
		spent := GREATEST(0, balance - reserve_val);
	END IF;

	IF spent > 0 THEN
		UPDATE public.user_items
		SET item_count = item_count - spent
		WHERE user_id = p_user_id;

		UPDATE public.profiles
		SET counter = counter + spent,
			tickles_earned = tickles_earned + spent
		WHERE id = p_user_id;

		INSERT INTO public.contraption_service_events (
			user_id, contraption_id, kind, amount, metadata
		) VALUES (
			p_user_id, 'auto_tickler', 'auto_tickles', spent,
			jsonb_build_object('reserve', reserve_val, 'cap', cap_val)
		);
	END IF;

	-- Stamp last_processed_at on first sweep (for activation tracking / smoke
	-- contract) or when tickles were spent; skip no-op writes on repeat idle ticks.
	IF spent > 0 OR service.last_processed_at IS NULL THEN
		UPDATE public.user_contraptions
		SET last_processed_at = now(), updated_at = now()
		WHERE user_id = p_user_id AND contraption_id = 'auto_tickler';
	END IF;

	RETURN spent;
END;
$function$;
REVOKE ALL ON FUNCTION public._process_auto_tickler_user(uuid) FROM PUBLIC, anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 8. supa-10 SQL + bounded fulfilled history in my_tickle_trades()
-- ════════════════════════════════════════════════════════════════════════════

-- AdMob SSV callback returns HTTP 204 and discards balance; skip unused
-- 4-way blessings/curses regen integration in finalize_rewarded_ad().
CREATE OR REPLACE FUNCTION public.finalize_rewarded_ad(
	p_attempt_id uuid,
	p_provider_transaction_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
	attempt public.rewarded_ad_attempts%ROWTYPE;
	existing public.rewarded_ad_grants%ROWTYPE;
	grant_id bigint;
	grants_in_window integer;
BEGIN
	IF p_provider_transaction_id IS NULL
		OR length(p_provider_transaction_id) NOT BETWEEN 1 AND 200
		OR p_provider_transaction_id !~ '^[A-Za-z0-9._:-]+$' THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_transaction');
	END IF;

	SELECT * INTO existing FROM public.rewarded_ad_grants
	WHERE provider = 'admob' AND provider_transaction_id = p_provider_transaction_id;
	IF FOUND THEN
		RETURN jsonb_build_object('ok', true, 'kind', 'idempotent');
	END IF;

	SELECT * INTO attempt FROM public.rewarded_ad_attempts
	WHERE id = p_attempt_id FOR UPDATE;
	IF NOT FOUND THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_attempt');
	END IF;
	IF attempt.status = 'verified' THEN
		RETURN jsonb_build_object('ok', true, 'kind', 'idempotent');
	END IF;
	IF attempt.status NOT IN ('reserved', 'started') OR attempt.expires_at <= now() THEN
		UPDATE public.rewarded_ad_attempts SET status = 'rejected' WHERE id = attempt.id;
		RETURN jsonb_build_object('ok', false, 'reason', 'expired_attempt');
	END IF;

	PERFORM 1 FROM public.profiles WHERE id = attempt.user_id FOR UPDATE;
	SELECT COUNT(*)::integer INTO grants_in_window
	FROM public.rewarded_ad_grants
	WHERE user_id = attempt.user_id AND granted_at > now() - interval '24 hours';
	IF grants_in_window >= attempt.rolling_limit THEN
		UPDATE public.rewarded_ad_attempts SET status = 'rejected' WHERE id = attempt.id;
		RETURN jsonb_build_object('ok', false, 'reason', 'limit_reached');
	END IF;

	INSERT INTO public.rewarded_ad_grants(
		provider, provider_transaction_id, attempt_id, user_id, amount
	) VALUES (
		'admob', p_provider_transaction_id, attempt.id, attempt.user_id, attempt.reward_amount
	)
	ON CONFLICT DO NOTHING
	RETURNING id INTO grant_id;
	IF grant_id IS NULL THEN
		RETURN jsonb_build_object('ok', true, 'kind', 'idempotent');
	END IF;

	UPDATE public.user_items
	SET sponsor_tickle_count = sponsor_tickle_count + attempt.reward_amount
	WHERE user_id = attempt.user_id;
	UPDATE public.rewarded_ad_attempts
	SET status = 'verified', verified_at = now(),
		provider_transaction_id = p_provider_transaction_id
	WHERE id = attempt.id;

	RETURN jsonb_build_object(
		'ok', true,
		'kind', 'verified',
		'reward_amount', attempt.reward_amount
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.finalize_rewarded_ad(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_rewarded_ad(uuid, text) TO service_role;

-- Atomic RevenueCat deactivation (1 round-trip instead of SELECT + UPDATE,
-- eliminating the TOCTOU race against concurrent referral grants).
CREATE OR REPLACE FUNCTION public.deactivate_revenuecat_vip(p_user_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
	UPDATE public.profiles
	SET is_vip = (slop_club_grant_until IS NOT NULL AND slop_club_grant_until > now()),
		vip_until = NULL
	WHERE id = p_user_id;
$function$;
REVOKE ALL ON FUNCTION public.deactivate_revenuecat_vip(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_revenuecat_vip(uuid) TO service_role;

-- Bound fulfilled history in my_tickle_trades() to latest 100 rows (matching
-- Inbox FEED_CAP = 100) while ALWAYS returning ALL pending rows so already-shipped
-- iOS binaries never drop pending requests.
CREATE OR REPLACE FUNCTION public.my_tickle_trades()
RETURNS TABLE (
	id            uuid,
	requester_id  uuid,
	target_id     uuid,
	amount        int,
	status        text,
	created_at    timestamptz,
	fulfilled_at  timestamptz,
	partner_username      text,
	partner_discriminator text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
	WITH pending_rows AS (
		SELECT t.id, t.requester_id, t.target_id, t.amount, t.status,
			t.created_at, t.fulfilled_at
		FROM public.tickle_trades t
		WHERE t.status = 'pending'
		  AND (t.requester_id = auth.uid() OR t.target_id = auth.uid())
	),
	recent_fulfilled AS (
		SELECT t.id, t.requester_id, t.target_id, t.amount, t.status,
			t.created_at, t.fulfilled_at
		FROM public.tickle_trades t
		WHERE t.status = 'fulfilled'
		  AND (t.requester_id = auth.uid() OR t.target_id = auth.uid())
		ORDER BY t.created_at DESC
		LIMIT 100
	),
	combined AS (
		SELECT * FROM pending_rows
		UNION ALL
		SELECT * FROM recent_fulfilled
	)
	SELECT c.id, c.requester_id, c.target_id, c.amount, c.status,
		c.created_at, c.fulfilled_at,
		p.username, p.discriminator
	FROM combined c
	JOIN public.profiles p ON p.id = CASE
		WHEN c.requester_id = auth.uid() THEN c.target_id
		ELSE c.requester_id
	END
	ORDER BY c.created_at DESC;
$function$;
REVOKE ALL ON FUNCTION public.my_tickle_trades() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_tickle_trades() TO authenticated;
