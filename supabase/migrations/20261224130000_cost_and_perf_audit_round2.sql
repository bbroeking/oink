-- Cost & performance audit (Round 2):
--   1. market_state(): eliminate per-row _market_visible / _market_who / tickle_balance N+1
--      and make posts_today sargable on market_offers_user_idx.
--   2. _ensure_habitat_starter() / _reconcile_habitat_prestige() / habitat_expansion_discovery():
--      lock-free read short-circuits for already-provisioned / up-to-date players (preserving
--      empty starter barns from 20260913050000, receipt repair, and prestige catch-up).
--   3. set_push_token(): IS DISTINCT FROM no-op guard to avoid dead tuples & WAL churn.
--   4. pair_leaderboard() & enemy_leaderboard(): partial composite indexes + single-pass rank
--      and targeted directional curses aggregation (<= v_limit + 1 pairs).
--   5. cron.job_run_details: daily 14-day retention job (guarded for plain-Postgres harness).
--   6. analytics_overview(): collapse 112 daily correlated subqueries + 14 profile scans into
--      single-pass grouped/FILTER CTEs with identical JSON output and session-TZ boundaries.
--   7. Leaderboard & Sounder discovery: partial composite leaderboard indexes (replacing
--      redundant non-partial ones), set-based find_joinable_crews(), and pattern-indexed /
--      preloaded sounder_invite_candidates().

-- ── 1. market_state(): remove N+1 social/solvency lookups + sargable posts_today ──
CREATE OR REPLACE FUNCTION public.market_state()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
	uid uuid := auth.uid();
	t jsonb := public._market_tuning();
	v_now timestamptz := public._patch_now();
	now_t bigint;
	tick_mins int := GREATEST(1, COALESCE((t->>'tick_minutes')::int, 30));
	per_day int := (24 * 60) / GREATEST(1, COALESCE((t->>'tick_minutes')::int, 30));
	day0 bigint;
	day0_ts timestamptz;
	cap_val int;
	finds jsonb;
	board jsonb;
	mine jsonb;
	tape jsonb;
	notices jsonb;
	friends jsonb;
	friend_ids uuid[];
	friend_who jsonb;
	blocked_ids uuid[];
	led public.market_ledgers%ROWTYPE;
	posts int;
	yest jsonb;
BEGIN
	IF uid IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated');
	END IF;
	IF NOT COALESCE((t->>'enabled')::boolean, true) THEN
		now_t := public._market_advance();
		SELECT COALESCE(jsonb_agg(public._market_offer_json(o) ORDER BY o.id), '[]'::jsonb) INTO mine
		FROM public.market_offers o WHERE o.user_id = uid AND o.status = 'open';
		RETURN jsonb_build_object('ok', false, 'reason', 'closed', 'now', v_now, 'tick', now_t,
			'me', jsonb_build_object('id', uid, 'offers', mine, 'holdings', public._market_holdings(uid)));
	END IF;
	now_t := public._market_advance();
	day0 := (now_t / per_day) * per_day;
	day0_ts := to_timestamp(day0 * tick_mins * 60);

	-- Preload ALL accepted friends (uncapped, so users with >100 friends keep exact
	-- visibility and friend labeling) and ALL symmetric blocks in two set-based reads.
	SELECT
		COALESCE(array_agg(pr.id), ARRAY[]::uuid[]),
		COALESCE(jsonb_object_agg(
			pr.id::text,
			jsonb_build_object('id', pr.id, 'name', pr.username, 'pig_id', pr.active_pig_id, 'friend', true)
		), '{}'::jsonb)
	INTO friend_ids, friend_who
	FROM (
		SELECT pr.id, pr.username, pr.active_pig_id
		FROM public.friendships fs
		JOIN public.profiles pr
		  ON pr.id = CASE WHEN fs.requester_id = uid THEN fs.receiver_id ELSE fs.requester_id END
		WHERE fs.status = 'accepted' AND (fs.requester_id = uid OR fs.receiver_id = uid)
	) pr;

	SELECT COALESCE(array_agg(DISTINCT other_id), ARRAY[]::uuid[])
	INTO blocked_ids
	FROM (
		SELECT b.blocked_id AS other_id FROM public.user_blocks b WHERE b.blocker_id = uid
		UNION ALL
		SELECT b.blocker_id AS other_id FROM public.user_blocks b WHERE b.blocked_id = uid
	) blk;

	SELECT jsonb_agg(jsonb_build_object(
		'id', sf.id,
		'rarity', sf.rarity,
		'size', public._market_set_size(sf.id, t),
		'usual', public._market_usual(sf.id, t),
		'price', mp.price,
		'ask', public._market_ask(public._market_usual(sf.id, t), mp.price, t),
		'bid', public._market_bid(public._market_usual(sf.id, t), mp.price, t),
		'prev', COALESCE((SELECT pp.price FROM public.market_price_points pp
		                  WHERE pp.find_id = sf.id AND pp.tick <= now_t - per_day
		                  ORDER BY pp.tick DESC LIMIT 1),
		                 (SELECT pp.price FROM public.market_price_points pp
		                  WHERE pp.find_id = sf.id ORDER BY pp.tick LIMIT 1)),
		'quiet_for', now_t - mp.last_active_tick,
		'spark', (SELECT COALESCE(jsonb_agg(jsonb_build_array(x.tick, ROUND(x.price, 3)) ORDER BY x.tick), '[]'::jsonb)
		          FROM (SELECT pp.tick, pp.price FROM public.market_price_points pp
		                WHERE pp.find_id = sf.id AND pp.tick >= now_t - per_day ORDER BY pp.tick) x))
		ORDER BY sf.sort)
	INTO finds
	FROM public.satchel_finds sf JOIN public.market_prices mp ON mp.find_id = sf.id;

	SELECT COALESCE(jsonb_agg(public._market_offer_json(o) ORDER BY o.id), '[]'::jsonb) INTO mine
	FROM public.market_offers o WHERE o.user_id = uid AND o.status = 'open';

	SELECT COALESCE(jsonb_agg(public._market_offer_json(o) || jsonb_build_object(
		'poster', CASE
			WHEN o.user_id IS NULL THEN NULL
			WHEN o.user_id = uid THEN jsonb_build_object('id', o.user_id, 'you', true)
			WHEN friend_who ? o.user_id::text THEN friend_who -> o.user_id::text
			ELSE jsonb_build_object('friend', false)
		END,
		'for_you', o.target_id IS NOT DISTINCT FROM uid,
		-- Kept for the client's shape: every wanted ad shown is payable.
		'poster_coin_ok', CASE WHEN o.side = 'buy' THEN true END)
		ORDER BY (o.target_id IS NOT DISTINCT FROM uid) DESC, o.id DESC), '[]'::jsonb) INTO board
	FROM (
		SELECT c.*
		FROM (
			SELECT * FROM public.market_offers o
			WHERE o.status = 'open'
			  AND o.user_id <> uid
			  AND (o.target_id IS NULL OR o.target_id = uid)
			ORDER BY (o.target_id IS NOT DISTINCT FROM uid) DESC, o.id DESC
			LIMIT 120
		) c
		LEFT JOIN public.user_items ui ON ui.user_id = c.user_id
		LEFT JOIN public.profiles p ON p.id = c.user_id
		WHERE (c.target_id IS NULL OR c.user_id = ANY(friend_ids))
		  AND NOT (c.user_id = ANY(blocked_ids))
		  -- Explicit CASE guarantees PostgreSQL short-circuits before calling
		  -- tickle_balance() on sell offers, already-funded buy offers, or offers
		  -- exceeding the poster's regen cap.
		  AND CASE
			WHEN c.side <> 'buy' THEN true
			WHEN ui.user_id IS NULL OR p.id IS NULL OR ui.item_count IS NULL THEN false
			WHEN ui.item_count >= c.price THEN true
			WHEN c.price > (CASE WHEN COALESCE(p.is_vip, false) THEN 50 ELSE 25 END) THEN false
			ELSE COALESCE(public.tickle_balance(c.user_id), 0) >= c.price
		  END
		ORDER BY (c.target_id IS NOT DISTINCT FROM uid) DESC, c.id DESC
		LIMIT 80
	) o;

	board := board || public._market_bullion_board(now_t, t);

	SELECT COALESCE(jsonb_agg(
		(public._market_trade_json(x)
		 - 'seller_id' - 'buyer_id' - 'poster_id' - 'target_id' - 'offer_id'
		 - 'cost' - 'paid_units' - 'dug' - 'gave_cost')
		|| jsonb_strip_nulls(jsonb_build_object(
			'seller', CASE
				WHEN x.seller_id IS NULL THEN NULL
				WHEN x.seller_id = uid THEN jsonb_build_object('id', x.seller_id, 'you', true)
				WHEN friend_who ? x.seller_id::text THEN friend_who -> x.seller_id::text
				ELSE jsonb_build_object('friend', false)
			END,
			'buyer', CASE
				WHEN x.buyer_id IS NULL THEN NULL
				WHEN x.buyer_id = uid THEN jsonb_build_object('id', x.buyer_id, 'you', true)
				WHEN friend_who ? x.buyer_id::text THEN friend_who -> x.buyer_id::text
				ELSE jsonb_build_object('friend', false)
			END,
			'cost', CASE WHEN x.seller_id = uid THEN x.cost END,
			'paid_units', CASE WHEN x.seller_id = uid THEN x.paid_units END,
			'dug', CASE WHEN x.seller_id = uid THEN x.dug END,
			'gave_cost', CASE WHEN x.buyer_id = uid THEN x.gave_cost END))
		ORDER BY x.tick DESC, x.id DESC), '[]'::jsonb) INTO tape
	FROM (SELECT * FROM public.market_trades tr ORDER BY tr.tick DESC, tr.id DESC LIMIT 24) x;

	WITH pending AS (
		UPDATE public.market_notices SET delivered_at = v_now
		WHERE id IN (SELECT n.id FROM public.market_notices n
		             WHERE n.user_id = uid AND n.delivered_at IS NULL ORDER BY n.id LIMIT 20
		             FOR UPDATE SKIP LOCKED)
		  AND delivered_at IS NULL
		RETURNING *)
	SELECT COALESCE(jsonb_agg(jsonb_build_object(
		'id', n.id, 'kind', n.kind, 'offer', n.offer,
		'trade', (SELECT
			(public._market_trade_json(tr)
			 - 'seller_id' - 'buyer_id' - 'poster_id' - 'target_id' - 'offer_id'
			 - 'cost' - 'paid_units' - 'dug' - 'gave_cost')
			|| jsonb_strip_nulls(jsonb_build_object(
				'seller', CASE
					WHEN tr.seller_id IS NULL THEN NULL
					WHEN tr.seller_id = uid THEN jsonb_build_object('id', tr.seller_id, 'you', true)
					WHEN friend_who ? tr.seller_id::text THEN friend_who -> tr.seller_id::text
					ELSE jsonb_build_object('friend', false)
				END,
				'buyer', CASE
					WHEN tr.buyer_id IS NULL THEN NULL
					WHEN tr.buyer_id = uid THEN jsonb_build_object('id', tr.buyer_id, 'you', true)
					WHEN friend_who ? tr.buyer_id::text THEN friend_who -> tr.buyer_id::text
					ELSE jsonb_build_object('friend', false)
				END,
				'cost', CASE WHEN tr.seller_id = uid THEN tr.cost END,
				'paid_units', CASE WHEN tr.seller_id = uid THEN tr.paid_units END,
				'dug', CASE WHEN tr.seller_id = uid THEN tr.dug END,
				'gave_cost', CASE WHEN tr.buyer_id = uid THEN tr.gave_cost END))
			FROM public.market_trades tr WHERE tr.id = n.trade_id))
		ORDER BY n.id), '[]'::jsonb) INTO notices
	FROM pending n;

	SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'pig_id', f.pig_id)
		ORDER BY lower(f.name)), '[]'::jsonb) INTO friends
	FROM (
		SELECT
			(e.value->>'id')::uuid AS id,
			e.value->>'name' AS name,
			e.value->>'pig_id' AS pig_id
		FROM jsonb_each(friend_who) e
		ORDER BY lower(e.value->>'name')
		LIMIT 100
	) f;

	SELECT * INTO led FROM public.market_ledgers WHERE user_id = uid;
	SELECT COUNT(*)::int INTO posts
	FROM public.market_offers o
	WHERE o.user_id = uid AND o.created_at >= day0_ts;

	SELECT jsonb_build_object('find_id', x.find_id, 'sets', x.n,
		'lo', (SELECT MIN(pp.price) FROM public.market_price_points pp
		       WHERE pp.find_id = x.find_id AND pp.tick >= day0 - per_day AND pp.tick < day0),
		'hi', (SELECT MAX(pp.price) FROM public.market_price_points pp
		       WHERE pp.find_id = x.find_id AND pp.tick >= day0 - per_day AND pp.tick < day0))
	INTO yest
	FROM (SELECT tr.find_id, COUNT(*)::int AS n FROM public.market_trades tr
	      WHERE tr.kind IN ('counter', 'pig') AND tr.tick >= day0 - per_day AND tr.tick < day0
	      GROUP BY tr.find_id ORDER BY COUNT(*) DESC, tr.find_id LIMIT 1) x;

	cap_val := CASE WHEN COALESCE((SELECT is_vip FROM public.profiles WHERE id = uid), false) THEN 50 ELSE 25 END;

	RETURN jsonb_build_object(
		'ok', true,
		'now', v_now,
		'tick', now_t,
		'tuning', jsonb_build_object(
			'set_size', t->'set_size', 'base', t->'base', 'price', t->'price',
			'list_multiple', t->'list_multiple', 'open_offers', t->'open_offers',
			'daily_posts', t->'daily_posts', 'offer_hours', t->'offer_hours',
			'tick_minutes', t->'tick_minutes', 'counter_caps', t->'counter_caps',
			'bullion_board', t->'bullion_board'),
		'finds', COALESCE(finds, '[]'::jsonb),
		'me', jsonb_build_object(
			'id', uid,
			'coin', public.tickle_balance(uid),
			'cap', cap_val,
			'spent', COALESCE(led.spent, 0),
			'took_in', COALESCE(led.took_in, 0),
			'posts_today', posts,
			'shelf_today', (SELECT COUNT(*)::int FROM public.market_bullion_offers bo
			                WHERE bo.day = (v_now AT TIME ZONE 'UTC')::date AND bo.buyer_id = uid
			                  AND bo.status = 'filled'),
			'holdings', public._market_holdings(uid),
			'offers', mine),
		'board', board,
		'tape', tape,
		'notices', notices,
		'friends', friends,
		'yesterday', yest);
END;
$function$;
REVOKE ALL ON FUNCTION public.market_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.market_state() TO authenticated;

-- ── 2. Habitat lock-free read short-circuits ──────────────────────────────────
-- Strictly preserves 20260913050000_empty_starter_barns.sql (never inserts into
-- user_habitat_slots), starter receipt repair, and lazy prestige catch-up.
CREATE OR REPLACE FUNCTION public._reconcile_habitat_prestige(
	p_user_id uuid, p_wallow_rank int DEFAULT NULL
)
RETURNS int LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO public AS $$
DECLARE earned_rank int; reward record; before_count int; after_count int; ref text;
BEGIN
	IF p_user_id IS NULL THEN RETURN 0; END IF;
	IF p_wallow_rank IS NULL THEN
		SELECT GREATEST(0, COALESCE(wallow_count, 0)) INTO earned_rank
		FROM public.profiles WHERE id = p_user_id;
		IF NOT FOUND THEN RETURN 0; END IF;
	ELSE
		earned_rank := GREATEST(0, p_wallow_rank);
	END IF;

	-- Fast path: rank-0 players (and ranked players who already own every earned
	-- prestige item + receipt) skip pg_advisory_xact_lock and receipt counts.
	IF earned_rank <= 0 THEN RETURN 0; END IF;
	IF NOT EXISTS (
		SELECT 1
		FROM public.habitat_items hi
		WHERE hi.prestige_rank IS NOT NULL
		  AND hi.prestige_rank <= earned_rank
		  AND (
			NOT EXISTS (
				SELECT 1 FROM public.user_habitat_items uhi
				WHERE uhi.user_id = p_user_id AND uhi.item_id = hi.id
			)
			OR NOT EXISTS (
				SELECT 1 FROM public.habitat_grant_receipts hgr
				WHERE hgr.user_id = p_user_id
				  AND hgr.source = 'habitat_prestige'
				  AND hgr.source_ref = CASE
					WHEN hi.id IN (
						'wallow_keepsake_bronze', 'wallow_keepsake_silver',
						'wallow_keepsake_gold', 'wallow_keepsake_celestial'
					) THEN 'prestige:v2:rank:' || hi.prestige_rank::text || ':item:' || hi.id
					ELSE 'prestige:v1:rank:' || hi.prestige_rank::text
				  END
			)
		  )
	) THEN
		RETURN 0;
	END IF;

	PERFORM pg_advisory_xact_lock(hashtextextended('habitat:' || p_user_id::text, 0));
	SELECT count(*) INTO before_count FROM public.habitat_grant_receipts
		WHERE user_id = p_user_id AND source = 'habitat_prestige';
	FOR reward IN SELECT id, prestige_rank FROM public.habitat_items
		WHERE prestige_rank IS NOT NULL AND prestige_rank <= earned_rank
		ORDER BY prestige_rank, display_order
	LOOP
		ref := CASE WHEN reward.id IN (
			'wallow_keepsake_bronze', 'wallow_keepsake_silver',
			'wallow_keepsake_gold', 'wallow_keepsake_celestial')
			THEN 'prestige:v2:rank:' || reward.prestige_rank::text || ':item:' || reward.id
			ELSE 'prestige:v1:rank:' || reward.prestige_rank::text END;
		PERFORM public._require_habitat_grant(p_user_id, reward.id, 'habitat_prestige', ref);
	END LOOP;
	SELECT count(*) INTO after_count FROM public.habitat_grant_receipts
		WHERE user_id = p_user_id AND source = 'habitat_prestige';
	RETURN after_count - before_count;
END;
$$;
REVOKE ALL ON FUNCTION public._reconcile_habitat_prestige(uuid, int)
	FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._ensure_habitat_starter(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE created_count int; wallow_rank int;
BEGIN
	IF p_user_id IS NULL THEN RETURN false; END IF;

	-- Read the rank before taking the habitat lock.
	SELECT GREATEST(0, COALESCE(wallow_count, 0)) INTO wallow_rank
		FROM public.profiles WHERE id = p_user_id;
	IF NOT FOUND THEN RETURN false; END IF;

	-- Lock-free fast path once the room shell, all 4 starter items, and all 4
	-- starter receipts already exist. Still reconciles prestige for rank-ups.
	IF EXISTS (SELECT 1 FROM public.user_habitats WHERE user_id = p_user_id)
		AND (
			SELECT count(*) FROM public.user_habitat_items
			WHERE user_id = p_user_id
			  AND item_id IN ('warm_plank_barn', 'rosies_pencil_sketch', 'sunflower_crock', 'patchwork_rug')
		) = 4
		AND (
			SELECT count(*) FROM public.habitat_grant_receipts
			WHERE user_id = p_user_id
			  AND source = 'habitat_starter'
			  AND source_ref IN (
				'starter:v1:interior_background:warm_plank_barn',
				'starter:v1:wall:rosies_pencil_sketch',
				'starter:v1:floor_left:sunflower_crock',
				'starter:v1:floor_centerpiece:patchwork_rug'
			  )
		) = 4
	THEN
		PERFORM public._reconcile_habitat_prestige(p_user_id, wallow_rank);
		RETURN false;
	END IF;

	PERFORM pg_advisory_xact_lock(hashtextextended('habitat:' || p_user_id::text, 0));
	INSERT INTO public.user_habitats(user_id, interior_background_item_id, starter_claimed_at)
	VALUES(p_user_id, 'warm_plank_barn', now())
	ON CONFLICT DO NOTHING;
	GET DIAGNOSTICS created_count = ROW_COUNT;

	PERFORM public._require_habitat_grant(p_user_id, 'warm_plank_barn', 'habitat_starter', 'starter:v1:interior_background:warm_plank_barn');
	PERFORM public._require_habitat_grant(p_user_id, 'rosies_pencil_sketch', 'habitat_starter', 'starter:v1:wall:rosies_pencil_sketch');
	PERFORM public._require_habitat_grant(p_user_id, 'sunflower_crock', 'habitat_starter', 'starter:v1:floor_left:sunflower_crock');
	PERFORM public._require_habitat_grant(p_user_id, 'patchwork_rug', 'habitat_starter', 'starter:v1:floor_centerpiece:patchwork_rug');
	PERFORM public._reconcile_habitat_prestige(p_user_id, wallow_rank);

	RETURN created_count = 1;
END;
$$;
REVOKE ALL ON FUNCTION public._ensure_habitat_starter(uuid)
	FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.habitat_expansion_discovery()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
	uid uuid := auth.uid();
	available boolean;
	acked boolean;
BEGIN
	IF uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_authenticated'); END IF;
	SELECT count(*) = 100 INTO available FROM public.habitat_items WHERE collection_id IS NOT NULL;
	SELECT EXISTS(
		SELECT 1 FROM public.habitat_expansion_acknowledgments
		WHERE user_id = uid AND version = 'barn100:v1'
	) INTO acked;
	-- Only skip starter provisioning when BOTH the ack AND the user_habitats row
	-- already exist (protecting legacy acks before 20260908000000).
	IF available AND NOT (acked AND EXISTS(SELECT 1 FROM public.user_habitats WHERE user_id = uid)) THEN
		PERFORM public._ensure_habitat_starter(uid);
	END IF;
	RETURN jsonb_build_object(
		'ok', true,
		'available', available,
		'pending', available AND NOT acked,
		'version', 'barn100:v1'
	);
END;
$$;
REVOKE ALL ON FUNCTION public.habitat_expansion_discovery() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.habitat_expansion_discovery() TO authenticated;

-- ── 3. set_push_token(): skip no-op UPDATEs ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_push_token(token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;
	IF token IS NOT NULL AND token !~ '^ExponentPushToken\[[A-Za-z0-9_-]+\]$' THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'bad_token_format');
	END IF;
	UPDATE public.profiles
		SET expo_push_token = token,
		    push_permission_granted = (token IS NOT NULL)
		WHERE id = caller_id
		  AND (expo_push_token IS DISTINCT FROM token
		       OR push_permission_granted IS DISTINCT FROM (token IS NOT NULL));
	RETURN jsonb_build_object('ok', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.set_push_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_push_token(text) TO authenticated;

-- ── 4. pair_leaderboard() & enemy_leaderboard(): index-backed top-N + rank ───
DROP INDEX IF EXISTS public.pair_bonds_bond_desc_idx;
CREATE INDEX IF NOT EXISTS pair_bonds_bond_desc_idx
	ON public.pair_bonds (bond DESC, user_a, user_b)
	WHERE bond > 0;

DROP INDEX IF EXISTS public.pair_bonds_curses_desc_idx;
CREATE INDEX IF NOT EXISTS pair_bonds_curses_desc_idx
	ON public.pair_bonds (curses DESC, user_a, user_b)
	WHERE curses > 0;

CREATE INDEX IF NOT EXISTS pair_bonds_user_b_idx
	ON public.pair_bonds (user_b);

CREATE OR REPLACE FUNCTION public.pair_leaderboard(p_limit int DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	v_limit   int  := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
	v_rows    jsonb;
	v_you     jsonb;
	v_in_top  boolean;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;

	WITH top AS (
		SELECT
			pb.user_a, pb.user_b,
			pb.trades, pb.blessings, pb.visits, pb.bond,
			row_number() OVER (ORDER BY pb.bond DESC, pb.user_a, pb.user_b) AS rnk
		FROM (
			SELECT user_a, user_b, trades, blessings, visits, bond
			FROM public.pair_bonds
			WHERE bond > 0
			ORDER BY bond DESC, user_a, user_b
			LIMIT v_limit
		) pb
	)
	SELECT jsonb_agg(
		jsonb_build_object(
			'rank', t.rnk,
			'user_a', t.user_a,
			'user_b', t.user_b,
			'name_a', pa.username,
			'name_b', pb2.username,
			'trades', t.trades,
			'blessings', t.blessings,
			'visits', t.visits,
			'bond', t.bond,
			'is_self', (caller_id = t.user_a OR caller_id = t.user_b)
		)
		ORDER BY t.rnk
	)
	INTO v_rows
	FROM top t
	JOIN public.profiles pa  ON pa.id  = t.user_a
	JOIN public.profiles pb2 ON pb2.id = t.user_b;

	SELECT EXISTS (
		SELECT 1 FROM jsonb_array_elements(COALESCE(v_rows, '[]'::jsonb)) e
		WHERE (e->>'is_self')::boolean
	) INTO v_in_top;

	IF NOT v_in_top THEN
		WITH mine AS (
			SELECT user_a, user_b, trades, blessings, visits, bond
			FROM (
				SELECT user_a, user_b, trades, blessings, visits, bond
				FROM public.pair_bonds
				WHERE user_a = caller_id AND bond > 0
				UNION ALL
				SELECT user_a, user_b, trades, blessings, visits, bond
				FROM public.pair_bonds
				WHERE user_b = caller_id AND bond > 0
			) c
			ORDER BY bond DESC, user_a, user_b
			LIMIT 1
		)
		SELECT jsonb_build_object(
			'rank', 1 + (
				SELECT count(*)
				FROM public.pair_bonds pb
				WHERE pb.bond > 0
				  AND (pb.bond > m.bond
				       OR (pb.bond = m.bond AND (pb.user_a, pb.user_b) < (m.user_a, m.user_b)))
			),
			'user_a', m.user_a,
			'user_b', m.user_b,
			'name_a', pa.username,
			'name_b', pb2.username,
			'trades', m.trades,
			'blessings', m.blessings,
			'visits', m.visits,
			'bond', m.bond,
			'is_self', true
		)
		INTO v_you
		FROM mine m
		JOIN public.profiles pa  ON pa.id  = m.user_a
		JOIN public.profiles pb2 ON pb2.id = m.user_b;
	END IF;

	RETURN jsonb_build_object(
		'ok', true,
		'pairs', COALESCE(v_rows, '[]'::jsonb),
		'you', v_you
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.pair_leaderboard(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pair_leaderboard(int) TO authenticated;

CREATE OR REPLACE FUNCTION public.enemy_leaderboard(p_limit int DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
	caller_id uuid := auth.uid();
	v_limit   int  := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
	v_rows    jsonb;
	v_you     jsonb;
BEGIN
	IF caller_id IS NULL THEN
		RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
	END IF;

	-- Select the top v_limit pairs + (if caller is absent) the caller's own best
	-- pair, then aggregate directional curses ONLY for those <= v_limit + 1 pairs
	-- via curses_one_per_pair_per_day.
	WITH top_pairs AS (
		SELECT
			pb.user_a, pb.user_b, pb.curses,
			row_number() OVER (ORDER BY pb.curses DESC, pb.user_a, pb.user_b) AS rnk
		FROM (
			SELECT user_a, user_b, curses
			FROM public.pair_bonds
			WHERE curses > 0
			ORDER BY curses DESC, user_a, user_b
			LIMIT v_limit
		) pb
	),
	in_top AS (
		SELECT EXISTS (
			SELECT 1 FROM top_pairs WHERE user_a = caller_id OR user_b = caller_id
		) AS yes
	),
	mine_pair AS (
		SELECT c.user_a, c.user_b, c.curses
		FROM (
			SELECT user_a, user_b, curses
			FROM public.pair_bonds
			WHERE user_a = caller_id AND curses > 0
			UNION ALL
			SELECT user_a, user_b, curses
			FROM public.pair_bonds
			WHERE user_b = caller_id AND curses > 0
		) c
		WHERE NOT (SELECT yes FROM in_top)
		ORDER BY c.curses DESC, c.user_a, c.user_b
		LIMIT 1
	),
	selected_dirs AS (
		SELECT user_a AS sender_id, user_b AS receiver_id FROM top_pairs
		UNION
		SELECT user_b AS sender_id, user_a AS receiver_id FROM top_pairs
		UNION
		SELECT user_a AS sender_id, user_b AS receiver_id FROM mine_pair
		UNION
		SELECT user_b AS sender_id, user_a AS receiver_id FROM mine_pair
	),
	dir_counts AS (
		SELECT d.sender_id, d.receiver_id, count(*)::int AS cnt
		FROM selected_dirs d
		JOIN public.curses c
		  ON c.sender_id = d.sender_id AND c.receiver_id = d.receiver_id
		GROUP BY d.sender_id, d.receiver_id
	)
	SELECT
		(
			SELECT jsonb_agg(
				jsonb_build_object(
					'rank', t.rnk,
					'user_a', t.user_a,
					'user_b', t.user_b,
					'name_a', pa.username,
					'name_b', pb2.username,
					'curses', t.curses,
					'curses_a_to_b', COALESCE(da.cnt, 0),
					'curses_b_to_a', COALESCE(db.cnt, 0),
					'is_self', (caller_id = t.user_a OR caller_id = t.user_b)
				)
				ORDER BY t.rnk
			)
			FROM top_pairs t
			JOIN public.profiles pa  ON pa.id  = t.user_a
			JOIN public.profiles pb2 ON pb2.id = t.user_b
			LEFT JOIN dir_counts da  ON da.sender_id = t.user_a AND da.receiver_id = t.user_b
			LEFT JOIN dir_counts db  ON db.sender_id = t.user_b AND db.receiver_id = t.user_a
		),
		(
			SELECT jsonb_build_object(
				'rank', 1 + (
					SELECT count(*)
					FROM public.pair_bonds pb
					WHERE pb.curses > 0
					  AND (pb.curses > m.curses
					       OR (pb.curses = m.curses AND (pb.user_a, pb.user_b) < (m.user_a, m.user_b)))
				),
				'user_a', m.user_a,
				'user_b', m.user_b,
				'name_a', pa.username,
				'name_b', pb2.username,
				'curses', m.curses,
				'curses_a_to_b', COALESCE(da.cnt, 0),
				'curses_b_to_a', COALESCE(db.cnt, 0),
				'is_self', true
			)
			FROM mine_pair m
			JOIN public.profiles pa  ON pa.id  = m.user_a
			JOIN public.profiles pb2 ON pb2.id = m.user_b
			LEFT JOIN dir_counts da  ON da.sender_id = m.user_a AND da.receiver_id = m.user_b
			LEFT JOIN dir_counts db  ON db.sender_id = m.user_b AND db.receiver_id = m.user_a
		)
	INTO v_rows, v_you;

	RETURN jsonb_build_object(
		'ok', true,
		'enemies', COALESCE(v_rows, '[]'::jsonb),
		'you', v_you
	);
END;
$function$;
REVOKE ALL ON FUNCTION public.enemy_leaderboard(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enemy_leaderboard(int) TO authenticated;

-- ── 5. cron.job_run_details daily 14-day retention ────────────────────────────
DO $$
BEGIN
	PERFORM cron.unschedule(jobid)
	FROM cron.job
	WHERE jobname = 'prune-cron-job-run-details';

	PERFORM cron.schedule(
		'prune-cron-job-run-details',
		'17 3 * * *',
		$cron$DELETE FROM cron.job_run_details WHERE COALESCE(end_time, start_time) < now() - interval '14 days'$cron$
	);
EXCEPTION WHEN OTHERS THEN
	RAISE NOTICE 'pg_cron unavailable, skipping prune-cron-job-run-details schedule: %', SQLERRM;
END $$;

-- ── 6. analytics_overview(): collapse 112 daily subqueries + 14 profile scans ─
-- Intentionally granted to anon for analytics-dashboard/lib/data.js (aggregate
-- stats + public usernames only). Preserves exact JSON keys, types, day order,
-- and session TimeZone boundaries.
CREATE OR REPLACE FUNCTION public.analytics_overview()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
STABLE
AS $$
	WITH
	bounds AS (
		SELECT
			(current_date - 13)::timestamptz AS since_ts,
			(current_date + 1)::timestamptz  AS until_ts
	),
	real_profiles AS MATERIALIZED (
		SELECT
			id,
			username,
			last_active_date,
			expo_push_token,
			is_vip,
			tickles_earned,
			tickles_wasted_total,
			referrals_completed,
			happiness,
			alignment_score,
			hide_from_leaderboard,
			greatest(20, least(80,
				happiness
				- extract(epoch FROM (now() - coalesce(happiness_updated_at, now()))) / 3600.0 * 0.5
			)) AS live_happiness
		FROM profiles
		WHERE coalesce(is_test, false) = false
	),
	profile_stats AS (
		SELECT
			count(*) AS users,
			count(*) FILTER (WHERE last_active_date >= current_date) AS active_1d,
			count(*) FILTER (WHERE last_active_date >= current_date - 6) AS active_7d,
			count(*) FILTER (WHERE last_active_date >= current_date - 29) AS active_30d,
			count(*) FILTER (WHERE expo_push_token IS NOT NULL) AS push_enabled,
			count(*) FILTER (WHERE is_vip) AS vip,
			coalesce(sum(tickles_earned), 0) AS tickles_earned,
			coalesce(sum(tickles_wasted_total), 0) AS tickles_wasted,
			coalesce(sum(referrals_completed), 0) AS referrals_done,
			count(*) FILTER (WHERE happiness IS NOT NULL AND live_happiness < 34) AS hap_sad,
			count(*) FILTER (WHERE happiness IS NOT NULL AND live_happiness >= 34 AND live_happiness < 67) AS hap_neutral,
			count(*) FILTER (WHERE happiness IS NOT NULL AND live_happiness >= 67) AS hap_happy,
			round(coalesce(avg(live_happiness) FILTER (WHERE happiness IS NOT NULL), 0), 1) AS hap_avg,
			count(*) FILTER (WHERE alignment_score > 0) AS align_angel,
			count(*) FILTER (WHERE coalesce(alignment_score, 0) = 0) AS align_neutral,
			count(*) FILTER (WHERE alignment_score < 0) AS align_goblin
		FROM real_profiles
	),
	trade_totals AS (
		SELECT
			count(*) AS total,
			count(*) FILTER (WHERE status = 'open') AS open_cnt,
			count(*) FILTER (WHERE status = 'fulfilled') AS fulfilled_cnt
		FROM tickle_trades
	),
	days AS (
		SELECT (current_date - g) AS day
		FROM generate_series(0, 13) AS g
	),
	signups_by_day AS (
		SELECT u.created_at::date AS day, count(*) AS cnt
		FROM auth.users u, bounds b
		WHERE u.created_at >= b.since_ts AND u.created_at < b.until_ts
		GROUP BY 1
	),
	visits_by_day AS (
		SELECT v.created_at::date AS day, count(*) AS cnt, coalesce(sum(v.tickles), 0) AS tickles
		FROM barn_visits v, bounds b
		WHERE v.created_at >= b.since_ts AND v.created_at < b.until_ts
		GROUP BY 1
	),
	blessings_by_day AS (
		SELECT bl.sent_at::date AS day, count(*) AS cnt
		FROM blessings bl, bounds b
		WHERE bl.sent_at >= b.since_ts AND bl.sent_at < b.until_ts
		GROUP BY 1
	),
	curses_by_day AS (
		SELECT c.sent_at::date AS day, count(*) AS cnt
		FROM curses c, bounds b
		WHERE c.sent_at >= b.since_ts AND c.sent_at < b.until_ts
		GROUP BY 1
	),
	trades_by_day AS (
		SELECT t.created_at::date AS day, count(*) AS cnt
		FROM tickle_trades t, bounds b
		WHERE t.created_at >= b.since_ts AND t.created_at < b.until_ts
		GROUP BY 1
	),
	truffles_by_day AS (
		SELECT t.buried_at::date AS day, count(*) AS cnt
		FROM truffles t, bounds b
		WHERE t.buried_at >= b.since_ts AND t.buried_at < b.until_ts
		GROUP BY 1
	),
	digs_by_day AS (
		SELECT t.dug_at::date AS day, count(*) AS cnt
		FROM truffle_digs t, bounds b
		WHERE t.dug_at >= b.since_ts AND t.dug_at < b.until_ts
		GROUP BY 1
	),
	series AS (
		SELECT
			d.day,
			coalesce(s.cnt, 0) AS signups,
			coalesce(v.cnt, 0) AS visits,
			coalesce(v.tickles, 0) AS visit_tickles,
			coalesce(bl.cnt, 0) AS blessings,
			coalesce(c.cnt, 0) AS curses,
			coalesce(tr.cnt, 0) AS trades,
			coalesce(tf.cnt, 0) AS truffles_buried,
			coalesce(dg.cnt, 0) AS truffle_digs
		FROM days d
		LEFT JOIN signups_by_day s   ON s.day  = d.day
		LEFT JOIN visits_by_day v    ON v.day  = d.day
		LEFT JOIN blessings_by_day bl ON bl.day = d.day
		LEFT JOIN curses_by_day c    ON c.day  = d.day
		LEFT JOIN trades_by_day tr   ON tr.day = d.day
		LEFT JOIN truffles_by_day tf ON tf.day = d.day
		LEFT JOIN digs_by_day dg     ON dg.day = d.day
	)
	SELECT jsonb_build_object(
		'generated_at', now(),

		'totals', jsonb_build_object(
			'users',            ps.users,
			'active_1d',        ps.active_1d,
			'active_7d',        ps.active_7d,
			'active_30d',       ps.active_30d,
			'push_enabled',     ps.push_enabled,
			'vip',              ps.vip,
			'tickles_earned',   ps.tickles_earned,
			'tickles_wasted',   ps.tickles_wasted,
			'referrals_done',   ps.referrals_done,
			'barn_visits',      (SELECT count(*) FROM barn_visits),
			'blessings',        (SELECT count(*) FROM blessings),
			'curses',           (SELECT count(*) FROM curses),
			'trades',           tt.total,
			'trades_open',      tt.open_cnt,
			'trades_fulfilled', tt.fulfilled_cnt,
			'truffles_buried',  (SELECT count(*) FROM truffles),
			'truffle_digs',     (SELECT count(*) FROM truffle_digs),
			'friendships',      (SELECT count(*) FROM friendships WHERE status = 'accepted')
		),

		'series', (SELECT jsonb_agg(to_jsonb(series) ORDER BY series.day) FROM series),

		'happiness', jsonb_build_object(
			'sad',     ps.hap_sad,
			'neutral', ps.hap_neutral,
			'happy',   ps.hap_happy,
			'avg',     ps.hap_avg
		),

		'pigs', (
			SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
				SELECT
					coalesce(nullif(username, ''), '(no name)') AS username,
					round(live_happiness, 1) AS happiness,
					CASE WHEN live_happiness < 34 THEN 'sad'
					     WHEN live_happiness < 67 THEN 'neutral'
					     ELSE 'happy' END AS band
				FROM real_profiles
				WHERE happiness IS NOT NULL
				ORDER BY live_happiness DESC, username
			) t
		),

		'alignment', jsonb_build_object(
			'angel',   ps.align_angel,
			'neutral', ps.align_neutral,
			'goblin',  ps.align_goblin
		),

		'season', (
			SELECT jsonb_build_object(
				'players',       count(*),
				'avg_xp',        round(coalesce(avg(xp), 0)),
				'avg_tier',      round(coalesce(avg(floor(xp / 100.0)), 0), 1),
				'premium',       count(*) FILTER (WHERE premium_unlocked),
				'tier_complete', count(*) FILTER (WHERE xp >= 3000)
			)
			FROM user_season_progress
			WHERE user_id IN (SELECT id FROM real_profiles)
		),

		'top_tickles', (
			SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
				SELECT
					username,
					tickles_earned AS value,
					coalesce(alignment_score, 0) AS align,
					CASE WHEN alignment_score > 0 THEN 'angel'
					     WHEN alignment_score < 0 THEN 'goblin'
					     ELSE 'neutral' END AS band
				FROM real_profiles
				WHERE coalesce(hide_from_leaderboard, false) = false AND username IS NOT NULL
				ORDER BY tickles_earned DESC NULLS LAST
				LIMIT 10
			) t
		),

		'top_xp', (
			SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
				SELECT
					p.username,
					sp.xp AS value,
					coalesce(p.alignment_score, 0) AS align,
					CASE WHEN p.alignment_score > 0 THEN 'angel'
					     WHEN p.alignment_score < 0 THEN 'goblin'
					     ELSE 'neutral' END AS band
				FROM user_season_progress sp
				JOIN real_profiles p ON p.id = sp.user_id
				WHERE coalesce(p.hide_from_leaderboard, false) = false AND p.username IS NOT NULL
				ORDER BY sp.xp DESC NULLS LAST
				LIMIT 10
			) t
		),

		'saints', (
			SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
				SELECT username, alignment_score AS score
				FROM real_profiles
				WHERE alignment_score > 0 AND username IS NOT NULL
				ORDER BY alignment_score DESC
				LIMIT 10
			) t
		),

		'goblins', (
			SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
				SELECT username, alignment_score AS score
				FROM real_profiles
				WHERE alignment_score < 0 AND username IS NOT NULL
				ORDER BY alignment_score ASC
				LIMIT 10
			) t
		),

		'most_wasted', (
			SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
				SELECT
					username,
					tickles_wasted_total AS wasted,
					tickles_earned AS earned,
					round(tickles_wasted_total::numeric / nullif(tickles_wasted_total + tickles_earned, 0) * 100) AS pct
				FROM real_profiles
				WHERE username IS NOT NULL AND tickles_wasted_total > 0
				ORDER BY tickles_wasted_total DESC
				LIMIT 10
			) t
		),

		'waste_rate', (
			SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
				SELECT
					username,
					tickles_wasted_total AS wasted,
					tickles_earned AS earned,
					round(tickles_wasted_total::numeric / nullif(tickles_wasted_total + tickles_earned, 0) * 100) AS pct
				FROM real_profiles
				WHERE username IS NOT NULL
				  AND (tickles_wasted_total + tickles_earned) >= 50
				  AND tickles_wasted_total > 0
				ORDER BY pct DESC, tickles_wasted_total DESC
				LIMIT 10
			) t
		)
	)
	FROM profile_stats ps, trade_totals tt;
$$;
REVOKE ALL ON FUNCTION public.analytics_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.analytics_overview() TO anon, authenticated;

-- ── 7. Leaderboard partial composite indexes + Sounder discovery RPCs ─────────
-- Replace non-partial leaderboard indexes so we maintain 2 targeted partial
-- B-trees instead of 4 overlapping ones, matching hooks/useLeaderboard.ts's
-- exact PostgREST filter predicate.
DROP INDEX IF EXISTS public.profiles_tickles_earned_idx;
CREATE INDEX IF NOT EXISTS profiles_tickles_earned_idx
	ON public.profiles (tickles_earned DESC, id ASC)
	WHERE username IS NOT NULL AND username <> '' AND is_test = false AND hide_from_leaderboard = false;

DROP INDEX IF EXISTS public.profiles_season_tickles_earned_idx;
CREATE INDEX IF NOT EXISTS profiles_season_tickles_earned_idx
	ON public.profiles (season_tickles_earned DESC, id ASC)
	WHERE username IS NOT NULL AND username <> '' AND is_test = false AND hide_from_leaderboard = false;

-- Pattern-ops index for lower(username) LIKE 'prefix%' under non-C UTF-8 collation.
CREATE INDEX IF NOT EXISTS profiles_username_lower_pattern_idx
	ON public.profiles (lower(username) text_pattern_ops)
	WHERE username IS NOT NULL;

CREATE OR REPLACE FUNCTION public.find_joinable_crews()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
	SELECT COALESCE(jsonb_agg(
		jsonb_build_object(
			'id', j.id, 'name', j.name,
			'memberCount', j.member_count,
			'leaderName', j.leader_name
		) ORDER BY j.member_count DESC, j.created_at ASC), '[]'::jsonb)
	FROM (
		SELECT c.id, c.name, c.created_at,
		       mc.member_count,
		       p.username AS leader_name
		FROM public.crews c
		JOIN (
			SELECT m.crew_id, count(*)::bigint AS member_count
			FROM public.crew_members m
			GROUP BY m.crew_id
			HAVING count(*) BETWEEN 1 AND 7
		) mc ON mc.crew_id = c.id
		LEFT JOIN public.profiles p ON p.id = c.leader_id
		WHERE c.is_bot = false
		  AND c.id <> COALESCE(
		        (SELECT crew_id FROM public.crew_members WHERE user_id = auth.uid()),
		        '00000000-0000-0000-0000-000000000000'::uuid)
	) j;
$function$;
REVOKE ALL ON FUNCTION public.find_joinable_crews() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_joinable_crews() TO authenticated;

CREATE OR REPLACE FUNCTION public.sounder_invite_candidates(p_search text, p_limit int)
RETURNS TABLE (
	id             uuid,
	username       text,
	discriminator  text,
	truffles_dug   int,
	in_crew        boolean,
	crew_name      text,
	already_invited boolean
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
	caller_id        uuid := auth.uid();
	my_crew          uuid;
	q                text := btrim(COALESCE(p_search, ''));
	q_prefix         text;
	lim              int  := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
	blocked_ids      uuid[];
	pending_invitees uuid[];
BEGIN
	IF caller_id IS NULL THEN RETURN; END IF;
	SELECT c.id INTO my_crew FROM public.crews c
		WHERE c.leader_id = caller_id AND c.is_bot = false;
	IF my_crew IS NULL THEN RETURN; END IF;

	SELECT COALESCE(array_agg(DISTINCT other_id), ARRAY[]::uuid[])
	INTO blocked_ids
	FROM (
		SELECT b.blocked_id AS other_id FROM public.user_blocks b WHERE b.blocker_id = caller_id
		UNION ALL
		SELECT b.blocker_id AS other_id FROM public.user_blocks b WHERE b.blocked_id = caller_id
	) blk;

	SELECT COALESCE(array_agg(DISTINCT ci.invitee_id), ARRAY[]::uuid[])
	INTO pending_invitees
	FROM public.crew_invites ci
	WHERE ci.crew_id = my_crew AND ci.status = 'pending';

	IF q <> '' THEN
		-- Prefix-search branch: filter profiles via profiles_username_lower_pattern_idx
		-- first, then aggregate war_rootings ONLY for the matched user_ids via PK.
		q_prefix := replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
		RETURN QUERY
			WITH matched AS (
				SELECT p.id, p.username, p.discriminator, cm.crew_id, oc.name AS crew_name
				FROM public.profiles p
				LEFT JOIN public.crew_members cm ON cm.user_id = p.id
				LEFT JOIN public.crews oc ON oc.id = cm.crew_id AND oc.is_bot = false
				WHERE p.id <> caller_id
				  AND p.username IS NOT NULL
				  AND COALESCE(p.hide_from_leaderboard, false) = false
				  AND lower(p.username) LIKE q_prefix ESCAPE '\'
				  AND NOT (p.id = ANY(blocked_ids))
				  AND (cm.crew_id IS NULL OR cm.crew_id <> my_crew)
			),
			td AS (
				SELECT wr.user_id, COUNT(*)::int AS truffles_dug
				FROM public.war_rootings wr
				CROSS JOIN LATERAL unnest(wr.finds) AS dug(kind)
				WHERE wr.user_id IN (SELECT m.id FROM matched m)
				  AND wr.submitted_at IS NOT NULL
				  AND wr.finds && ARRAY['truffle_l', 'truffle_d']::text[]
				  AND dug.kind IN ('truffle_l', 'truffle_d')
				GROUP BY wr.user_id
			)
			SELECT m.id, m.username, m.discriminator,
				COALESCE(td.truffles_dug, 0) AS truffles_dug,
				(m.crew_id IS NOT NULL) AS in_crew,
				m.crew_name,
				(m.id = ANY(pending_invitees)) AS already_invited
			FROM matched m
			LEFT JOIN td ON td.user_id = m.id
			ORDER BY COALESCE(td.truffles_dug, 0) DESC, m.username, m.id
			LIMIT lim;
	ELSE
		-- Default picker open: preserve exact global all-time truffles_dug ranking
		-- while pre-filtering war_rootings rows before unnest and avoiding N+1
		-- block/invite checks.
		RETURN QUERY
			SELECT p.id, p.username, p.discriminator,
				COALESCE(td.truffles_dug, 0) AS truffles_dug,
				(cm.crew_id IS NOT NULL) AS in_crew,
				oc.name AS crew_name,
				(p.id = ANY(pending_invitees)) AS already_invited
			FROM public.profiles p
			LEFT JOIN (
				SELECT wr.user_id, COUNT(*)::int AS truffles_dug
				FROM public.war_rootings wr
				CROSS JOIN LATERAL unnest(wr.finds) AS dug(kind)
				WHERE wr.submitted_at IS NOT NULL
				  AND wr.finds && ARRAY['truffle_l', 'truffle_d']::text[]
				  AND dug.kind IN ('truffle_l', 'truffle_d')
				GROUP BY wr.user_id
			) td ON td.user_id = p.id
			LEFT JOIN public.crew_members cm ON cm.user_id = p.id
			LEFT JOIN public.crews oc ON oc.id = cm.crew_id AND oc.is_bot = false
			WHERE p.id <> caller_id
			  AND p.username IS NOT NULL
			  AND COALESCE(p.hide_from_leaderboard, false) = false
			  AND NOT (p.id = ANY(blocked_ids))
			  AND (cm.crew_id IS NULL OR cm.crew_id <> my_crew)
			ORDER BY COALESCE(td.truffles_dug, 0) DESC, p.username, p.id
			LIMIT lim;
	END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.sounder_invite_candidates(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sounder_invite_candidates(text, int) TO authenticated;
