-- Rosie's Farm. No player rows or rewards until the service handover.
-- The owner row serializes the two beds, their harvest, and all stock sinks.
CREATE TABLE public.season3_farms (
	user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
	revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
	seeds integer NOT NULL DEFAULT 1 CHECK (seeds >= 0),
	compost integer NOT NULL DEFAULT 1 CHECK (compost >= 0),
	clover integer NOT NULL DEFAULT 0 CHECK (clover >= 0),
	moonberry integer NOT NULL DEFAULT 0 CHECK (moonberry >= 0),
	harvests integer NOT NULL DEFAULT 0 CHECK (harvests >= 0),
	harvest_day date,
	harvests_today integer NOT NULL DEFAULT 0 CHECK (harvests_today >= 0),
	basket_at timestamptz NOT NULL DEFAULT now(),
	duckling boolean NOT NULL DEFAULT false,
	rabbit boolean NOT NULL DEFAULT false,
	glasshouse boolean NOT NULL DEFAULT false,
	mill boolean NOT NULL DEFAULT false,
	crates integer NOT NULL DEFAULT 0 CHECK (crates BETWEEN 0 AND 72),
	crate_day date,
	crates_today integer NOT NULL DEFAULT 0 CHECK (crates_today BETWEEN 0 AND 3),
	fair_day date,
	fair_entries integer NOT NULL DEFAULT 0 CHECK (fair_entries BETWEEN 0 AND 7),
	best_week integer NOT NULL DEFAULT 0 CHECK (best_week BETWEEN 0 AND 7),
	sharing boolean NOT NULL DEFAULT false,
	decoration text NOT NULL DEFAULT 'none' CHECK (decoration IN ('none','ribbon','bunting','jam'))
);
CREATE TABLE public.season3_beds (
	user_id uuid NOT NULL REFERENCES public.season3_farms(user_id) ON DELETE CASCADE,
	crop text NOT NULL CHECK (crop IN ('clover','moonberry')),
	planted_at timestamptz NOT NULL,
	ready_at timestamptz NOT NULL CHECK (ready_at >= planted_at),
	composted boolean NOT NULL,
	PRIMARY KEY (user_id, crop)
);
-- Independent of player deletion. A crate already delivered stays in the valley.
CREATE TABLE public.season3_valley (
	singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
	crates integer NOT NULL DEFAULT 0 CHECK (crates BETWEEN 0 AND 72)
);
INSERT INTO public.season3_valley DEFAULT VALUES;
ALTER TABLE public.season3_farms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season3_beds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season3_valley ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.season3_farms, public.season3_beds, public.season3_valley
	FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._farm_live()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
	SELECT public._season3_flipped() AND EXISTS (
		SELECT FROM public.seasons
		WHERE id = 'snout_season_3' AND starts_at <= now() AND ends_at > now()
	);
$$;
REVOKE ALL ON FUNCTION public._farm_live() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._farm_basket(f public.season3_farms)
RETURNS integer LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
	SELECT greatest(0, least(CASE WHEN f.mill THEN 6 ELSE 3 END,
		floor(extract(epoch FROM (now() - f.basket_at)) / 14400)::int));
$$;
REVOKE ALL ON FUNCTION public._farm_basket(public.season3_farms) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._farm_heirlooms(f public.season3_farms, p_total integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
	SELECT jsonb_build_object(
		'ribbon', f.best_week > 0,
		'bunting', f.crates > 0 AND p_total >= 12,
		'jam', EXISTS (
			SELECT FROM public.user_tier_claims c JOIN public.season_tiers t USING (season_id,tier,track)
			WHERE c.user_id = f.user_id AND c.season_id = 'snout_season_3'
				AND t.reward_type = 'habitat' AND t.reward_value->>'item_id' = 'strawberry_jam_jar'
		)
	);
$$;
REVOKE ALL ON FUNCTION public._farm_heirlooms(public.season3_farms, integer) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._farm_snapshot(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
	WITH clock AS (SELECT (now() AT TIME ZONE 'UTC')::date AS today)
	SELECT jsonb_build_object(
		'season_id', 'snout_season_3', 'server_now', now(), 'revision', f.revision,
		'stock', jsonb_build_object('seeds', f.seeds, 'compost', f.compost, 'clover', f.clover, 'moonberry', f.moonberry),
		'harvests', f.harvests,
		'harvests_today', CASE WHEN f.harvest_day = today THEN f.harvests_today ELSE 0 END,
		'beds', COALESCE((
			SELECT jsonb_object_agg(b.crop, jsonb_build_object(
				'planted_at', b.planted_at, 'ready_at', b.ready_at, 'composted', b.composted
			)) FROM public.season3_beds b WHERE b.user_id = f.user_id
		), '{}'::jsonb),
		'improvements', jsonb_build_object('duckling', f.duckling, 'rabbit', f.rabbit, 'glasshouse', f.glasshouse, 'mill', f.mill),
		'basket_at', f.basket_at, 'basket', public._farm_basket(f),
		'valley', jsonb_build_object('total', v.crates, 'mine', f.crates,
			'today', CASE WHEN f.crate_day = today THEN f.crates_today ELSE 0 END),
		'fair', jsonb_build_object('today', COALESCE(f.fair_day = today, false), 'best', f.best_week,
			'entries', CASE WHEN date_trunc('week', f.fair_day::timestamp) = date_trunc('week', today::timestamp)
				THEN f.fair_entries ELSE 0 END),
		'sharing', f.sharing, 'decoration', f.decoration, 'heirlooms', public._farm_heirlooms(f, v.crates)
	)
	FROM public.season3_farms f CROSS JOIN public.season3_valley v CROSS JOIN clock
	WHERE f.user_id = p_user;
$$;
REVOKE ALL ON FUNCTION public._farm_snapshot(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.farm_state()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	pig uuid := auth.uid();
BEGIN
	IF pig IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','unauthenticated'); END IF;
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('season3_flip', 0));
	IF NOT public._farm_live() THEN RETURN jsonb_build_object('ok',false,'reason','inactive'); END IF;
	IF NOT EXISTS (SELECT FROM public.profiles WHERE id = pig) THEN
		RETURN jsonb_build_object('ok',false,'reason','missing_profile');
	END IF;
	INSERT INTO public.season3_farms (user_id) VALUES (pig) ON CONFLICT DO NOTHING;
	IF FOUND THEN
		-- A guaranteed first harvest, including for a pig with zero tickles.
		INSERT INTO public.season3_beds VALUES (pig,'clover',now() - interval '4 hours',now(),false);
	END IF;
	RETURN jsonb_build_object('ok',true,'farm',public._farm_snapshot(pig));
END;
$$;
REVOKE ALL ON FUNCTION public.farm_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.farm_state() TO authenticated;

-- Private action handlers receive a row locked by farm_action. A refusal
-- always precedes the first write. Any error rolls back the entire request.
CREATE FUNCTION public._farm_crop(f public.season3_farms, intent text, args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	kind text := args->>'crop';
	lunch boolean := kind = 'clover';
	boost boolean := COALESCE(args->'compost' = 'true'::jsonb,false);
	b public.season3_beds%ROWTYPE;
	duration interval;
	today date := (now() AT TIME ZONE 'UTC')::date;
	already integer := CASE WHEN f.harvest_day = today THEN f.harvests_today ELSE 0 END;
	earned integer := CASE WHEN already < 6 THEN 3 ELSE 0 END;
	perfect boolean;
	amount integer;
BEGIN
	IF kind IS NULL OR kind NOT IN ('clover','moonberry') THEN
		RETURN jsonb_build_object('reason','invalid_crop');
	END IF;
	IF NOT lunch AND f.harvests = 0 THEN RETURN jsonb_build_object('reason','locked'); END IF;
	SELECT * INTO b FROM public.season3_beds WHERE user_id = f.user_id AND crop = kind;
	IF intent = 'plant' THEN
		IF FOUND THEN RETURN jsonb_build_object('reason','occupied'); END IF;
		IF args ? 'compost' AND jsonb_typeof(args->'compost') <> 'boolean' THEN
			RETURN jsonb_build_object('reason','invalid_args');
		END IF;
		IF lunch AND f.seeds = 0 THEN RETURN jsonb_build_object('reason','no_seed'); END IF;
		IF boost AND f.compost = 0 THEN RETURN jsonb_build_object('reason','no_compost'); END IF;
		duration := make_interval(mins => (CASE WHEN lunch THEN 240 ELSE 480 END)
			- 120 * boost::int - 30 * f.glasshouse::int);
		UPDATE public.season3_farms SET seeds = seeds - lunch::int, compost = compost - boost::int
		WHERE user_id = f.user_id;
		INSERT INTO public.season3_beds (user_id,crop,planted_at,ready_at,composted)
		VALUES (f.user_id,kind,now(),now() + duration,boost);
		RETURN jsonb_build_object('crop',kind,'ready_at',now() + duration);
	END IF;

	IF NOT FOUND THEN RETURN jsonb_build_object('reason','empty'); END IF;
	IF b.ready_at > now() THEN RETURN jsonb_build_object('reason','growing'); END IF;
	perfect := COALESCE(args->'beats' = CASE WHEN lunch THEN '["left","right","up"]'::jsonb
		ELSE '["down","left","right","up"]'::jsonb END,false);
	amount := (CASE WHEN lunch THEN 3 + f.rabbit::int ELSE 5 END) + b.composted::int + perfect::int;
	DELETE FROM public.season3_beds WHERE user_id = f.user_id AND crop = kind;
	UPDATE public.season3_farms SET
		seeds = seeds + lunch::int, clover = clover + CASE WHEN lunch THEN amount ELSE 0 END,
		moonberry = moonberry + CASE WHEN lunch THEN 0 ELSE amount END,
		harvests = harvests + 1, harvest_day = today, harvests_today = already + 1
	WHERE user_id = f.user_id;
	IF earned > 0 THEN PERFORM public.grant_season_xp(f.user_id,earned); END IF;
	RETURN jsonb_build_object('crop',kind,'amount',amount,'bonus',perfect,'xp',earned);
END;
$$;
REVOKE ALL ON FUNCTION public._farm_crop(public.season3_farms,text,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._farm_improve(f public.season3_farms, item text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	price record;
BEGIN
	SELECT * INTO price FROM (VALUES
		('duckling',6,0,f.duckling), ('rabbit',0,8,f.rabbit),
		('glasshouse',10,5,f.glasshouse), ('mill',15,10,f.mill)
	) AS offers(id,lunches,berries,owned) WHERE id = item;
	IF NOT FOUND THEN RETURN jsonb_build_object('reason','invalid_item'); END IF;
	IF price.owned THEN RETURN jsonb_build_object('reason','owned'); END IF;
	IF f.clover < price.lunches OR f.moonberry < price.berries THEN
		RETURN jsonb_build_object('reason','short_stock');
	END IF;
	UPDATE public.season3_farms SET
		clover = clover - price.lunches, moonberry = moonberry - price.berries,
		duckling = duckling OR item = 'duckling', rabbit = rabbit OR item = 'rabbit',
		glasshouse = glasshouse OR item = 'glasshouse', mill = mill OR item = 'mill'
	WHERE user_id = f.user_id;
	RETURN jsonb_build_object('item',item);
END;
$$;
REVOKE ALL ON FUNCTION public._farm_improve(public.season3_farms,text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._farm_valley(f public.season3_farms, intent text, args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	kind text := args->>'crop';
	item text := args->>'item';
	today date := (now() AT TIME ZONE 'UTC')::date;
	given integer := CASE WHEN f.crate_day = today THEN f.crates_today ELSE 0 END;
	entries integer;
	total integer;
BEGIN
	IF intent = 'enter' THEN
		IF f.fair_day = today THEN RETURN jsonb_build_object('reason','entered'); END IF;
		IF f.clover < 2 OR f.moonberry < 1 THEN RETURN jsonb_build_object('reason','short_stock'); END IF;
		entries := CASE WHEN date_trunc('week', f.fair_day::timestamp) = date_trunc('week', today::timestamp)
			THEN f.fair_entries + 1 ELSE 1 END;
		UPDATE public.season3_farms SET clover = clover - 2, moonberry = moonberry - 1,
			fair_day = today, fair_entries = entries, best_week = greatest(best_week,entries)
		WHERE user_id = f.user_id;
		PERFORM public.grant_season_xp(f.user_id,5);
		RETURN jsonb_build_object('entries',entries,'xp',5);
	ELSIF intent = 'decorate' THEN
		SELECT crates INTO total FROM public.season3_valley WHERE singleton;
		IF item IS NULL OR (item <> 'none' AND
			(public._farm_heirlooms(f,total)->item) IS DISTINCT FROM 'true'::jsonb)
		THEN RETURN jsonb_build_object('reason','locked'); END IF;
		UPDATE public.season3_farms SET decoration = item WHERE user_id = f.user_id;
		RETURN jsonb_build_object('item',item);
	END IF;

	IF kind IS NULL OR kind NOT IN ('clover','moonberry') THEN RETURN jsonb_build_object('reason','invalid_crop'); END IF;
	IF given >= 3 THEN RETURN jsonb_build_object('reason','daily_limit'); END IF;
	IF (CASE WHEN kind = 'clover' THEN f.clover ELSE f.moonberry END) < 3 THEN
		RETURN jsonb_build_object('reason','short_stock');
	END IF;
	-- The conditional update locks the one remaining crate across players.
	-- A losing request returns before the debit and never consumes a daily slot.
	UPDATE public.season3_valley SET crates = crates + 1
	WHERE singleton AND crates < 72 RETURNING crates INTO total;
	IF NOT FOUND THEN RETURN jsonb_build_object('reason','complete'); END IF;
	UPDATE public.season3_farms SET
		clover = clover - CASE WHEN kind = 'clover' THEN 3 ELSE 0 END,
		moonberry = moonberry - CASE WHEN kind = 'moonberry' THEN 3 ELSE 0 END,
		crate_day = today, crates = crates + 1, crates_today = given + 1
	WHERE user_id = f.user_id;
	RETURN jsonb_build_object('total',total,'crop',kind);
END;
$$;
REVOKE ALL ON FUNCTION public._farm_valley(public.season3_farms,text,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.farm_action(p_action text, p_revision bigint, p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	pig uuid := auth.uid();
	f public.season3_farms%ROWTYPE;
	result jsonb;
BEGIN
	IF pig IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','unauthenticated'); END IF;
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('season3_flip',0));
	IF NOT public._farm_live() THEN RETURN jsonb_build_object('ok',false,'reason','inactive'); END IF;
	IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' OR octet_length(p_args::text) > 512 THEN
		RETURN jsonb_build_object('ok',false,'reason','invalid_args');
	END IF;
	SELECT * INTO f FROM public.season3_farms WHERE user_id = pig FOR UPDATE;
	IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','missing_farm'); END IF;
	IF p_revision IS DISTINCT FROM f.revision THEN
		result := jsonb_build_object('reason','stale');
	ELSIF p_action IN ('plant','harvest') THEN
		result := public._farm_crop(f,p_action,p_args);
	ELSIF p_action = 'improve' THEN
		result := public._farm_improve(f,p_args->>'item');
	ELSIF p_action = 'collect' THEN
		IF public._farm_basket(f) = 0 THEN
			result := jsonb_build_object('reason','basket_empty');
		ELSE
			UPDATE public.season3_farms SET basket_at = now(),
				compost = compost + public._farm_basket(f) + f.duckling::int
			WHERE user_id = pig;
			result := jsonb_build_object('amount',public._farm_basket(f) + f.duckling::int);
		END IF;
	ELSIF p_action = 'share' THEN
		IF jsonb_typeof(p_args->'enabled') IS DISTINCT FROM 'boolean' THEN
			result := jsonb_build_object('reason','invalid_args');
		ELSE
			UPDATE public.season3_farms SET sharing = (p_args->>'enabled')::boolean WHERE user_id = pig;
			result := jsonb_build_object('sharing',p_args->'enabled');
		END IF;
	ELSIF p_action IN ('contribute','enter','decorate') THEN
		result := public._farm_valley(f,p_action,p_args);
	ELSE
		result := jsonb_build_object('reason','invalid_action');
	END IF;
	IF result ? 'reason' THEN
		RETURN result || jsonb_build_object('ok',false,'farm',public._farm_snapshot(pig));
	END IF;
	UPDATE public.season3_farms SET revision = revision + 1 WHERE user_id = pig;
	RETURN jsonb_build_object('ok',true,'farm',public._farm_snapshot(pig),'receipt',result);
END;
$$;
REVOKE ALL ON FUNCTION public.farm_action(text,bigint,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.farm_action(text,bigint,jsonb) TO authenticated;

-- Keep the 20260829000000 manual-streak wrapper's success test. The sponsored
-- update_home_tickle path already calls it. Neither prizes nor automatic
-- tickles enter here. The sponsored path already locks user_items.
-- Both tickle paths lock the bank, then the farm, then season progress.
CREATE OR REPLACE FUNCTION public.update_profile_and_item_count(uid uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	result jsonb;
	farming boolean := false;
	new_revision bigint;
BEGIN
	IF auth.uid() IS NULL OR auth.uid() <> uid THEN
		RETURN jsonb_build_object('ok',false,'reason','not_owner');
	END IF;
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('season3_flip',0));
	IF public._farm_live() THEN
		PERFORM 1 FROM public.user_items WHERE user_id = uid FOR UPDATE;
		PERFORM 1 FROM public.season3_farms WHERE user_id = uid FOR UPDATE;
		farming := FOUND;
	END IF;
	result := public._update_profile_and_item_count_before_streak(uid);
	IF result ? 'global_counter' THEN
		result := result || public._apply_manual_streak_bump(uid);
		IF farming THEN
			UPDATE public.season3_beds
			SET ready_at = greatest(now(),ready_at - interval '10 minutes')
			WHERE user_id = uid AND planted_at <= now() AND ready_at > now();
			IF FOUND THEN
				UPDATE public.season3_farms SET revision = revision + 1
				WHERE user_id = uid RETURNING revision INTO new_revision;
				result := result || jsonb_build_object('farm_revision',new_revision);
			END IF;
		END IF;
	END IF;
	RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.update_profile_and_item_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_profile_and_item_count(uuid) TO authenticated;

-- Re-evaluate the same consent and friendship rules on every read. Neither
-- the existence of a farm nor the reason for a refusal is public.
CREATE FUNCTION public._farm_hosts(p_visitor uuid)
RETURNS TABLE (id uuid, name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
	WITH friends AS (
		SELECT receiver_id AS host FROM public.friendships
		WHERE requester_id = p_visitor AND status = 'accepted'
		UNION
		SELECT requester_id FROM public.friendships
		WHERE receiver_id = p_visitor AND status = 'accepted'
	)
	SELECT p.id, COALESCE(NULLIF(p.username,''),'A neighbor')::text
	FROM friends a JOIN public.season3_farms f ON f.user_id = a.host
	JOIN public.profiles p ON p.id = a.host
	WHERE f.sharing AND a.host <> p_visitor AND NOT public.are_blocked(p_visitor,a.host);
$$;
REVOKE ALL ON FUNCTION public._farm_hosts(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.farm_neighbors()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	pig uuid := auth.uid();
	list jsonb;
BEGIN
	IF pig IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','unauthenticated'); END IF;
	IF NOT public._farm_live() THEN RETURN jsonb_build_object('ok',false,'reason','inactive'); END IF;
	SELECT COALESCE(jsonb_agg(to_jsonb(h) ORDER BY h.name,h.id),'[]'::jsonb) INTO list
	FROM public._farm_hosts(pig) h;
	RETURN jsonb_build_object('ok',true,'neighbors',list);
END;
$$;
REVOKE ALL ON FUNCTION public.farm_neighbors() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.farm_neighbors() TO authenticated;

CREATE FUNCTION public.farm_visit(p_host uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
	pig uuid := auth.uid();
	scene jsonb;
BEGIN
	IF pig IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','unauthenticated'); END IF;
	IF NOT public._farm_live() THEN RETURN jsonb_build_object('ok',false,'reason','inactive'); END IF;
	SELECT jsonb_build_object(
		'name',h.name,
		'beds',(SELECT jsonb_object_agg(k.kind, CASE
			WHEN b.crop IS NULL AND k.kind = 'moonberry' AND f.harvests = 0 THEN 'locked'
			WHEN b.crop IS NULL THEN 'empty'
			WHEN b.ready_at <= now() THEN 'ready' ELSE 'growing' END)
			FROM (VALUES ('clover'),('moonberry')) k(kind)
			LEFT JOIN public.season3_beds b ON b.user_id = h.id AND b.crop = k.kind),
		'improvements',jsonb_build_object('duckling',f.duckling,'rabbit',f.rabbit,
			'glasshouse',f.glasshouse,'mill',f.mill),
		'decoration',f.decoration,
		'ribbon', CASE WHEN f.best_week >= 5 THEN 'gold' WHEN f.best_week >= 3 THEN 'silver'
			WHEN f.best_week > 0 THEN 'blue' ELSE 'none' END
	) INTO scene
	FROM public._farm_hosts(pig) h JOIN public.season3_farms f ON f.user_id = h.id WHERE h.id = p_host;
	IF scene IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','unavailable'); END IF;
	RETURN jsonb_build_object('ok',true,'visit',scene);
END;
$$;
REVOKE ALL ON FUNCTION public.farm_visit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.farm_visit(uuid) TO authenticated;
