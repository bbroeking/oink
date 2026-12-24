-- Run against the real season/clock/claim chain. Fixtures never escape this transaction.
BEGIN;
DO $farm$
DECLARE
	pig uuid := '00000000-0000-0000-0000-0000000d1001';
	friend_id uuid := '00000000-0000-0000-0000-0000000d1002';
	state jsonb;
BEGIN
	INSERT INTO auth.users (id) VALUES (pig), (friend_id);
	INSERT INTO public.profiles (id,username) VALUES (pig,'Sprout'), (friend_id,'Pip');
	PERFORM set_config('smoke.uid', pig::text, true);
	state := public.farm_state();
	IF state->>'reason' IS DISTINCT FROM 'inactive' OR EXISTS (SELECT FROM public.season3_farms)
	THEN RAISE EXCEPTION 'dark farm created a player: %', state; END IF;

	IF has_function_privilege('anon','public.farm_state()','EXECUTE')
		OR has_function_privilege('anon','public.farm_action(text,bigint,jsonb)','EXECUTE')
		OR has_function_privilege('anon','public.farm_visit(uuid)','EXECUTE')
		OR has_function_privilege('anon','public.farm_neighbors()','EXECUTE')
		OR has_function_privilege('authenticated','public._farm_hosts(uuid)','EXECUTE')
		OR NOT has_function_privilege('authenticated','public.farm_action(text,bigint,jsonb)','EXECUTE')
		OR has_function_privilege('authenticated','public._farm_snapshot(uuid)','EXECUTE')
		OR has_table_privilege('authenticated','public.season3_farms','SELECT,UPDATE')
		OR has_table_privilege('anon','public.season3_beds','INSERT')
		OR has_table_privilege('authenticated','public.season3_valley','UPDATE')
		OR has_function_privilege('anon','public.my_drives()','EXECUTE')
		OR has_function_privilege('anon','public.daily_shop()','EXECUTE')
		OR has_function_privilege('anon','public.buy_hat(text)','EXECUTE')
	THEN RAISE EXCEPTION 'unexpected player privileges'; END IF;

	UPDATE public.seasons SET starts_at = now() - interval '28 days', ends_at = now() + interval '14 days'
	WHERE id = 'snout_season_2';
	UPDATE public.seasons SET starts_at = now() - interval '80 days', ends_at = now() - interval '30 days'
	WHERE id NOT IN ('snout_season_2','snout_season_3');
	PERFORM public.flip_season_3();
	state := public.farm_state()->'farm';
	IF state->>'season_id' IS DISTINCT FROM 'snout_season_3' OR state->>'revision' IS DISTINCT FROM '0'
		OR (state#>>'{beds,clover,ready_at}')::timestamptz IS DISTINCT FROM now()
		OR state->'stock' IS DISTINCT FROM '{"seeds":1,"clover":0,"moonberry":0,"compost":1}'::jsonb
		OR state IS DISTINCT FROM (public.farm_state()->'farm') OR (state->>'sharing')::boolean
	THEN RAISE EXCEPTION 'starter bed must be ripe and repeat-safe: %',state; END IF;
	RAISE NOTICE 'chk farm: dark read, direct privileges, repeat-safe starter and opt-out';

	IF public.farm_action('plant',0,'{"crop":"moonberry"}')->>'reason' IS DISTINCT FROM 'locked'
		OR public.farm_action('plant',0,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'occupied'
		OR public.farm_action('harvest',0,'{"crop":"banana"}')->>'reason' IS DISTINCT FROM 'invalid_crop'
	THEN RAISE EXCEPTION 'invalid planting accepted'; END IF;
	state := public.farm_action('harvest',0,'{"crop":"clover","beats":["left","right","up"],"amount":1000}');
	IF state#>>'{receipt,amount}' IS DISTINCT FROM '4' OR state#>>'{receipt,xp}' IS DISTINCT FROM '3'
		OR state#>>'{farm,stock,seeds}' IS DISTINCT FROM '2'
		OR state#>>'{farm,stock,clover}' IS DISTINCT FROM '4'
		OR state#>>'{farm,harvests}' IS DISTINCT FROM '1'
		OR public.farm_action('harvest',0,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'stale'
		OR public.farm_action('harvest',1,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'empty'
	THEN RAISE EXCEPTION 'starter payout/replay mismatch: %', state; END IF;
	state := public.farm_action('plant',1,'{"crop":"clover","compost":true}');
	IF (state#>>'{farm,beds,clover,ready_at}')::timestamptz IS DISTINCT FROM now() + interval '2 hours'
		OR state#>>'{farm,stock,compost}' IS DISTINCT FROM '0'
		OR state#>>'{farm,stock,seeds}' IS DISTINCT FROM '1'
		OR public.farm_action('plant',2,'{"crop":"moonberry","compost":true}')->>'reason' IS DISTINCT FROM 'no_compost'
		OR public.farm_action('harvest',2,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'growing'
	THEN RAISE EXCEPTION 'compost or premature harvest: %',state; END IF;
	state := public.farm_action('plant',2,'{"crop":"moonberry"}');
	IF (state#>>'{farm,beds,moonberry,ready_at}')::timestamptz IS DISTINCT FROM now() + interval '8 hours'
		OR state#>>'{farm,stock,seeds}' IS DISTINCT FROM '1'
	THEN RAISE EXCEPTION 'moonberry should use roots: %',state; END IF;
	RAISE NOTICE 'chk farm: plant, harvest, correct rhythm, compost, limits and replay';

	-- A failed manual tickle cannot advance a crop. A successful one advances
	-- BOTH growing beds by exactly one ten-minute step regardless of bonuses.
	INSERT INTO public.user_items (user_id,item_count,last_increment) VALUES (pig,0,now())
	ON CONFLICT (user_id) DO UPDATE SET item_count = 0, last_increment = now(), regen_progress = 0;
	PERFORM public.update_profile_and_item_count(pig);
	IF (public.farm_state()#>>'{farm,revision}') IS DISTINCT FROM '3'
		OR public.update_profile_and_item_count(friend_id)->>'reason' IS DISTINCT FROM 'not_owner'
	THEN RAISE EXCEPTION 'failed/foreign tap changed a crop'; END IF;
	UPDATE public.user_items SET item_count = 2 WHERE user_id = pig;
	state := public.update_profile_and_item_count(pig);
	IF state->>'balance' IS DISTINCT FROM '1' OR state->>'current_streak' IS DISTINCT FROM '1'
		OR state->>'farm_revision' IS DISTINCT FROM '4'
	THEN RAISE EXCEPTION 'home tickle must keep its old contract and advance the farm: %',state; END IF;
	state := public.farm_state()->'farm';
	IF (state#>>'{beds,clover,ready_at}')::timestamptz IS DISTINCT FROM now() + interval '110 minutes'
		OR (state#>>'{beds,moonberry,ready_at}')::timestamptz IS DISTINCT FROM now() + interval '470 minutes'
	THEN RAISE EXCEPTION 'tickle growth mismatch: %',state; END IF;
	UPDATE public.season3_beds SET ready_at = now() + interval '1 minute' WHERE user_id = pig;
	PERFORM public.update_profile_and_item_count(pig);
	IF EXISTS (SELECT FROM public.season3_beds WHERE user_id = pig AND ready_at <> now())
	THEN RAISE EXCEPTION 'tickle did not clamp at maturity'; END IF;
	state := public.farm_action('harvest',5,'{"crop":"clover","beats":["up"]}');
	IF state#>>'{receipt,amount}' IS DISTINCT FROM '4' OR state#>>'{receipt,bonus}' IS DISTINCT FROM 'false'
	THEN RAISE EXCEPTION 'wrong rhythm lost guaranteed boosted yield: %',state; END IF;
	state := public.farm_action('harvest',6,'{"crop":"moonberry","beats":["down","left","right","up"]}');
	IF state#>>'{receipt,amount}' IS DISTINCT FROM '6' OR state#>>'{farm,stock,moonberry}' IS DISTINCT FROM '6'
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = pig AND season_id = 'snout_season_3') IS DISTINCT FROM 15
	THEN RAISE EXCEPTION 'berry harvest or accumulated XP incorrect: %',state; END IF;
	RAISE NOTICE 'chk farm: manual tickle debits, streak, growing beds, ready cap and guaranteed yield';

	IF public.farm_action('collect',7)->>'reason' IS DISTINCT FROM 'basket_empty'
		OR public.farm_action('improve',7,'{"item":"glasshouse"}')->>'reason' IS DISTINCT FROM 'short_stock'
		OR public.farm_action('improve',7,'{"item":"barn"}')->>'reason' IS DISTINCT FROM 'invalid_item'
	THEN RAISE EXCEPTION 'empty or unaffordable action debited the farm'; END IF;
	state := public.farm_action('improve',7,'{"item":"duckling"}');
	IF state#>>'{farm,stock,clover}' IS DISTINCT FROM '2'
		OR public.farm_action('improve',8,'{"item":"duckling"}')->>'reason' IS DISTINCT FROM 'owned'
	THEN RAISE EXCEPTION 'duckling pricing or duplicate ownership: %',state; END IF;
	UPDATE public.season3_farms SET basket_at = now() - interval '3 days' WHERE user_id = pig;
	state := public.farm_action('collect',8);
	IF state#>>'{receipt,amount}' IS DISTINCT FROM '4'
		OR state#>>'{farm,stock,compost}' IS DISTINCT FROM '4'
		OR public.farm_action('collect',8)->>'reason' IS DISTINCT FROM 'stale'
		OR public.farm_action('collect',9)->>'reason' IS DISTINCT FROM 'basket_empty'
	THEN RAISE EXCEPTION 'basket capacity or replay: %',state; END IF;
	UPDATE public.season3_farms SET clover = 25, moonberry = 23 WHERE user_id = pig;
	PERFORM public.farm_action('improve',9,'{"item":"rabbit"}');
	PERFORM public.farm_action('improve',10,'{"item":"glasshouse"}');
	state := public.farm_action('improve',11,'{"item":"mill"}');
	IF state#>'{farm,improvements}' IS DISTINCT FROM '{"duckling":true,"rabbit":true,"glasshouse":true,"mill":true}'::jsonb
		OR state#>>'{farm,stock,clover}' IS DISTINCT FROM '0' OR state#>>'{farm,stock,moonberry}' IS DISTINCT FROM '0'
	THEN RAISE EXCEPTION 'helper and building prices: %',state; END IF;
	UPDATE public.season3_farms SET basket_at = now() - interval '1 day' WHERE user_id = pig;
	state := public.farm_action('collect',12);
	IF state#>>'{receipt,amount}' IS DISTINCT FROM '7' THEN RAISE EXCEPTION 'mill basket: %',state; END IF;
	state := public.farm_action('plant',13,'{"crop":"clover","compost":true}');
	IF (state#>>'{farm,beds,clover,ready_at}')::timestamptz IS DISTINCT FROM now() + interval '90 minutes'
	THEN RAISE EXCEPTION 'glasshouse and Compost: %',state; END IF;
	UPDATE public.season3_beds SET planted_at = now() - interval '8 days', ready_at = now() - interval '7 days'
	WHERE user_id = pig;
	UPDATE public.season3_farms SET harvests_today = 6 WHERE user_id = pig;
	state := public.farm_action('harvest',14,'{"crop":"clover"}');
	IF state#>>'{receipt,amount}' IS DISTINCT FROM '5' OR state#>>'{receipt,xp}' IS DISTINCT FROM '0'
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = pig AND season_id = 'snout_season_3') IS DISTINCT FROM 15
	THEN RAISE EXCEPTION 'rabbit, no spoilage or daily XP cap: %',state; END IF;
	RAISE NOTICE 'chk farm: basket cap and replay, upgrades, no spoilage and XP ceiling';

	-- Fair entries have their own per-day ceiling and rolling weekly record.
	IF public.farm_action('enter',15)->>'reason' IS DISTINCT FROM 'short_stock'
		OR public.farm_action('decorate',15,'{"item":"ribbon"}')->>'reason' IS DISTINCT FROM 'locked'
		OR public.farm_action('decorate',15,'{"item":"jam"}')->>'reason' IS DISTINCT FROM 'locked'
	THEN RAISE EXCEPTION 'unearned ribbon, jam or entry'; END IF;
	UPDATE public.season3_farms SET clover = 20, moonberry = 20 WHERE user_id = pig;
	state := public.farm_action('enter',15);
	IF state#>>'{receipt,xp}' IS DISTINCT FROM '5' OR state#>>'{farm,stock,clover}' IS DISTINCT FROM '18'
		OR state#>>'{farm,stock,moonberry}' IS DISTINCT FROM '19'
		OR state#>>'{farm,fair,entries}' IS DISTINCT FROM '1'
		OR state#>>'{farm,heirlooms,ribbon}' IS DISTINCT FROM 'true'
		OR public.farm_action('enter',16)->>'reason' IS DISTINCT FROM 'entered'
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = pig AND season_id = 'snout_season_3') IS DISTINCT FROM 20
	THEN RAISE EXCEPTION 'wrong Fair entry: %',state; END IF;
	UPDATE public.season3_farms SET fair_day = fair_day - 7, fair_entries = 5, best_week = 5 WHERE user_id = pig;
	state := public.farm_action('enter',16);
	IF state#>'{farm,fair}' IS DISTINCT FROM '{"today":true,"best":5,"entries":1}'::jsonb
	THEN RAISE EXCEPTION 'new week must keep best: %',state; END IF;
	UPDATE public.season3_valley SET crates = 11 WHERE singleton;
	state := public.farm_action('contribute',17,'{"crop":"clover"}');
	IF state#>>'{farm,valley,total}' IS DISTINCT FROM '12' OR state#>>'{farm,stock,clover}' IS DISTINCT FROM '13'
		OR state#>>'{farm,heirlooms,bunting}' IS DISTINCT FROM 'true'
	THEN RAISE EXCEPTION 'bridge donation: %',state; END IF;
	PERFORM public.farm_action('contribute',18,'{"crop":"moonberry"}');
	state := public.farm_action('contribute',19,'{"crop":"moonberry"}');
	IF state#>>'{farm,stock,moonberry}' IS DISTINCT FROM '12'
		OR state#>'{farm,valley}' IS DISTINCT FROM '{"total":14,"mine":3,"today":3}'::jsonb
		OR public.farm_action('contribute',20,'{"crop":"moonberry"}')->>'reason' IS DISTINCT FROM 'daily_limit'
	THEN RAISE EXCEPTION 'wrong daily contribution cap: %',state; END IF;
	UPDATE public.season3_valley SET crates = 71 WHERE singleton;
	UPDATE public.season3_farms SET crate_day = crate_day - 1 WHERE user_id = pig;
	state := public.farm_action('contribute',20,'{"crop":"clover"}');
	IF state#>>'{farm,valley,total}' IS DISTINCT FROM '72'
		OR state#>>'{farm,valley,today}' IS DISTINCT FROM '1'
		OR public.farm_action('contribute',21,'{"crop":"moonberry"}')->>'reason' IS DISTINCT FROM 'complete'
	THEN RAISE EXCEPTION 'completed project accepted more crates: %',state; END IF;
	INSERT INTO public.user_tier_claims(user_id,season_id,tier,track)
	VALUES (pig,'snout_season_3',5,'premium');
	state := public.farm_action('decorate',21,'{"item":"jam"}');
	IF state#>>'{farm,decoration}' IS DISTINCT FROM 'jam' OR state#>>'{farm,heirlooms,jam}' IS DISTINCT FROM 'true'
		OR public.farm_action('decorate',22,'{"item":"not_real"}')->>'reason' IS DISTINCT FROM 'locked'
	THEN RAISE EXCEPTION 'claimed pass decoration: %',state; END IF;
	RAISE NOTICE 'chk farm: Fair rollover, herd caps and earned decorations';

	-- Consent, a current accepted friendship and no block in either direction
	-- must still hold on the direct visit, even after an earlier list read.
	INSERT INTO public.friendships(requester_id,receiver_id,status) VALUES (friend_id,pig,'accepted');
	PERFORM set_config('smoke.uid',friend_id::text,true);
	IF public.farm_visit(pig)->>'reason' IS DISTINCT FROM 'unavailable'
		OR public.farm_neighbors()->'neighbors' IS DISTINCT FROM '[]'::jsonb
	THEN RAISE EXCEPTION 'a private farm leaked'; END IF;
	PERFORM set_config('smoke.uid',pig::text,true);
	IF public.farm_action('share',22,'{"enabled":"true"}')->>'reason' IS DISTINCT FROM 'invalid_args'
		OR public.farm_action('share',22,'{"enabled":true}')#>>'{farm,sharing}' IS DISTINCT FROM 'true'
	THEN RAISE EXCEPTION 'sharing requires a real boolean'; END IF;
	PERFORM set_config('smoke.uid',friend_id::text,true);
	state := public.farm_visit(pig);
	IF state#>>'{visit,name}' IS DISTINCT FROM 'Sprout' OR state#>>'{visit,decoration}' IS DISTINCT FROM 'jam'
		OR state#>>'{visit,beds,clover}' IS DISTINCT FROM 'empty'
		OR state#>>'{visit,improvements,mill}' IS DISTINCT FROM 'true'
		OR (state->'visit') - ARRAY['name','beds','improvements','decoration','ribbon'] IS DISTINCT FROM '{}'::jsonb
		OR public.farm_neighbors()#>>'{neighbors,0,id}' IS DISTINCT FROM pig::text
		OR public.farm_visit(friend_id)->>'reason' IS DISTINCT FROM 'unavailable'
	THEN RAISE EXCEPTION 'public view has missing or private fields: %',state; END IF;
	PERFORM set_config('smoke.blocked',pig::text,true);
	IF public.farm_neighbors()->'neighbors' IS DISTINCT FROM '[]'::jsonb
		OR public.farm_visit(pig)->>'reason' IS DISTINCT FROM 'unavailable'
	THEN RAISE EXCEPTION 'blocked farm leaked'; END IF;
	PERFORM set_config('smoke.blocked','',true);
	DELETE FROM public.friendships WHERE receiver_id = pig AND requester_id = friend_id;
	IF public.farm_visit(pig)->>'reason' IS DISTINCT FROM 'unavailable'
	THEN RAISE EXCEPTION 'unfriended farm leaked'; END IF;
	PERFORM set_config('smoke.uid',pig::text,true);
	PERFORM public.farm_action('share',23,'{"enabled":false}');
	INSERT INTO public.friendships(requester_id,receiver_id,status) VALUES (pig,friend_id,'accepted');
	PERFORM set_config('smoke.uid',friend_id::text,true);
	IF public.farm_visit(pig)->>'reason' IS DISTINCT FROM 'unavailable'
		OR public.farm_neighbors()->'neighbors' IS DISTINCT FROM '[]'::jsonb
	THEN RAISE EXCEPTION 'cached permission survived opt-out'; END IF;
	PERFORM set_config('smoke.uid',pig::text,true);
	IF (public.farm_state()#>>'{farm,sharing}') IS DISTINCT FROM 'false'
		OR public.farm_action('harvest',NULL,'{}')->>'reason' IS DISTINCT FROM 'stale'
		OR public.farm_action('hack',24,'{}')->>'reason' IS DISTINCT FROM 'invalid_action'
		OR public.farm_action('plant',24,'[]')->>'reason' IS DISTINCT FROM 'invalid_args'
		OR public.farm_action('plant',24,jsonb_build_object('crop',repeat('x',513)))->>'reason' IS DISTINCT FROM 'invalid_args'
	THEN RAISE EXCEPTION 'invalid action changed the farm'; END IF;
	PERFORM set_config('smoke.uid','',true);
	IF public.farm_state()->>'reason' IS DISTINCT FROM 'unauthenticated'
		OR public.farm_action('collect',24)->>'reason' IS DISTINCT FROM 'unauthenticated'
		OR public.farm_neighbors()->>'reason' IS DISTINCT FROM 'unauthenticated'
		OR public.farm_visit(pig)->>'reason' IS DISTINCT FROM 'unauthenticated'
	THEN RAISE EXCEPTION 'missing auth was accepted'; END IF;
	PERFORM set_config('smoke.uid',pig::text,true);
	-- Freeze the end at this transaction's clock with the flip flag still set.
	UPDATE public.seasons SET starts_at = LEAST(starts_at, now() - interval '1 second'), ends_at = now()
	WHERE id = 'snout_season_3';
	IF public.farm_state()->>'reason' IS DISTINCT FROM 'inactive'
		OR public.farm_action('enter',24)->>'reason' IS DISTINCT FROM 'inactive'
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = pig AND season_id = 'snout_season_3') IS DISTINCT FROM 25
	THEN RAISE EXCEPTION 'farm paid XP at its exclusive end'; END IF;
	PERFORM public.unflip_season_3();
	IF public.farm_action('collect',24)->>'reason' IS DISTINCT FROM 'inactive'
		OR public.farm_state()->>'reason' IS DISTINCT FROM 'inactive'
		OR public.farm_neighbors()->>'reason' IS DISTINCT FROM 'inactive'
		OR public.farm_visit(friend_id)->>'reason' IS DISTINCT FROM 'inactive'
	THEN RAISE EXCEPTION 'farm still reachable after unflip'; END IF;
	PERFORM public.grant_season_xp(pig, 3);
	IF (SELECT xp FROM public.user_season_progress
			WHERE user_id = pig AND season_id = 'snout_season_2') IS DISTINCT FROM 3
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = pig AND season_id = 'snout_season_3') IS DISTINCT FROM 25
	THEN RAISE EXCEPTION 'rollback did not restore XP routing or preserve earned farm XP'; END IF;
	RAISE NOTICE 'chk farm: opt-in, blocked and former friends, invalid data, anonymous calls and rollback';
END;
$farm$;
ROLLBACK;
