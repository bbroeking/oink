-- One short visit a day. No tickles, swipe bonuses, friends or paid items.
-- Shift only the clock between visits. Every good and reward comes from an RPC.
BEGIN;

CREATE FUNCTION pg_temp.farm_step(snapshot jsonb, intent text, args jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
	reply jsonb := public.farm_action(intent, (snapshot->>'revision')::bigint, args);
BEGIN
	IF reply->>'ok' IS DISTINCT FROM 'true'
		OR (reply#>>'{farm,revision}')::bigint IS DISTINCT FROM (snapshot->>'revision')::bigint + 1
	THEN RAISE EXCEPTION 'calendar: % % failed: %',intent,args,reply; END IF;
	RETURN reply->'farm';
END;
$$;

DO $calendar$
DECLARE
	pig uuid := '00000000-0000-0000-0000-0000000d4001';
	today date := (now() AT TIME ZONE 'UTC')::date;
	-- Keep this fixture independent of the host weekday, including on Mondays.
	same_week date := today + CASE WHEN extract(isodow FROM today) = 1 THEN 1 ELSE -1 END;
	state jsonb;
	meal text;
	guest text;
	kind text;
	project record;
	build_days integer[] := '{}';
	crate_days integer[] := '{}';
	notes integer;
	rejected jsonb;
BEGIN
	UPDATE public.seasons SET starts_at = now() - interval '28 days', ends_at = now() + interval '14 days'
	WHERE id = 'snout_season_2';
	UPDATE public.seasons SET starts_at = now() - interval '80 days', ends_at = now() - interval '30 days'
	WHERE id NOT IN ('snout_season_2','snout_season_3');
	PERFORM public.flip_season_3();
	INSERT INTO auth.users (id) VALUES (pig);
	INSERT INTO public.profiles (id,username) VALUES (pig,'Cloverleaf');
	INSERT INTO public.user_items (user_id,item_count,last_increment) VALUES (pig,0,now());
	PERFORM set_config('smoke.uid',pig::text,true);

	FOR day_no IN 1..56 LOOP
		IF day_no >= 55 THEN
			-- One partial day after midnight, then the exact midnight boundary.
			UPDATE public.seasons SET ends_at = ((today + 1)::timestamp AT TIME ZONE 'UTC')
				+ CASE WHEN day_no = 55 THEN interval '1 hour' ELSE interval '0' END
			WHERE id = 'snout_season_3';
		END IF;
		IF day_no > 1 THEN
			UPDATE public.season3_beds SET planted_at = planted_at - interval '24 hours',
				ready_at = ready_at - interval '24 hours' WHERE user_id = pig;
			UPDATE public.season3_farms SET basket_at = basket_at - interval '24 hours',
				harvest_day = today - 1, crate_day = today - 1,
				fair_day = CASE WHEN (day_no - 1) % 7 = 0 THEN today - 7 ELSE same_week END
			WHERE user_id = pig;
		END IF;
		state := public.farm_state()->'farm';
		IF day_no > 1 THEN state := pg_temp.farm_step(state,'collect'); END IF;
		state := pg_temp.farm_step(state,'harvest','{"crop":"clover"}');
		IF day_no > 1 THEN state := pg_temp.farm_step(state,'harvest','{"crop":"moonberry"}'); END IF;

		meal := state#>>'{guestbook,plan}';
		guest := state#>>ARRAY['guestbook','offers',meal];
		IF day_no = 56 THEN
			state := pg_temp.farm_step(state,'plan',jsonb_build_object('guest',guest));
		END IF;
		state := pg_temp.farm_step(state,'enter',jsonb_build_object('guest',guest));
		IF day_no = 55 AND (state#>>'{guestbook,reopens_at}')::timestamptz
			IS DISTINCT FROM ((today + 1)::timestamp AT TIME ZONE 'UTC')
		THEN RAISE EXCEPTION 'calendar: lost the partial last day'; END IF;
		IF day_no = 56 THEN
			IF state#>'{guestbook,reopens_at}' IS DISTINCT FROM 'null'::jsonb
				OR (state->>'season_ends_at')::timestamptz IS DISTINCT FROM ((today + 1)::timestamp AT TIME ZONE 'UTC')
			THEN RAISE EXCEPTION 'calendar: promised a picnic at or after close'; END IF;
			rejected := public.farm_action('plan',(state->>'revision')::bigint,
				jsonb_build_object('guest',state#>>'{guestbook,offers,clover}'));
			IF rejected->>'reason' IS DISTINCT FROM 'fair_finished' OR rejected->'farm' IS DISTINCT FROM state
			THEN RAISE EXCEPTION 'calendar: accepted another plan after the final picnic'; END IF;
		END IF;
		SELECT sum(least(value::integer,5)) INTO notes FROM jsonb_each_text(state#>'{guestbook,visits}');
		IF notes IS DISTINCT FROM least(day_no,45)
			OR (state#>>'{fair,entries}')::integer IS DISTINCT FROM (day_no - 1) % 7 + 1
			OR (SELECT xp FROM public.user_season_progress WHERE user_id = pig AND season_id = 'snout_season_3')
				IS DISTINCT FROM 8 + (day_no - 1) * 11
		THEN RAISE EXCEPTION 'calendar: wrong story, weekly card or XP on day %: %',day_no,state; END IF;

		-- Save for upgrades in the order the farm book presents them.
		FOR project IN SELECT * FROM (VALUES
			('duckling',6,0), ('rabbit',0,8), ('glasshouse',10,5), ('mill',15,10)
		) AS costs(item,lunches,berries) LOOP
			CONTINUE WHEN (state#>>ARRAY['improvements',project.item])::boolean;
			EXIT WHEN (state#>>'{stock,clover}')::integer < project.lunches
				OR (state#>>'{stock,moonberry}')::integer < project.berries;
			state := pg_temp.farm_step(state,'improve',jsonb_build_object('item',project.item));
			build_days := array_append(build_days,day_no);
		END LOOP;
		-- Donate surplus from the larger pile, respecting the daily cap.
		WHILE (state#>>'{improvements,mill}')::boolean AND (state#>>'{valley,total}')::integer < 72
			AND (state#>>'{valley,today}')::integer < 3 LOOP
			kind := CASE WHEN (state#>>'{stock,clover}')::integer >= (state#>>'{stock,moonberry}')::integer
				THEN 'clover' ELSE 'moonberry' END;
			EXIT WHEN (state#>>ARRAY['stock',kind])::integer < 3;
			state := pg_temp.farm_step(state,'contribute',jsonb_build_object('crop',kind));
			IF (state#>>'{valley,total}')::integer IN (12,36,72) THEN
				crate_days := array_append(crate_days,day_no);
			END IF;
		END LOOP;
		IF day_no < 56 THEN
			-- Use the single starter Compost on Luna's tart.
			state := pg_temp.farm_step(state,'plant','{"crop":"moonberry","compost":true}');
			state := pg_temp.farm_step(state,'plant',jsonb_build_object('crop','clover','compost',day_no > 1));
		END IF;
	END LOOP;

	IF build_days IS DISTINCT FROM ARRAY[4,4,7,11] OR crate_days IS DISTINCT FROM ARRAY[15,24,39]
		OR state->>'harvests' IS DISTINCT FROM '111' OR state#>>'{valley,mine}' IS DISTINCT FROM '72'
		OR state#>>'{stock,clover}' IS DISTINCT FROM '60' OR state#>>'{stock,moonberry}' IS DISTINCT FROM '68'
		OR state#>>'{fair,best}' IS DISTINCT FROM '7' OR public.tickle_balance(pig) IS DISTINCT FROM 0
		OR (SELECT count(*) FROM public.user_titles WHERE user_id = pig AND title_id IN
			('fair_host','friend_of_the_valley','keeper_of_the_guestbook')) <> 3
	THEN RAISE EXCEPTION 'calendar: upgrades %, projects %, final farm %',build_days,crate_days,state; END IF;
	RAISE NOTICE 'chk farm calendar: 56 visits, 111 harvests, 45 notes, 613 XP, upgrades %, projects %',build_days,crate_days;
END;
$calendar$;
ROLLBACK;
