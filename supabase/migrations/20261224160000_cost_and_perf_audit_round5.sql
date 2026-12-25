-- Cost & performance audit (Round 5):
--   1. Tickle regen collapse (_regen_secs_for_wallow_at, _tickle_regen_progress_between,
--      _tickle_regen_snapshot): collapses 18+ SQL queries per call (8 profiles + 6 blessings
--      + 4 curses) down to 3 table reads (1 profiles + 1 blessings + 1 curses) while
--      preserving exact nested double floor(), per-segment streak evaluation at midpoint,
--      public.happiness_now() / public._wallow_regen_percent() calls, and NULL/range guards.
--   2. profiles_tickle_volume_achievements() trigger: threshold-crossing + is_top_tier
--      doubling-level gate (avoiding subtransaction savepoint + 7-8 lookups on 99.99% of
--      tickle writes while preserving sty_sov_a infinite doubling rewards) + REVOKE ALL.
--   3. barn_pair_locks(uuid[]): LATERAL index-seek per target on barn_visits_pair_idx +
--      active-only bounded taps_this_visit count (preserving stale unlocked rows asserted by
--      38_barn_pair_locks_smoke.sql) + proper LIMIT 100 cap + STABLE + REVOKE ALL.
--   4. my_achievements_pre_relics() & my_achievements(): lazy per-needed-category CTE
--      (preserving zero-scan short-circuit for claimed categories) + single-pass user_uniques
--      relic aggregate (preserving live progress on claimed relic cards).
--   5. 3 missing indexes not covered by PR #72: sounder_message_recipients,
--      crew_join_requests (pending by requester), and echo_claims (user_id).

-- ── 1. Tickle regen collapse (18+ queries -> 3 table reads) ───────────────────
CREATE OR REPLACE FUNCTION public._regen_secs_for_wallow_at(
	uid uuid,
	p_wallow_count int,
	p_at timestamptz
)
RETURNS int
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
	WITH p AS (
		SELECT alignment_score, current_streak, last_streak_bump_at
		FROM public.profiles
		WHERE id = uid
	),
	b AS (
		SELECT
			COALESCE(bool_or(kind IN ('warm_tea', 'mud_wrap', 'chorus_glow')), false) AS has_fast,
			COALESCE(bool_or(kind = 'war_winner_regen'), false) AS has_war
		FROM public.blessings
		WHERE receiver_id = uid
		  AND kind IN ('warm_tea', 'mud_wrap', 'chorus_glow', 'war_winner_regen')
		  AND sent_at <= p_at
		  AND (cleared_at IS NULL OR cleared_at > p_at)
		  AND expires_at > p_at
	),
	c AS (
		SELECT EXISTS (
			SELECT 1 FROM public.curses
			WHERE receiver_id = uid
			  AND kind = 'sluggish_snout'
			  AND sent_at <= p_at
			  AND (cleared_at IS NULL OR cleared_at > p_at)
			  AND expires_at > p_at
		) AS has_slow
	)
	SELECT GREATEST(60, floor(
		GREATEST(60, floor(
			3600
			* (1.0 - public._wallow_regen_percent(p_wallow_count) / 100.0)
			* (CASE WHEN b.has_fast THEN 0.5 ELSE 1 END)
			* (CASE WHEN c.has_slow THEN 2 ELSE 1 END)
			* (1.0 - LEAST(10.0, GREATEST(-10.0,
				COALESCE((SELECT alignment_score FROM p), 0) * 0.4
			  )) / 100.0)
			* (1.15 - (public.happiness_now(uid) - 20) / 60.0 * 0.30)
			* (CASE WHEN b.has_war THEN 0.85 ELSE 1 END)
		)::int)
		* public.streak_mod(COALESCE((
			SELECT CASE
				WHEN last_streak_bump_at IS NULL
					OR last_streak_bump_at < p_at - interval '36 hours'
				THEN 0 ELSE current_streak
			END
			FROM p
		), 0))
	)::int)
	FROM b, c;
$function$;
REVOKE ALL ON FUNCTION public._regen_secs_for_wallow_at(uuid, int, timestamptz)
	FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._tickle_regen_progress_between(
	uid uuid,
	p_from timestamptz,
	p_to timestamptz
)
RETURNS numeric
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
	WITH prof_row AS MATERIALIZED (
		SELECT wallow_count, alignment_score, current_streak, last_streak_bump_at
		FROM public.profiles
		WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from
		  AND id = uid
	),
	prof AS MATERIALIZED (
		SELECT
			COALESCE((SELECT wallow_count FROM prof_row), 0) AS wallow_count,
			COALESCE((SELECT alignment_score FROM prof_row), 0) AS alignment_score,
			COALESCE((SELECT current_streak FROM prof_row), 0) AS current_streak,
			(SELECT last_streak_bump_at FROM prof_row) AS last_streak_bump_at,
			(1.0 - public._wallow_regen_percent(COALESCE((SELECT wallow_count FROM prof_row), 0)) / 100.0) AS wallow_mult,
			(1.0 - LEAST(10.0, GREATEST(-10.0, COALESCE((SELECT alignment_score FROM prof_row), 0) * 0.4)) / 100.0) AS align_mult,
			(1.15 - (public.happiness_now(uid) - 20) / 60.0 * 0.30) AS happy_mult
		WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from
	),
	rb AS MATERIALIZED (
		SELECT
			b.kind,
			b.sent_at,
			LEAST(b.expires_at, COALESCE(b.cleared_at, b.expires_at)) AS end_at
		FROM public.blessings b
		WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from
		  AND b.receiver_id = uid
		  AND b.kind IN ('warm_tea', 'mud_wrap', 'chorus_glow', 'war_winner_regen')
		  AND b.sent_at < p_to
		  AND b.expires_at > p_from
		  AND (b.cleared_at IS NULL OR b.cleared_at > p_from)
	),
	rc AS MATERIALIZED (
		SELECT
			c.sent_at,
			LEAST(c.expires_at, COALESCE(c.cleared_at, c.expires_at)) AS end_at
		FROM public.curses c
		WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from
		  AND c.receiver_id = uid
		  AND c.kind = 'sluggish_snout'
		  AND c.sent_at < p_to
		  AND c.expires_at > p_from
		  AND (c.cleared_at IS NULL OR c.cleared_at > p_from)
	),
	boundaries AS (
		SELECT p_from AS boundary WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from
		UNION
		SELECT p_to WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from
		UNION
		SELECT sent_at FROM rb WHERE sent_at > p_from AND sent_at < p_to
		UNION
		SELECT end_at FROM rb WHERE end_at > p_from AND end_at < p_to
		UNION
		SELECT sent_at FROM rc WHERE sent_at > p_from AND sent_at < p_to
		UNION
		SELECT end_at FROM rc WHERE end_at > p_from AND end_at < p_to
	),
	segments AS (
		SELECT
			boundary AS segment_start,
			lead(boundary) OVER (ORDER BY boundary) AS segment_end
		FROM boundaries
	)
	SELECT CASE
		WHEN p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN 0::numeric
		ELSE COALESCE((
			SELECT sum(
				EXTRACT(EPOCH FROM (s.segment_end - s.segment_start))
				/ GREATEST(60, floor(
					GREATEST(60, floor(
						3600
						* pr.wallow_mult
						* (CASE WHEN EXISTS (
							SELECT 1 FROM rb
							WHERE kind IN ('warm_tea', 'mud_wrap', 'chorus_glow')
							  AND sent_at <= (s.segment_start + (s.segment_end - s.segment_start) / 2)
							  AND end_at > (s.segment_start + (s.segment_end - s.segment_start) / 2)
						) THEN 0.5 ELSE 1 END)
						* (CASE WHEN EXISTS (
							SELECT 1 FROM rc
							WHERE sent_at <= (s.segment_start + (s.segment_end - s.segment_start) / 2)
							  AND end_at > (s.segment_start + (s.segment_end - s.segment_start) / 2)
						) THEN 2 ELSE 1 END)
						* pr.align_mult
						* pr.happy_mult
						* (CASE WHEN EXISTS (
							SELECT 1 FROM rb
							WHERE kind = 'war_winner_regen'
							  AND sent_at <= (s.segment_start + (s.segment_end - s.segment_start) / 2)
							  AND end_at > (s.segment_start + (s.segment_end - s.segment_start) / 2)
						) THEN 0.85 ELSE 1 END)
					)::int)
					* public.streak_mod(CASE
						WHEN pr.last_streak_bump_at IS NULL
							OR pr.last_streak_bump_at < (s.segment_start + (s.segment_end - s.segment_start) / 2) - interval '36 hours'
						THEN 0 ELSE pr.current_streak
					END)
				)::int)
			)
			FROM segments s
			CROSS JOIN prof pr
			WHERE s.segment_end IS NOT NULL AND s.segment_end > s.segment_start
		), 0)::numeric
	END;
$function$;
REVOKE ALL ON FUNCTION public._tickle_regen_progress_between(uuid, timestamptz, timestamptz)
	FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._tickle_regen_snapshot(
	uid uuid,
	p_last_increment timestamptz,
	p_stored_progress numeric,
	p_at timestamptz DEFAULT now()
)
RETURNS TABLE(intervals_elapsed int, fraction numeric, current_regen_secs int)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
	WITH params AS (
		SELECT
			now() AS v_now,
			LEAST(COALESCE(p_last_increment, now()), now()) AS v_lo,
			GREATEST(COALESCE(p_at, now()), now()) AS v_hi,
			(p_last_increment IS NOT NULL AND p_at IS NOT NULL AND p_at > p_last_increment) AS has_span
	),
	prof_row AS MATERIALIZED (
		SELECT wallow_count, alignment_score, current_streak, last_streak_bump_at
		FROM public.profiles
		WHERE id = uid
	),
	prof AS MATERIALIZED (
		SELECT
			COALESCE((SELECT wallow_count FROM prof_row), 0) AS wallow_count,
			COALESCE((SELECT alignment_score FROM prof_row), 0) AS alignment_score,
			COALESCE((SELECT current_streak FROM prof_row), 0) AS current_streak,
			(SELECT last_streak_bump_at FROM prof_row) AS last_streak_bump_at,
			(1.0 - public._wallow_regen_percent(COALESCE((SELECT wallow_count FROM prof_row), 0)) / 100.0) AS wallow_mult,
			(1.0 - LEAST(10.0, GREATEST(-10.0, COALESCE((SELECT alignment_score FROM prof_row), 0) * 0.4)) / 100.0) AS align_mult,
			(1.15 - (public.happiness_now(uid) - 20) / 60.0 * 0.30) AS happy_mult
	),
	rb AS MATERIALIZED (
		SELECT
			b.kind,
			b.sent_at,
			LEAST(b.expires_at, COALESCE(b.cleared_at, b.expires_at)) AS end_at
		FROM public.blessings b, params pm
		WHERE b.receiver_id = uid
		  AND b.kind IN ('warm_tea', 'mud_wrap', 'chorus_glow', 'war_winner_regen')
		  AND b.sent_at <= pm.v_hi
		  AND b.expires_at > pm.v_lo
		  AND (b.cleared_at IS NULL OR b.cleared_at > pm.v_lo)
	),
	rc AS MATERIALIZED (
		SELECT
			c.sent_at,
			LEAST(c.expires_at, COALESCE(c.cleared_at, c.expires_at)) AS end_at
		FROM public.curses c, params pm
		WHERE c.receiver_id = uid
		  AND c.kind = 'sluggish_snout'
		  AND c.sent_at <= pm.v_hi
		  AND c.expires_at > pm.v_lo
		  AND (c.cleared_at IS NULL OR c.cleared_at > pm.v_lo)
	),
	boundaries AS (
		SELECT p_last_increment AS boundary FROM params WHERE has_span
		UNION
		SELECT p_at FROM params WHERE has_span
		UNION
		SELECT sent_at FROM rb, params WHERE has_span AND sent_at > p_last_increment AND sent_at < p_at
		UNION
		SELECT end_at FROM rb, params WHERE has_span AND end_at > p_last_increment AND end_at < p_at
		UNION
		SELECT sent_at FROM rc, params WHERE has_span AND sent_at > p_last_increment AND sent_at < p_at
		UNION
		SELECT end_at FROM rc, params WHERE has_span AND end_at > p_last_increment AND end_at < p_at
	),
	segments AS (
		SELECT
			boundary AS segment_start,
			lead(boundary) OVER (ORDER BY boundary) AS segment_end
		FROM boundaries
	),
	accrued AS (
		SELECT GREATEST(0::numeric,
			COALESCE(p_stored_progress, 0)
			+ CASE
				WHEN NOT pm.has_span THEN 0::numeric
				ELSE COALESCE((
					SELECT sum(
						EXTRACT(EPOCH FROM (s.segment_end - s.segment_start))
						/ GREATEST(60, floor(
							GREATEST(60, floor(
								3600
								* pr.wallow_mult
								* (CASE WHEN EXISTS (
									SELECT 1 FROM rb
									WHERE kind IN ('warm_tea', 'mud_wrap', 'chorus_glow')
									  AND sent_at <= (s.segment_start + (s.segment_end - s.segment_start) / 2)
									  AND end_at > (s.segment_start + (s.segment_end - s.segment_start) / 2)
								) THEN 0.5 ELSE 1 END)
								* (CASE WHEN EXISTS (
									SELECT 1 FROM rc
									WHERE sent_at <= (s.segment_start + (s.segment_end - s.segment_start) / 2)
									  AND end_at > (s.segment_start + (s.segment_end - s.segment_start) / 2)
								) THEN 2 ELSE 1 END)
								* pr.align_mult
								* pr.happy_mult
								* (CASE WHEN EXISTS (
									SELECT 1 FROM rb
									WHERE kind = 'war_winner_regen'
									  AND sent_at <= (s.segment_start + (s.segment_end - s.segment_start) / 2)
									  AND end_at > (s.segment_start + (s.segment_end - s.segment_start) / 2)
								) THEN 0.85 ELSE 1 END)
							)::int)
							* public.streak_mod(CASE
								WHEN pr.last_streak_bump_at IS NULL
									OR pr.last_streak_bump_at < (s.segment_start + (s.segment_end - s.segment_start) / 2) - interval '36 hours'
								THEN 0 ELSE pr.current_streak
							END)
						)::int)
					)
					FROM segments s
					WHERE s.segment_end IS NOT NULL AND s.segment_end > s.segment_start
				), 0)::numeric
			END
		) AS total,
		GREATEST(60, floor(
			GREATEST(60, floor(
				3600
				* pr.wallow_mult
				* (CASE WHEN EXISTS (
					SELECT 1 FROM rb
					WHERE kind IN ('warm_tea', 'mud_wrap', 'chorus_glow')
					  AND sent_at <= pm.v_now AND end_at > pm.v_now
				) THEN 0.5 ELSE 1 END)
				* (CASE WHEN EXISTS (
					SELECT 1 FROM rc
					WHERE sent_at <= pm.v_now AND end_at > pm.v_now
				) THEN 2 ELSE 1 END)
				* pr.align_mult
				* pr.happy_mult
				* (CASE WHEN EXISTS (
					SELECT 1 FROM rb
					WHERE kind = 'war_winner_regen'
					  AND sent_at <= pm.v_now AND end_at > pm.v_now
				) THEN 0.85 ELSE 1 END)
			)::int)
			* public.streak_mod(CASE
				WHEN pr.last_streak_bump_at IS NULL
					OR pr.last_streak_bump_at < pm.v_now - interval '36 hours'
				THEN 0 ELSE pr.current_streak
			END)
		)::int) AS cur_secs
		FROM params pm
		CROSS JOIN prof pr
	)
	SELECT floor(total)::int,
		total - floor(total),
		cur_secs
	FROM accrued;
$function$;
REVOKE ALL ON FUNCTION public._tickle_regen_snapshot(uuid, timestamptz, numeric, timestamptz)
	FROM PUBLIC, anon, authenticated;

-- ── 2. profiles_tickle_volume_achievements(): threshold + is_top_tier gate ────
CREATE OR REPLACE FUNCTION public.profiles_tickle_volume_achievements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	v_old bigint := GREATEST(0, COALESCE(OLD.tickles_earned, 0));
	v_new bigint := GREATEST(0, COALESCE(NEW.tickles_earned, 0));
BEGIN
	IF v_new <= v_old THEN
		RETURN NEW;
	END IF;
	-- Only open a subtransaction and run try_claim_achievements when crossing a
	-- tickle_volume threshold or an is_top_tier doubling level (sty_sov_a).
	IF EXISTS (
		SELECT 1 FROM public.achievements a
		WHERE a.category = 'tickle_volume'
		  AND (
			(a.threshold > v_old AND a.threshold <= v_new)
			OR (
				a.is_top_tier
				AND v_new >= a.threshold
				AND FLOOR(LOG(2, GREATEST(1::numeric, v_new::numeric / a.threshold)))::int
					> CASE
						WHEN v_old < a.threshold THEN -1
						ELSE FLOOR(LOG(2, GREATEST(1::numeric, v_old::numeric / a.threshold)))::int
					  END
			)
		  )
	) THEN
		BEGIN
			PERFORM public.try_claim_achievements(NEW.id, 'tickle_volume');
		EXCEPTION WHEN OTHERS THEN NULL;
		END;
	END IF;
	RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.profiles_tickle_volume_achievements()
	FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_tickle_volume_achievements ON public.profiles;
CREATE TRIGGER profiles_tickle_volume_achievements
	AFTER UPDATE OF tickles_earned ON public.profiles
	FOR EACH ROW
	WHEN (COALESCE(NEW.tickles_earned, 0) > COALESCE(OLD.tickles_earned, 0))
	EXECUTE FUNCTION public.profiles_tickle_volume_achievements();

-- ── 3. barn_pair_locks(uuid[]): LATERAL index seek + active-only tap count ────
CREATE OR REPLACE FUNCTION public.barn_pair_locks(p_targets uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id     uuid := auth.uid();
	pair_cooldown constant interval := '24 hours';
	max_targets   constant int := 100;
	v_now         timestamptz := now();
	v_cutoff      timestamptz := v_now - pair_cooldown;
	v_targets     uuid[];
	v_pairs       jsonb;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
	END IF;

	SELECT array_agg(s.t)
	INTO v_targets
	FROM (
		SELECT DISTINCT u.t
		FROM unnest(COALESCE(p_targets, ARRAY[]::uuid[])) AS u(t)
		WHERE u.t IS NOT NULL AND u.t <> caller_id
		LIMIT max_targets
	) s;

	IF v_targets IS NULL OR array_length(v_targets, 1) IS NULL THEN
		RETURN jsonb_build_object('ok', true, 'pairs', '[]'::jsonb);
	END IF;

	-- One index seek per target on barn_visits_pair_idx (visitor_id, target_id,
	-- created_at DESC). Preserves stale unlocked rows (locked: false, null
	-- taps_left/next_at) while skipping the taps_this_visit count for them and
	-- bounding active session counts with created_at >= visit_started_at.
	WITH latest AS (
		SELECT
			u.target_id,
			l.visit_started_at,
			l.visit_cap
		FROM unnest(v_targets) AS u(target_id)
		CROSS JOIN LATERAL (
			SELECT bv.visit_started_at, bv.visit_cap
			FROM public.barn_visits bv
			WHERE bv.visitor_id = caller_id
			  AND bv.target_id = u.target_id
			ORDER BY bv.created_at DESC
			LIMIT 1
		) l
	),
	scored AS (
		SELECT
			l.target_id,
			l.visit_started_at,
			l.visit_cap,
			(l.visit_started_at IS NOT NULL AND l.visit_started_at > v_cutoff) AS is_locked,
			CASE
				WHEN l.visit_started_at IS NOT NULL AND l.visit_started_at > v_cutoff THEN (
					SELECT count(*)
					FROM public.barn_visits bv2
					WHERE bv2.visitor_id = caller_id
					  AND bv2.target_id = l.target_id
					  AND bv2.created_at >= l.visit_started_at
					  AND bv2.visit_started_at = l.visit_started_at
				)
				ELSE 0
			END AS taps_this_visit
		FROM latest l
	)
	SELECT jsonb_agg(
		jsonb_build_object(
			'target_id', s.target_id,
			'locked', s.is_locked,
			'taps_left', CASE WHEN s.is_locked THEN GREATEST(0, s.visit_cap - s.taps_this_visit) ELSE NULL END,
			'next_at', CASE WHEN s.is_locked THEN s.visit_started_at + pair_cooldown ELSE NULL END
		)
	)
	INTO v_pairs
	FROM scored s;

	RETURN jsonb_build_object(
		'ok', true,
		'pairs', COALESCE(v_pairs, '[]'::jsonb)
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.barn_pair_locks(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.barn_pair_locks(uuid[]) TO authenticated;

-- ── 4. my_achievements_pre_relics() & my_achievements(): lazy category CTEs ───
CREATE OR REPLACE FUNCTION public.my_achievements_pre_relics()
RETURNS TABLE (
	id               text,
	category         text,
	display_category text,
	tier             int,
	name             text,
	description      text,
	threshold        int,
	reward_title_id  text,
	reward_item_id   text,
	reward_snouts    int,
	icon             text,
	display_order    int,
	is_top_tier      boolean,
	progress         int,
	claimed          boolean,
	level            int,
	viewed_at        timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
	WITH me AS (
		SELECT auth.uid() AS uid
	),
	p AS MATERIALIZED (
		SELECT pr.alignment_max_pos AS amp, pr.alignment_max_neg AS amn, pr.tickles_earned
		FROM public.profiles pr, me
		WHERE pr.id = me.uid
	),
	joined AS MATERIALIZED (
		SELECT
			a.id, a.category, a.display_category, a.tier, a.name, a.description, a.threshold,
			a.reward_title_id, a.reward_item_id, a.reward_snouts, a.icon, a.display_order,
			a.is_top_tier,
			ua.progress AS claimed_progress,
			(ua.user_id IS NOT NULL) AS claimed,
			COALESCE(ua.level, 0) AS level,
			ua.viewed_at
		FROM public.achievements a
		LEFT JOIN public.user_achievements ua
			ON ua.achievement_id = a.id AND ua.user_id = (SELECT uid FROM me)
	),
	-- Only compute live progress for categories that have at least one unclaimed
	-- row, and compute each needed category AT MOST ONCE (not once per tier).
	needed_cats AS (
		SELECT DISTINCT category FROM joined WHERE claimed_progress IS NULL
	),
	cat_progress AS MATERIALIZED (
		SELECT
			nc.category,
			CASE nc.category
				WHEN 'trade_giver'        THEN public.trade_given_total((SELECT uid FROM me))
				WHEN 'trade_receiver'     THEN public.trade_received_total((SELECT uid FROM me))
				WHEN 'bless_distinct'     THEN (SELECT COUNT(DISTINCT b.receiver_id)::int FROM public.blessings b, me WHERE b.sender_id = me.uid)
				WHEN 'curse_distinct'     THEN (SELECT COUNT(DISTINCT c.receiver_id)::int FROM public.curses c, me WHERE c.sender_id = me.uid)
				WHEN 'alignment_positive' THEN GREATEST(0, COALESCE((SELECT amp FROM p), 0))
				WHEN 'alignment_negative' THEN GREATEST(0, -COALESCE((SELECT amn FROM p), 0))
				WHEN 'blessings_received' THEN (SELECT COUNT(*)::int FROM public.blessings b, me WHERE b.receiver_id = me.uid)
				WHEN 'friend_count'       THEN (SELECT COUNT(*)::int FROM public.friendships f, me WHERE f.status = 'accepted' AND (f.requester_id = me.uid OR f.receiver_id = me.uid))
				WHEN 'lucky_count'        THEN ((SELECT COUNT(*)::int FROM public.daily_lucky_claims dlc, me WHERE dlc.user_id = me.uid) + (SELECT COUNT(*)::int FROM public.lucky_pig_hits lph, me WHERE lph.user_id = me.uid))
				WHEN 'tickle_volume'      THEN GREATEST(0, COALESCE((SELECT tickles_earned FROM p), 0))
				WHEN 'truffles_dug'       THEN (SELECT COUNT(*)::int FROM public.war_truffles wt, me WHERE wt.user_id = me.uid)
				WHEN 'dig_count'          THEN (SELECT COUNT(*)::int FROM public.war_rootings wr, me WHERE wr.user_id = me.uid AND wr.submitted_at IS NOT NULL)
				WHEN 'echo_claims'        THEN (SELECT COUNT(*)::int FROM public.echo_claims ec, me WHERE ec.user_id = me.uid)
				ELSE 0
			END::int AS live_progress
		FROM needed_cats nc
	)
	SELECT
		j.id, j.category, j.display_category, j.tier, j.name, j.description, j.threshold,
		j.reward_title_id, j.reward_item_id, j.reward_snouts, j.icon, j.display_order,
		j.is_top_tier,
		COALESCE(j.claimed_progress, cp.live_progress, 0)::int AS progress,
		j.claimed,
		j.level,
		j.viewed_at
	FROM joined j
	LEFT JOIN cat_progress cp ON cp.category = j.category AND j.claimed_progress IS NULL
	ORDER BY j.display_order;
$function$;
REVOKE ALL ON FUNCTION public.my_achievements_pre_relics()
	FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_achievements()
RETURNS TABLE (
	id text, category text, display_category text, tier int, name text,
	description text, threshold int, reward_title_id text, reward_item_id text,
	reward_snouts int, icon text, display_order int, is_top_tier boolean,
	progress int, claimed boolean, level int, viewed_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
	WITH relic_stats AS MATERIALIZED (
		SELECT
			COUNT(*)::int AS unique_count,
			COUNT(*) FILTER (WHERE unique_id IN ('music_box_heart', 'tiny_crown', 'petrified_tickle'))::int AS unique_rare_count,
			CASE WHEN bool_or(unique_id = 'first_truffle') THEN 1 ELSE 0 END AS unique_first_truffle,
			CASE WHEN bool_or(unique_id = 'thin_portrait') THEN 1 ELSE 0 END AS unique_thin_portrait
		FROM public.user_uniques
		WHERE user_id = auth.uid()
	)
	SELECT
		r.id, r.category, r.display_category, r.tier, r.name, r.description,
		r.threshold, r.reward_title_id, r.reward_item_id, r.reward_snouts,
		r.icon, r.display_order, r.is_top_tier,
		CASE r.category
			WHEN 'unique_count'         THEN COALESCE(rs.unique_count, 0)
			WHEN 'unique_rare_count'    THEN COALESCE(rs.unique_rare_count, 0)
			WHEN 'unique_first_truffle' THEN COALESCE(rs.unique_first_truffle, 0)
			WHEN 'unique_thin_portrait' THEN COALESCE(rs.unique_thin_portrait, 0)
			ELSE r.progress
		END AS progress,
		r.claimed, r.level, r.viewed_at
	FROM public.my_achievements_pre_relics() r
	CROSS JOIN relic_stats rs
	ORDER BY r.display_order;
$function$;
REVOKE ALL ON FUNCTION public.my_achievements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_achievements() TO authenticated;

-- ── 5. Missing indexes not covered by PR #72 ──────────────────────────────────
CREATE INDEX IF NOT EXISTS sounder_message_recipients_recipient_idx
	ON public.sounder_message_recipients (recipient_id, delivered_at DESC);

CREATE INDEX IF NOT EXISTS crew_join_requests_requester_pending_idx
	ON public.crew_join_requests (requester_id, created_at DESC)
	WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS echo_claims_user_idx
	ON public.echo_claims (user_id);
