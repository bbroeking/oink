-- Cost & performance audit (Round 3):
--   1. set_feeding_time_zone(): lock-free read fast path before FOR UPDATE
--      (preserving active pending-change cooldown & elapsed-pending materialization).
--   2. Friends-tab SQL hot paths:
--      - friend_wishes(uuid[]): two-phase set-based rewrite (~600-800 queries -> ~4-5).
--      - barn_visit_status(uuid): flatten 3 nested wrapper layers into 1 function.
--      - friend_visit_streaks(uuid[]) & friends_crews(): UNION friends CTE + grouped counts.
--   3. Barn-focus SQL hot paths:
--      - pig_errands() & _errand_state_json(): lock-free fast path when no errand is due +
--        single LEFT JOIN for today's pigs.
--      - trader_status(): lock-free fast path when today (or tomorrow after leave) exists
--        (leaving 20261107120000's _trader_status_json untouched).
--      - my_drives(): UNION friends CTE, single grouped donations pass, sargable UTC bounds,
--        partial open-drives index, and explicit REVOKE ALL.
--      - market_offers partial indexes for market_ping() (target_id & open user_id).
--      - home_stats(): expose alignment_score & wallow_count from its existing profiles read.
--   4. Cron & analytics write path:
--      - Widen pig_errands_returns cron from * * * * * to */5 * * * * (-80% cron runs).
--      - Remove inline 180-day DELETE from record_interaction_event() (preserving all 9
--        habitat pairs injected by 20260906190000), move retention to daily pg_cron
--        prune_interaction_analytics_events(), and add (user_id, occurred_at DESC) index.

-- ── 1. set_feeding_time_zone(): lock-free steady-state fast path ──────────────
CREATE OR REPLACE FUNCTION public.set_feeding_time_zone(p_time_zone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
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
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_time_zone');
	END IF;

	-- Lock-free fast path for the 99.9%+ steady-state case: zone already matches
	-- and no pending change exists (preserves cooldown semantics when a pending
	-- change is active and materialization when a pending change has elapsed).
	SELECT feeding_time_zone, pending_feeding_time_zone,
	       feeding_time_zone_effective_at, feeding_time_zone_changed_at
	INTO p.feeding_time_zone, p.pending_feeding_time_zone,
	     p.feeding_time_zone_effective_at, p.feeding_time_zone_changed_at
	FROM public.profiles
	WHERE id = caller_id;
	IF FOUND
		AND p.feeding_time_zone IS NOT NULL
		AND p.feeding_time_zone = p_time_zone
		AND p.pending_feeding_time_zone IS NULL
		AND p.feeding_time_zone_effective_at IS NULL THEN
		RETURN jsonb_build_object(
			'ok', true,
			'feeding_time_zone', p_time_zone,
			'pending_feeding_time_zone', p.pending_feeding_time_zone,
			'pending_effective_at', p.feeding_time_zone_effective_at,
			'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
		);
	END IF;

	SELECT * INTO p FROM public.profiles WHERE id = caller_id FOR UPDATE;
	-- Materialize an elapsed pending change before considering another request.
	IF p.feeding_time_zone_effective_at IS NOT NULL
		AND p.feeding_time_zone_effective_at <= now()
		AND public._valid_feeding_time_zone(p.pending_feeding_time_zone) THEN
		UPDATE public.profiles SET feeding_time_zone = p.pending_feeding_time_zone,
			pending_feeding_time_zone = NULL, feeding_time_zone_effective_at = NULL
		WHERE id = caller_id RETURNING * INTO p;
	END IF;
	SELECT COALESCE(value->>'mode', 'uniform') INTO setting_mode
	FROM public.app_settings WHERE key = 'feeding_schedule';
	IF p.feeding_time_zone_changed_at IS NOT NULL
		AND p.feeding_time_zone_changed_at > now() - interval '30 days'
		AND p_time_zone IS DISTINCT FROM COALESCE(p.pending_feeding_time_zone, p.feeding_time_zone) THEN
		RETURN jsonb_build_object(
			'ok', false, 'reason', 'time_zone_change_cooldown',
			'feeding_time_zone', COALESCE(public._feeding_zone_at(caller_id, now()), 'America/New_York'),
			'pending_feeding_time_zone', p.pending_feeding_time_zone,
			'pending_effective_at', p.feeding_time_zone_effective_at,
			'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
		);
	END IF;
	IF p.feeding_time_zone IS NOT NULL
		AND p_time_zone = COALESCE(public._feeding_zone_at(caller_id, now()), 'America/New_York') THEN
		RETURN jsonb_build_object(
			'ok', true, 'feeding_time_zone', p_time_zone,
			'pending_feeding_time_zone', p.pending_feeding_time_zone,
			'pending_effective_at', p.feeding_time_zone_effective_at,
			'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
		);
	END IF;
	SELECT EXISTS(SELECT 1 FROM public.war_rootings WHERE user_id = caller_id) INTO has_rootings;
	IF setting_mode <> 'commuter_local' OR NOT has_rootings THEN
		UPDATE public.profiles SET feeding_time_zone = p_time_zone,
			pending_feeding_time_zone = NULL, feeding_time_zone_effective_at = NULL,
			feeding_time_zone_changed_at = now() WHERE id = caller_id;
	ELSE
		boundary := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '7 days';
		UPDATE public.profiles SET pending_feeding_time_zone = p_time_zone,
			feeding_time_zone_effective_at = boundary, feeding_time_zone_changed_at = now()
		WHERE id = caller_id;
	END IF;
	SELECT * INTO p FROM public.profiles WHERE id = caller_id;
	effective_zone := COALESCE(public._feeding_zone_at(caller_id, now()), 'America/New_York');
	RETURN jsonb_build_object(
		'ok', true, 'feeding_time_zone', effective_zone,
		'pending_feeding_time_zone', p.pending_feeding_time_zone,
		'pending_effective_at', p.feeding_time_zone_effective_at,
		'feeding_time_zone_changed_at', p.feeding_time_zone_changed_at
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.set_feeding_time_zone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_feeding_time_zone(text) TO authenticated;

-- ── 2a. friend_wishes(uuid[]): two-phase set-based rewrite ────────────────────
CREATE OR REPLACE FUNCTION public.friend_wishes(p_targets uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	uid uuid := auth.uid();
	v_now timestamptz := now();
	today date := (now() AT TIME ZONE 'UTC')::date;
	v_opt_limit int;
	eligible_ids uuid[];
	stale_tid uuid;
	acc jsonb;
BEGIN
	IF uid IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
	END IF;

	-- Phase 1: resolve eligible friend IDs once (UNION accepted friendships,
	-- excluding symmetric user_blocks).
	WITH my_friends AS (
		SELECT f.receiver_id AS fid FROM public.friendships f
		WHERE f.requester_id = uid AND f.status = 'accepted'
		UNION
		SELECT f.requester_id AS fid FROM public.friendships f
		WHERE f.receiver_id = uid AND f.status = 'accepted'
	),
	blocked AS (
		SELECT b.blocked_id AS bid FROM public.user_blocks b WHERE b.blocker_id = uid
		UNION
		SELECT b.blocker_id AS bid FROM public.user_blocks b WHERE b.blocked_id = uid
	)
	SELECT COALESCE(array_agg(DISTINCT u.tid), ARRAY[]::uuid[])
	INTO eligible_ids
	FROM unnest(COALESCE(p_targets, ARRAY[]::uuid[])) AS u(tid)
	JOIN my_friends mf ON mf.fid = u.tid
	WHERE u.tid IS NOT NULL
	  AND u.tid <> uid
	  AND u.tid NOT IN (SELECT bid FROM blocked);

	IF cardinality(eligible_ids) = 0 THEN
		RETURN jsonb_build_object('ok', true, 'wishes', '[]'::jsonb);
	END IF;

	-- Phase 2: lazily materialize ONLY missing or expired pig_wishes rows
	-- (zero iterations in steady state).
	FOR stale_tid IN
		SELECT t.tid
		FROM unnest(eligible_ids) AS t(tid)
		LEFT JOIN public.pig_wishes w ON w.user_id = t.tid
		WHERE w.user_id IS NULL OR w.expires_at <= v_now
	LOOP
		PERFORM public._ensure_wish(stale_tid);
	END LOOP;

	-- Phase 3: single set-based read for wishes, swap flags, and ranked options
	-- preserving caller input order.
	v_opt_limit := GREATEST(0, COALESCE((public._satchel_tuning()->>'options')::int, 3));

	WITH ordered_targets AS (
		SELECT u.tid, u.ord
		FROM unnest(COALESCE(p_targets, ARRAY[]::uuid[])) WITH ORDINALITY AS u(tid, ord)
		WHERE u.tid = ANY(eligible_ids)
	),
	wishes AS (
		SELECT w.user_id, w.find_id, w.wish_no, w.expires_at
		FROM public.pig_wishes w
		WHERE w.user_id = ANY(eligible_ids)
	),
	item_counts AS (
		SELECT
			s.user_id,
			s.find_id,
			COUNT(*)::int AS n,
			abs(hashtext(w.wish_no::text || s.find_id)::bigint) AS tie
		FROM public.satchel_items s
		JOIN wishes w ON w.user_id = s.user_id
		WHERE s.user_id = ANY(eligible_ids)
		  AND s.find_id IS DISTINCT FROM w.find_id
		GROUP BY s.user_id, s.find_id, w.wish_no
	),
	ranked_options AS (
		SELECT
			ic.user_id,
			ic.find_id,
			ic.n,
			ic.tie,
			row_number() OVER (PARTITION BY ic.user_id ORDER BY ic.n DESC, ic.tie ASC) AS rn
		FROM item_counts ic
	),
	options_by_host AS (
		SELECT
			ro.user_id,
			jsonb_agg(ro.find_id ORDER BY ro.n DESC, ro.tie ASC) AS options
		FROM ranked_options ro
		WHERE ro.rn <= v_opt_limit
		GROUP BY ro.user_id
	),
	swap_flags AS (
		SELECT
			s.host_id,
			bool_or(s.wish_no = w.wish_no) AS fulfilled_by_me,
			bool_or((s.created_at AT TIME ZONE 'UTC')::date = today) AS swapped_today
		FROM public.satchel_swaps s
		JOIN wishes w ON w.user_id = s.host_id
		WHERE s.giver_id = uid
		  AND s.host_id = ANY(eligible_ids)
		  AND (s.wish_no = w.wish_no OR (s.created_at AT TIME ZONE 'UTC')::date = today)
		GROUP BY s.host_id
	)
	SELECT COALESCE(jsonb_agg(
		jsonb_build_object(
			'target_id', ot.tid,
			'find_id', w.find_id,
			'wish_no', w.wish_no,
			'expires_at', w.expires_at,
			'fulfilled_by_me', COALESCE(sf.fulfilled_by_me, false),
			'options', COALESCE(obh.options, '[]'::jsonb),
			'swapped_today', COALESCE(sf.swapped_today, false)
		)
		ORDER BY ot.ord
	), '[]'::jsonb)
	INTO acc
	FROM ordered_targets ot
	JOIN wishes w ON w.user_id = ot.tid
	LEFT JOIN options_by_host obh ON obh.user_id = ot.tid
	LEFT JOIN swap_flags sf ON sf.host_id = ot.tid;

	RETURN jsonb_build_object('ok', true, 'wishes', acc);
END;
$function$;
REVOKE ALL ON FUNCTION public.friend_wishes(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.friend_wishes(uuid[]) TO authenticated;

-- ── 2b. barn_visit_status(uuid): flatten 3 wrapper layers into 1 ──────────────
CREATE OR REPLACE FUNCTION public.barn_visit_status(p_target uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id       uuid := auth.uid();
	pair_cooldown   constant interval := '24 hours';
	visit_budget    constant int := 3;
	rank            int;
	window_hours    numeric;
	window_span     interval;
	v_start         timestamptz;
	v_cap           int;
	taps_this_visit int := 0;
	pair_locked     boolean := false;
	v_taps_left     int;
	v_tap_cap       int;
	recent          int;
	oldest          timestamptz;
	refresh_at      timestamptz;
	is_locked       boolean := false;
	v_next_at       timestamptz;
	tickle          jsonb;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
	END IF;
	IF p_target = caller_id THEN
		RETURN jsonb_build_object('ok', false, 'error', 'self');
	END IF;

	SELECT COALESCE(wallow_count, 0) INTO rank
	FROM public.profiles WHERE id = caller_id;
	window_hours := public._wallow_visit_hours(COALESCE(rank, 0));
	window_span := make_interval(secs => (window_hours * 3600)::int);

	SELECT visit_started_at, visit_cap
	INTO v_start, v_cap
	FROM public.barn_visits
	WHERE visitor_id = caller_id AND target_id = p_target
	ORDER BY created_at DESC
	LIMIT 1;

	-- Prestige-adjusted rolling visit budget (computed once, replacing the
	-- discarded 3h scan from _barn_visit_status_before_prestige_window).
	SELECT count(DISTINCT target_id), min(visit_started_at)
	INTO recent, oldest
	FROM public.barn_visits
	WHERE visitor_id = caller_id
	  AND visit_started_at > now() - window_span;
	refresh_at := CASE WHEN oldest IS NULL THEN NULL ELSE oldest + window_span END;

	IF v_start IS NOT NULL AND v_start > now() - pair_cooldown THEN
		SELECT count(*) INTO taps_this_visit
		FROM public.barn_visits
		WHERE visitor_id = caller_id AND target_id = p_target
		  AND visit_started_at = v_start;
		pair_locked := true;
		v_taps_left := GREATEST(0, v_cap - taps_this_visit);
		v_tap_cap := v_cap;
	END IF;

	is_locked := pair_locked OR COALESCE(recent, 0) >= visit_budget;
	v_next_at := CASE
		WHEN pair_locked THEN GREATEST(v_start + pair_cooldown, refresh_at)
		WHEN COALESCE(recent, 0) >= visit_budget THEN refresh_at
		ELSE NULL
	END;

	tickle := public.tickle_info(caller_id);

	RETURN jsonb_build_object(
		'ok', true,
		'taps_left', v_taps_left,
		'tap_cap', v_tap_cap,
		'resting', false,
		'locked', is_locked,
		'next_at', v_next_at,
		'visits_left', GREATEST(0, visit_budget - COALESCE(recent, 0)),
		'visit_budget', visit_budget,
		'visit_window_hours', window_hours,
		'visits_refresh_at', refresh_at,
		'balance', tickle->'balance',
		'cap', tickle->'cap',
		'next_regen_seconds', tickle->'next_regen_seconds',
		'regen_seconds', public.regen_secs_for(caller_id)
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.barn_visit_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.barn_visit_status(uuid) TO authenticated;

-- ── 2c. friend_visit_streaks(uuid[]): UNION friends CTE ───────────────────────
CREATE OR REPLACE FUNCTION public.friend_visit_streaks(p_targets uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	rows jsonb;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;
	IF COALESCE(array_length(p_targets, 1), 0) > 100 THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'too_many_targets');
	END IF;

	WITH my_friends AS (
		SELECT f.receiver_id AS fid FROM public.friendships f
		WHERE f.requester_id = caller_id AND f.status = 'accepted'
		UNION
		SELECT f.requester_id AS fid FROM public.friendships f
		WHERE f.receiver_id = caller_id AND f.status = 'accepted'
	)
	SELECT COALESCE(jsonb_agg(jsonb_build_object(
		'target_id', target_id,
		'current_streak', CASE
			WHEN vs.last_credit_at IS NULL
				OR vs.last_credit_at < now() - interval '36 hours'
			THEN 0 ELSE vs.current_streak
		END,
		'longest_streak', COALESCE(vs.longest_streak, 0),
		'last_credit_at', vs.last_credit_at,
		'active', vs.last_credit_at >= now() - interval '36 hours'
	) ORDER BY target_id), '[]'::jsonb)
	INTO rows
	FROM unnest(COALESCE(p_targets, ARRAY[]::uuid[])) AS target_id
	LEFT JOIN public.visit_streaks vs
		ON vs.user_low = LEAST(caller_id, target_id)
		AND vs.user_high = GREATEST(caller_id, target_id)
	WHERE target_id <> caller_id
		AND target_id IN (SELECT fid FROM my_friends);

	RETURN jsonb_build_object('ok', true, 'streaks', rows);
END;
$function$;
REVOKE ALL ON FUNCTION public.friend_visit_streaks(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.friend_visit_streaks(uuid[]) TO authenticated;

-- ── 2d. friends_crews(): UNION friends CTE + grouped counts + REVOKE ─────────
CREATE OR REPLACE FUNCTION public.friends_crews()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
	WITH me AS (
		SELECT auth.uid() AS uid
	),
	my_friends AS (
		SELECT f.receiver_id AS fid FROM public.friendships f, me
		WHERE f.requester_id = me.uid AND f.status = 'accepted'
		UNION
		SELECT f.requester_id AS fid FROM public.friendships f, me
		WHERE f.receiver_id = me.uid AND f.status = 'accepted'
	),
	friend_crews AS (
		SELECT f.fid, c.id AS crew_id, c.name AS crew_name
		FROM my_friends f
		JOIN public.crew_members m ON m.user_id = f.fid
		JOIN public.crews c ON c.id = m.crew_id AND c.is_bot = false
	),
	crew_counts AS (
		SELECT mc.crew_id, count(*) AS member_count
		FROM public.crew_members mc
		WHERE mc.crew_id IN (SELECT DISTINCT crew_id FROM friend_crews)
		GROUP BY mc.crew_id
	)
	SELECT COALESCE(jsonb_agg(jsonb_build_object(
		'friend_id', fc.fid,
		'crew_id',   fc.crew_id,
		'crew_name', fc.crew_name,
		'memberCount', COALESCE(cc.member_count, 0)
	)), '[]'::jsonb)
	FROM friend_crews fc
	LEFT JOIN crew_counts cc ON cc.crew_id = fc.crew_id;
$function$;
REVOKE ALL ON FUNCTION public.friends_crews() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.friends_crews() TO authenticated;

-- ── 3a. pig_errands() & _errand_state_json(): lock-free steady-state read ────
CREATE OR REPLACE FUNCTION public._errand_state_json(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	t jsonb := public._errand_tuning();
	v_now timestamptz := public._patch_now();
	today date := public._errand_local_day(p_user, v_now);
	cap int := GREATEST(1, COALESCE((t->>'board_cap')::int, 3));
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.pig_errands e
		WHERE e.user_id = p_user AND e.status = 'out' AND e.ends_at <= v_now
	) THEN
		PERFORM public._errand_materialise(p_user);
	END IF;
	RETURN jsonb_build_object(
		'ok', true,
		'enabled', public._errand_enabled_for(p_user, t),
		'now', v_now,
		'away', public._errand_pig_away(p_user),
		'today', (
			SELECT COALESCE(jsonb_object_agg(pc.id, te.pig_id IS NOT NULL), '{}'::jsonb)
			FROM public.pig_catalog pc
			LEFT JOIN (
				SELECT DISTINCT e.pig_id
				FROM public.pig_errands e
				WHERE e.user_id = p_user AND e.local_day = today
			) te ON te.pig_id = pc.id),
		'out', COALESCE((
			SELECT jsonb_agg(public._errand_json(e) ORDER BY e.ends_at)
			FROM public.pig_errands e WHERE e.user_id = p_user AND e.status = 'out'), '[]'::jsonb),
		'board', COALESCE((
			SELECT jsonb_agg(public._errand_json(x)) FROM (
				SELECT e.* FROM public.pig_errands e
				WHERE e.user_id = p_user AND e.status = 'back'
				ORDER BY e.resolved_at DESC, e.id DESC LIMIT cap) x), '[]'::jsonb),
		'tuning', t);
END;
$function$;
REVOKE ALL ON FUNCTION public._errand_state_json(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pig_errands()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	uid uuid := auth.uid();
BEGIN
	IF uid IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
	END IF;
	-- Lock-free steady-state read: only acquire the advisory lock and run
	-- _errand_materialise when an active errand has actually reached ends_at.
	IF EXISTS (
		SELECT 1 FROM public.pig_errands e
		WHERE e.user_id = uid AND e.status = 'out' AND e.ends_at <= public._patch_now()
	) THEN
		PERFORM pg_advisory_xact_lock(hashtext('errand:' || uid::text)::bigint);
		PERFORM public._errand_materialise(uid);
	END IF;
	RETURN public._errand_state_json(uid);
END;
$function$;
REVOKE ALL ON FUNCTION public.pig_errands() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pig_errands() TO authenticated;

-- ── 3b. trader_status(): lock-free fast path (leaves _trader_status_json intact)
CREATE OR REPLACE FUNCTION public.trader_status()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	uid uuid := auth.uid();
	v_now timestamptz;
	v_zone text;
	v_today date;
	v_leaves timestamptz;
BEGIN
	IF uid IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
	END IF;
	v_now := public._patch_now();
	v_zone := public._feeding_zone_at(uid, v_now);
	v_today := (v_now AT TIME ZONE v_zone)::date;
	SELECT leaves_at INTO v_leaves
	FROM public.trader_visits
	WHERE user_id = uid AND day = v_today;
	IF NOT FOUND OR (v_leaves <= v_now AND NOT EXISTS (
		SELECT 1 FROM public.trader_visits
		WHERE user_id = uid AND day = v_today + 1
	)) THEN
		PERFORM pg_advisory_xact_lock(hashtext('trader:' || uid::text)::bigint);
	END IF;
	RETURN public._trader_status_json(uid);
END;
$function$;
REVOKE ALL ON FUNCTION public.trader_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trader_status() TO authenticated;

-- ── 3c. my_drives(): set-based friends + grouped donations + sargable day + REVOKE
CREATE INDEX IF NOT EXISTS item_drives_opener_open_idx
	ON public.item_drives (opener_user_id, closes_at)
	WHERE status = 'open';

CREATE OR REPLACE FUNCTION public.my_drives()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	v_utc_day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	v_drives jsonb;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;

	WITH my_friends AS (
		SELECT f.receiver_id AS fid FROM public.friendships f
		WHERE f.requester_id = caller_id AND f.status = 'accepted'
		UNION
		SELECT f.requester_id AS fid FROM public.friendships f
		WHERE f.receiver_id = caller_id AND f.status = 'accepted'
	),
	visible_drives AS (
		SELECT dr.id, dr.item_id, dr.opener_user_id, dr.target_snouts,
		       dr.raised_snouts, dr.status, dr.closes_at
		FROM public.item_drives dr
		WHERE dr.status = 'open'
		  AND dr.closes_at > now()
		  AND (dr.opener_user_id = caller_id
		       OR dr.opener_user_id IN (SELECT fid FROM my_friends))
	),
	drive_stats AS (
		SELECT
			dd.drive_id,
			count(DISTINCT dd.donor_user_id) AS donor_count,
			COALESCE(sum(dd.snouts) FILTER (WHERE dd.donor_user_id = caller_id), 0) AS my_contribution
		FROM public.item_drive_donations dd
		WHERE dd.drive_id IN (SELECT id FROM visible_drives)
		GROUP BY dd.drive_id
	)
	SELECT COALESCE(jsonb_agg(jsonb_build_object(
		'id', dr.id,
		'item_id', dr.item_id,
		'item_name', h.name,
		'opener_id', dr.opener_user_id,
		'opener_name', op.username,
		'opener_pig_id', op.active_pig_id,
		'target', dr.target_snouts,
		'raised', dr.raised_snouts,
		'status', dr.status,
		'closes_at', dr.closes_at,
		'is_mine', dr.opener_user_id = caller_id,
		'donor_count', COALESCE(ds.donor_count, 0),
		'my_contribution', COALESCE(ds.my_contribution, 0)
	) ORDER BY dr.closes_at ASC), '[]'::jsonb)
	INTO v_drives
	FROM visible_drives dr
	JOIN public.profiles op ON op.id = dr.opener_user_id
	LEFT JOIN public.hats h ON h.id = dr.item_id
	LEFT JOIN drive_stats ds ON ds.drive_id = dr.id;

	RETURN jsonb_build_object(
		'ok', true,
		'balance', COALESCE((SELECT counter FROM public.profiles WHERE id = caller_id), 0),
		'donated_today', EXISTS (
			SELECT 1 FROM public.item_drive_donations
			WHERE donor_user_id = caller_id
			  AND created_at >= v_utc_day_start
			  AND created_at < v_utc_day_start + interval '1 day'
		),
		'drives', v_drives,
		'claimable', COALESCE((
			SELECT jsonb_agg(jsonb_build_object(
				'donation_id', dd.id, 'drive_id', dd.drive_id,
				'tickle_reward', dd.tickle_reward, 'item_id', dr.item_id,
				'item_name', h.name))
			FROM public.item_drive_donations dd
			JOIN public.item_drives dr ON dr.id = dd.drive_id
			LEFT JOIN public.hats h ON h.id = dr.item_id
			WHERE dd.donor_user_id = caller_id
			  AND dd.reward_claimed_at IS NULL
			  AND dr.status = 'funded'
		), '[]'::jsonb)
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.my_drives() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_drives() TO authenticated;

-- ── 3d. market_offers partial indexes for market_ping() & _market_holdings() ──
CREATE INDEX IF NOT EXISTS market_offers_open_target_idx
	ON public.market_offers (target_id, expires_at)
	WHERE status = 'open' AND target_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS market_offers_open_user_idx
	ON public.market_offers (user_id)
	WHERE status = 'open';

-- ── 3e. home_stats(): surface alignment_score & wallow_count from existing read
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
BEGIN
	base := public._home_stats_before_streak();
	IF caller_id IS NULL OR NOT COALESCE((base->>'ok')::boolean, false) THEN
		RETURN base;
	END IF;

	SELECT current_streak, longest_streak, last_streak_bump_at,
	       active_costume_id, alignment_score, wallow_count
	INTO profile_streak FROM public.profiles WHERE id = caller_id;
	live_streak := CASE
		WHEN profile_streak.last_streak_bump_at IS NULL
			OR profile_streak.last_streak_bump_at < now() - interval '36 hours'
		THEN 0 ELSE profile_streak.current_streak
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
		'wallow_count', COALESCE(profile_streak.wallow_count, 0)
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.home_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.home_stats() TO authenticated;

-- ── 4a. pig_errands_returns cron: * * * * * -> */5 * * * * (-80% cron runs) ──
DO $$
BEGIN
	PERFORM cron.schedule(
		'pig_errands_returns',
		'*/5 * * * *',
		'SELECT public.sweep_errand_returns()'
	);
EXCEPTION WHEN OTHERS THEN
	RAISE NOTICE 'pg_cron unavailable, skipping pig_errands_returns reschedule: %', SQLERRM;
END $$;

-- ── 4b. record_interaction_event(): index rate-limit + move 180-day DELETE to cron
CREATE INDEX IF NOT EXISTS interaction_analytics_events_user_occurred_idx
	ON public.interaction_analytics_events (user_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION public.record_interaction_event(
	p_session_id uuid,
	p_event_name text,
	p_surface text,
	p_target_kind text DEFAULT NULL,
	p_target_user_id uuid DEFAULT NULL,
	p_result text DEFAULT NULL,
	p_content_id text DEFAULT NULL,
	p_experiment text DEFAULT NULL,
	p_properties jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
	caller_id uuid := auth.uid();
	safe_properties jsonb := coalesce(p_properties, '{}'::jsonb);
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
	END IF;

	IF p_session_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_session');
	END IF;

	IF NOT EXISTS (
		SELECT 1
		FROM (VALUES
			('barn_opened', 'barn'), ('barn_opened', 'visit'),
			('barn_tickle_succeeded', 'visit'),
			('visit_stamp_left', 'visit'), ('visit_stamp_left', 'guestbook'),
			('guestbook_opened', 'barn'), ('guestbook_opened', 'guestbook'),
			('porch_round_started', 'porch_round'),
			('porch_stop_completed', 'porch_round'), ('porch_stop_completed', 'visit'),
			('porch_round_completed', 'porch_round'),
			('ritual_picker_opened', 'ritual'), ('ritual_picker_opened', 'visit'),
			('blessing_cast', 'ritual'), ('blessing_cast', 'visit'),
			('curse_cast', 'ritual'),
			('kindness_card_offered', 'visit'),
			('kindness_card_left', 'visit'),
			('kindness_card_opened', 'inbox'),
			('rooting_opened', 'feeding'),
			('rooting_submitted', 'feeding'),
			('find_revealed', 'feeding'),
			('dig_postcard_created', 'feeding'), ('dig_postcard_created', 'share'),
			('dig_postcard_opened', 'inbox'),
			('dig_postcard_cheered', 'inbox'),
			('lounge_entered', 'lounge'),
			('emote_sent', 'lounge'),
			('seat_claimed', 'lounge'),
			('item_previewed', 'shop'), ('item_previewed', 'closet'),
			('item_bought', 'shop'),
			('item_equipped', 'shop'), ('item_equipped', 'closet'),
			('season_opened', 'season'),
			('bounty_claimed', 'season'),
			('tier_claimed', 'season'),
			('share_created', 'share'),
			('share_sheet_completed', 'share'),
			('oinkogram_created', 'oinkogram'),
			('oinkogram_shared', 'oinkogram'), ('oinkogram_shared', 'share'),
			-- Habitat vocabulary injected by 20260906190000_player_barn_housing.sql
			('habitat_opened', 'habitat'), ('habitat_opened', 'visit'),
			('habitat_edit_started', 'habitat'), ('habitat_layout_saved', 'habitat'),
			('habitat_item_acquired', 'habitat'), ('habitat_item_acquired', 'shop'),
			('habitat_shop_opened', 'habitat'), ('habitat_shop_opened', 'shop'),
			('habitat_save_conflicted', 'habitat')
		) AS allowed(event_name, surface)
		WHERE allowed.event_name = p_event_name
		  AND allowed.surface = p_surface
	) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_event');
	END IF;

	IF p_target_kind IS NOT NULL AND p_target_kind NOT IN (
		'barn', 'bounty', 'find', 'item', 'oinkogram', 'pig', 'postcard', 'tier'
	) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_target_kind');
	END IF;

	IF p_result IS NOT NULL AND p_result NOT IN (
		'cancelled', 'completed', 'failed', 'succeeded', 'unavailable'
	) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_result');
	END IF;

	IF p_content_id IS NOT NULL AND (
		length(p_content_id) NOT BETWEEN 1 AND 80
		OR p_content_id !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]*$'
	) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_content_id');
	END IF;

	IF p_experiment IS NOT NULL AND (
		length(p_experiment) NOT BETWEEN 1 AND 80
		OR p_experiment !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]*$'
	) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_experiment');
	END IF;

	IF jsonb_typeof(safe_properties) <> 'object'
		OR EXISTS (
			SELECT 1 FROM jsonb_object_keys(safe_properties) AS key
			WHERE key NOT IN ('count', 'is_member', 'item_kind', 'share_method', 'source', 'variant')
		)
		OR EXISTS (
			SELECT 1 FROM jsonb_each(safe_properties) AS property
			WHERE jsonb_typeof(property.value) NOT IN ('boolean', 'number', 'string')
			  OR (jsonb_typeof(property.value) = 'string' AND length(property.value #>> '{}') > 40)
		)
	THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_properties');
	END IF;

	IF safe_properties ? 'count' AND (
		jsonb_typeof(safe_properties->'count') <> 'number'
		OR (safe_properties->>'count')::numeric < 0
		OR (safe_properties->>'count')::numeric > 10000
		OR trunc((safe_properties->>'count')::numeric) <> (safe_properties->>'count')::numeric
	) THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_properties');
	END IF;

	IF (safe_properties ? 'is_member' AND jsonb_typeof(safe_properties->'is_member') <> 'boolean')
		OR (safe_properties ? 'item_kind' AND safe_properties->>'item_kind' NOT IN (
			'background', 'habitat', 'pig', 'wearable'
		))
		OR (safe_properties ? 'share_method' AND safe_properties->>'share_method' NOT IN (
			'copy', 'native_sheet', 'save'
		))
		OR (safe_properties ? 'source' AND safe_properties->>'source' NOT IN (
			'cta', 'inbox', 'notification', 'organic'
		))
		OR (safe_properties ? 'variant' AND (
			length(safe_properties->>'variant') NOT BETWEEN 1 AND 40
			OR safe_properties->>'variant' !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]*$'
		))
	THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'invalid_properties');
	END IF;

	IF (
		SELECT count(*)
		FROM public.interaction_analytics_events
		WHERE user_id = caller_id AND occurred_at >= now() - interval '1 hour'
	) >= 500 THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'rate_limited');
	END IF;

	INSERT INTO public.interaction_analytics_events (
		user_id, session_id, event_name, surface, target_kind,
		target_user_id, result, content_id, experiment, properties
	)
	VALUES (
		caller_id, p_session_id, p_event_name, p_surface, p_target_kind,
		p_target_user_id, p_result, p_content_id, p_experiment, safe_properties
	);

	-- 180-day retention is handled daily by prune_interaction_analytics_events()
	-- instead of scanning/deleting inline on every client analytics write.
	RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.record_interaction_event(
	uuid, text, text, text, uuid, text, text, text, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_interaction_event(
	uuid, text, text, text, uuid, text, text, text, jsonb
) TO authenticated;

CREATE OR REPLACE FUNCTION public.prune_interaction_analytics_events()
RETURNS bigint
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
	deleted_count bigint;
BEGIN
	DELETE FROM public.interaction_analytics_events
	WHERE occurred_at < now() - interval '180 days';
	GET DIAGNOSTICS deleted_count = ROW_COUNT;
	RETURN deleted_count;
END;
$$;
REVOKE ALL ON FUNCTION public.prune_interaction_analytics_events()
	FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
	PERFORM cron.unschedule(jobid)
	FROM cron.job
	WHERE jobname = 'prune_interaction_analytics_events';

	PERFORM cron.schedule(
		'prune_interaction_analytics_events',
		'17 4 * * *',
		'SELECT public.prune_interaction_analytics_events()'
	);
EXCEPTION WHEN OTHERS THEN
	RAISE NOTICE 'pg_cron unavailable, skipping prune_interaction_analytics_events schedule: %', SQLERRM;
END $$;
