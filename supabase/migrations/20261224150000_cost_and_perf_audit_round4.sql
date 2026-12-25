-- Cost & performance audit (Round 4):
--   1. market_find(text): composite (find_id/want_find_id, tick DESC, id DESC) indexes
--      and UNION ALL top-10 query with `AND tr.find_id <> p_find` dedupe guard
--      (preserving `enabled` kill-switch and exact `_market_tape_json` output).
--   2. feeding_state(): collapse 3 profiles reads + 2 app_settings reads + 3-5
--      pg_timezone_names scans into 1 profiles read + 1 app_settings read + 1-2
--      timezone validations via `_patch_clock_at_zone(v_now, effective_zone, schedule)`.
--   3. home_stats(): carry forward alignment_score & wallow_count (PR #82) and add
--      `has_crew` (non-bot crew membership) + effective `active_pig_id` (is_vip +
--      non-rosie short-circuit + user_pigs ownership) from the existing single
--      profiles read so Barn can eliminate crew_state() & pig_roster() on focus.

-- ── 1. market_find(text) + composite market_trades indexes ────────────────────
CREATE INDEX IF NOT EXISTS market_trades_find_tick_idx
	ON public.market_trades (find_id, tick DESC, id DESC);

CREATE INDEX IF NOT EXISTS market_trades_want_find_tick_idx
	ON public.market_trades (want_find_id, tick DESC, id DESC)
	WHERE want_find_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.market_find(p_find text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	uid uuid := auth.uid();
	t jsonb := public._market_tuning();
	now_t bigint;
	per_day int := (24 * 60) / GREATEST(1, COALESCE((t->>'tick_minutes')::int, 30));
	t0 bigint;
	hist jsonb;
	marks jsonb;
	recent jsonb;
	today jsonb;
BEGIN
	IF uid IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
	END IF;
	IF NOT COALESCE((t->>'enabled')::boolean, true) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'closed');
	END IF;
	IF NOT EXISTS (SELECT 1 FROM public.satchel_finds WHERE id = p_find) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unknown_find');
	END IF;
	now_t := public._market_advance();
	t0 := now_t - 2 * per_day;

	SELECT COALESCE(jsonb_agg(jsonb_build_array(pp.tick, ROUND(pp.price, 3)) ORDER BY pp.tick), '[]'::jsonb) INTO hist
	FROM public.market_price_points pp WHERE pp.find_id = p_find AND pp.tick >= t0;

	SELECT COALESCE(jsonb_agg(jsonb_build_array(tr.tick, tr.kind, tr.price) ORDER BY tr.id), '[]'::jsonb) INTO marks
	FROM (SELECT * FROM public.market_trades tr
	      WHERE tr.find_id = p_find AND tr.tick >= t0 AND tr.kind IN ('counter', 'pig', 'print')
	      ORDER BY tr.id DESC LIMIT 120) tr;

	-- Ordered index-backed UNION ALL across find_id and want_find_id; the
	-- `tr.find_id <> p_find` guard prevents duplicate rows even without a
	-- table-level CHECK constraint while staying 100% equivalent to OR.
	SELECT COALESCE(jsonb_agg(public._market_tape_json(uid, x) ORDER BY x.tick DESC, x.id DESC), '[]'::jsonb) INTO recent
	FROM (
		SELECT * FROM (
			(SELECT * FROM public.market_trades tr
			 WHERE tr.find_id = p_find
			 ORDER BY tr.tick DESC, tr.id DESC LIMIT 10)
			UNION ALL
			(SELECT * FROM public.market_trades tr
			 WHERE tr.want_find_id = p_find AND tr.find_id <> p_find
			 ORDER BY tr.tick DESC, tr.id DESC LIMIT 10)
		) u
		ORDER BY u.tick DESC, u.id DESC
		LIMIT 10
	) x;

	SELECT jsonb_build_object(
		'counter_buys', COUNT(*) FILTER (WHERE kind = 'counter' AND side = 'buy'),
		'counter_sells', COUNT(*) FILTER (WHERE kind = 'counter' AND side = 'sell'),
		'pig_sales', COUNT(*) FILTER (WHERE kind = 'pig'),
		'swaps', COUNT(*) FILTER (WHERE kind = 'swap'),
		'prints', COUNT(*) FILTER (WHERE kind = 'print'))
	INTO today
	FROM public.market_trades
	WHERE find_id = p_find AND tick >= (now_t / per_day) * per_day;

	RETURN jsonb_build_object('ok', true, 'find_id', p_find, 'tick', now_t,
		'hist', hist, 'marks', marks, 'recent', recent, 'today', today);
END;
$function$;
REVOKE ALL ON FUNCTION public.market_find(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.market_find(text) TO authenticated;

-- ── 2. feeding_state(): single profiles + app_settings read + zone validation ─
CREATE OR REPLACE FUNCTION public.feeding_state()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	my_crew uuid;
	clock record;
	p public.profiles%ROWTYPE;
	v_now timestamptz := now();
	schedule jsonb;
	effective_zone text;
	dug boolean := false;
	crew_dug jsonb := '[]'::jsonb;
	my_layer smallint := NULL;
	my_woke boolean := false;
BEGIN
	IF caller_id IS NOT NULL THEN
		SELECT * INTO p FROM public.profiles WHERE id = caller_id;
	END IF;
	SELECT value INTO schedule FROM public.app_settings WHERE key = 'feeding_schedule';
	effective_zone := CASE
		WHEN p.feeding_time_zone_effective_at IS NOT NULL
			AND p.feeding_time_zone_effective_at <= v_now
			AND public._valid_feeding_time_zone(p.pending_feeding_time_zone)
			THEN p.pending_feeding_time_zone
		WHEN public._valid_feeding_time_zone(p.feeding_time_zone)
			THEN p.feeding_time_zone
		ELSE 'America/New_York'
	END;
	SELECT * INTO clock FROM public._patch_clock_at_zone(v_now, effective_zone, schedule);

	IF caller_id IS NOT NULL THEN
		SELECT crew_id INTO my_crew FROM public.crew_members WHERE user_id = caller_id;
		SELECT true, r.layer_tied, r.woke INTO dug, my_layer, my_woke
			FROM public.war_rootings r
			WHERE r.user_id = caller_id
			  AND r.window_index = clock.window_index
			  AND r.submitted_at IS NOT NULL;
		dug := COALESCE(dug, false);
		IF my_crew IS NOT NULL THEN
			SELECT COALESCE(jsonb_agg(jsonb_build_object(
				'user_id', r.user_id,
				'display_name', pr.username,
				'layer_tied', r.layer_tied,
				'woke', r.woke
			)), '[]'::jsonb)
			INTO crew_dug
			FROM public.war_rootings r
			JOIN public.profiles pr ON pr.id = r.user_id
			WHERE r.crew_id = my_crew
			  AND r.window_index = clock.window_index
			  AND r.submitted_at IS NOT NULL
			  AND r.user_id <> caller_id;
		END IF;
	END IF;

	RETURN jsonb_build_object(
		'server_now', v_now,
		'feeding_schedule', schedule,
		'window_index', clock.window_index,
		'window_ends_at', clock.window_ends_at,
		'phase_open', clock.phase_open,
		'phase_ends_at', clock.phase_ends_at,
		'opens_at', clock.opens_at,
		'dug', dug,
		'crew_dug', crew_dug,
		'layer_tied', my_layer,
		'woke', COALESCE(my_woke, false),
		'feeding_time_zone', effective_zone,
		'pending_feeding_time_zone', p.pending_feeding_time_zone,
		'pending_effective_at', p.feeding_time_zone_effective_at,
		'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.feeding_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.feeding_state() TO authenticated;

-- ── 3. home_stats(): carry alignment_score/wallow_count + add has_crew & active_pig_id
CREATE OR REPLACE FUNCTION public.home_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	base jsonb;
	profile_streak record;
	live_streak int;
	effective_pig text;
BEGIN
	base := public._home_stats_before_streak();
	IF caller_id IS NULL OR NOT COALESCE((base->>'ok')::boolean, false) THEN
		RETURN base;
	END IF;

	SELECT current_streak, longest_streak, last_streak_bump_at,
	       active_costume_id, alignment_score, wallow_count,
	       is_vip, active_pig_id
	INTO profile_streak FROM public.profiles WHERE id = caller_id;
	live_streak := CASE
		WHEN profile_streak.last_streak_bump_at IS NULL
			OR profile_streak.last_streak_bump_at < now() - interval '36 hours'
		THEN 0 ELSE profile_streak.current_streak
	END;
	effective_pig := CASE
		WHEN COALESCE(profile_streak.is_vip, false)
			AND COALESCE(profile_streak.active_pig_id, 'rosie') <> 'rosie'
			AND EXISTS (
				SELECT 1 FROM public.user_pigs up
				WHERE up.user_id = caller_id
				  AND up.pig_id = profile_streak.active_pig_id
			) THEN profile_streak.active_pig_id
		ELSE 'rosie'
	END;

	RETURN base || jsonb_build_object(
		'current_streak', live_streak,
		'longest_streak', COALESCE(profile_streak.longest_streak, 0),
		'streak_ends_at', CASE
			WHEN live_streak > 0 THEN profile_streak.last_streak_bump_at + interval '36 hours'
			ELSE NULL
		END,
		'active_costume_id', profile_streak.active_costume_id,
		'active_costume', (
			SELECT jsonb_build_object('id', h.id, 'category', h.category, 'emoji', h.emoji)
			FROM public.hats h WHERE h.id = profile_streak.active_costume_id
		),
		'alignment_score', COALESCE(profile_streak.alignment_score, 0),
		'wallow_count', COALESCE(profile_streak.wallow_count, 0),
		'active_pig_id', effective_pig,
		'has_crew', EXISTS (
			SELECT 1 FROM public.crew_members cm
			JOIN public.crews c ON c.id = cm.crew_id
			WHERE cm.user_id = caller_id AND c.is_bot = false
		)
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.home_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.home_stats() TO authenticated;
