-- Disposable DB only. Two sessions race a harvest, the final crate, Home tickles and Fair entries.
-- Each first write stays uncommitted until the other session has been sent.
DO $setup$
DECLARE
	p1 uuid := '00000000-0000-0000-0000-0000000d2001';
	p2 uuid := '00000000-0000-0000-0000-0000000d2002';
BEGIN
	UPDATE public.seasons SET starts_at = now() - interval '21 days', ends_at = now() + interval '14 days'
	WHERE id = 'snout_season_2';
	UPDATE public.seasons SET starts_at = now() - interval '80 days', ends_at = now() - interval '30 days'
	WHERE id NOT IN ('snout_season_2','snout_season_3');
	PERFORM public.flip_season_3();
	INSERT INTO auth.users (id) VALUES (p1), (p2);
	INSERT INTO public.profiles (id, username) VALUES (p1,'Rose'),(p2,'Rue');
	PERFORM set_config('smoke.uid',p1::text,true);
	PERFORM public.farm_state();
	PERFORM set_config('smoke.uid',p2::text,true);
	PERFORM public.farm_state();
	UPDATE public.season3_farms SET clover = 3, moonberry = 5 WHERE user_id = p2;
	UPDATE public.season3_valley SET crates = 71 WHERE singleton;
	UPDATE public.season3_beds SET ready_at = now() + interval '4 hours' WHERE user_id = p2;
	INSERT INTO public.season3_beds (user_id, crop, planted_at, ready_at, composted)
	VALUES (p2, 'moonberry', now(), now() + interval '8 hours', false);
	INSERT INTO public.user_items (user_id,item_count,last_increment,sponsor_tickle_count)
	VALUES (p2,1,now(),1)
	ON CONFLICT (user_id) DO UPDATE SET
		item_count = 1, last_increment = now(), sponsor_tickle_count = 1, regen_progress = 0;
END;
$setup$;

DO $overlap$
DECLARE
	conn text := 'host=127.0.0.1 dbname=' || current_database() || ' user=postgres password=postgres options=-cstatement_timeout=30000';
	p1 uuid := '00000000-0000-0000-0000-0000000d2001';
	p2 uuid := '00000000-0000-0000-0000-0000000d2002';
	gather text := $q$SELECT public.farm_action('harvest',0,'{"crop":"clover"}')$q$;
	first_result jsonb;
	second_result jsonb;
	direct_pid integer;
	fair_pid integer;
	xp_before integer;
	deadline timestamptz;
	original_clover_ready timestamptz;
	original_moonberry_ready timestamptz;
BEGIN
	PERFORM dblink_connect('farm_a',conn);
	PERFORM dblink_connect('farm_b',conn);
	PERFORM dblink_exec('farm_a',format('SET smoke.uid=%L',p1));
	PERFORM dblink_exec('farm_b',format('SET smoke.uid=%L',p1));
	PERFORM dblink_exec('farm_a','BEGIN');
	SELECT result INTO first_result FROM dblink('farm_a',gather) AS r(result jsonb);
	PERFORM dblink_send_query('farm_b',gather);
	PERFORM dblink_exec('farm_a','COMMIT');
	SELECT result INTO second_result FROM dblink_get_result('farm_b') AS r(result jsonb);
	PERFORM result FROM dblink_get_result('farm_b') AS r(result jsonb);
	IF first_result#>>'{receipt,amount}' IS DISTINCT FROM '3'
		OR second_result->>'reason' IS DISTINCT FROM 'stale'
		OR second_result#>>'{farm,stock,clover}' IS DISTINCT FROM '3'
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = p1 AND season_id = 'snout_season_3') IS DISTINCT FROM 3
	THEN RAISE EXCEPTION 'overlapping harvest: %, %',first_result,second_result; END IF;

	PERFORM dblink_exec('farm_b',format('SET smoke.uid=%L',p2));
	PERFORM dblink_exec('farm_a','BEGIN');
	SELECT result INTO first_result FROM dblink('farm_a',
		$q$SELECT public.farm_action('contribute',1,'{"crop":"clover"}')$q$) AS r(result jsonb);
	PERFORM dblink_send_query('farm_b',
		$q$SELECT public.farm_action('contribute',0,'{"crop":"clover"}')$q$);
	PERFORM dblink_exec('farm_a','COMMIT');
	SELECT result INTO second_result FROM dblink_get_result('farm_b') AS r(result jsonb);
	PERFORM result FROM dblink_get_result('farm_b') AS r(result jsonb);
	IF first_result#>>'{farm,valley,total}' IS DISTINCT FROM '72'
		OR first_result#>>'{farm,stock,clover}' IS DISTINCT FROM '0'
		OR second_result->>'reason' IS DISTINCT FROM 'complete'
		OR second_result#>>'{farm,stock,clover}' IS DISTINCT FROM '3'
		OR second_result#>>'{farm,valley,mine}' IS DISTINCT FROM '0'
	THEN RAISE EXCEPTION 'last crate was charged twice: %, %',first_result,second_result; END IF;

	-- Put the sponsored transaction at its user_items checkpoint. The legacy
	-- RPC must queue there before taking the farm lock.
	SELECT ready_at INTO original_clover_ready FROM public.season3_beds
	WHERE user_id = p2 AND crop = 'clover';
	SELECT ready_at INTO original_moonberry_ready FROM public.season3_beds
	WHERE user_id = p2 AND crop = 'moonberry';
	PERFORM dblink_exec('farm_a', format('SET smoke.uid=%L', p2));
	SELECT pid INTO direct_pid FROM dblink('farm_a', 'SELECT pg_backend_pid()') AS r(pid integer);
	PERFORM dblink_exec('farm_b', 'BEGIN');
	PERFORM dblink_exec('farm_b', format('UPDATE public.user_items SET item_count = item_count WHERE user_id = %L', p2));
	PERFORM dblink_send_query('farm_a', 'SELECT public.update_profile_and_item_count(auth.uid())');
	deadline := clock_timestamp() + interval '5 seconds';
	WHILE cardinality(pg_blocking_pids(direct_pid)) = 0 LOOP
		IF clock_timestamp() >= deadline THEN RAISE EXCEPTION 'direct tickle never waited for user_items'; END IF;
		PERFORM pg_sleep(0.01);
	END LOOP;
	SELECT result INTO first_result FROM dblink('farm_b', 'SELECT public.update_home_tickle(auth.uid())') AS r(result jsonb);
	PERFORM dblink_exec('farm_b', 'COMMIT');
	SELECT result INTO second_result FROM dblink_get_result('farm_a') AS r(result jsonb);
	PERFORM result FROM dblink_get_result('farm_a') AS r(result jsonb);
	IF first_result->>'sponsored' IS DISTINCT FROM 'true'
		OR first_result->>'sponsor_balance' IS DISTINCT FROM '0'
		OR first_result->>'farm_revision' IS DISTINCT FROM '1'
		OR second_result->>'farm_revision' IS DISTINCT FROM '2'
		OR (SELECT count(*) FROM public.rewarded_ad_consumptions WHERE user_id = p2) <> 1
		OR (SELECT ready_at FROM public.season3_beds WHERE user_id = p2 AND crop = 'clover')
			IS DISTINCT FROM original_clover_ready - interval '20 minutes'
		OR (SELECT ready_at FROM public.season3_beds WHERE user_id = p2 AND crop = 'moonberry')
			IS DISTINCT FROM original_moonberry_ready - interval '20 minutes'
	THEN RAISE EXCEPTION 'overlapping direct and sponsored tickles: %, %',first_result,second_result; END IF;

	-- Both offers are valid at revision 2. Hold Pip's write while Luna's
	-- request waits on the same farm row.
	SELECT xp INTO xp_before FROM public.user_season_progress
	WHERE user_id = p2 AND season_id = 'snout_season_3';
	SELECT pid INTO fair_pid FROM dblink('farm_b','SELECT pg_backend_pid()') AS r(pid integer);
	PERFORM dblink_exec('farm_a','BEGIN');
	SELECT result INTO first_result FROM dblink('farm_a',
		$q$SELECT public.farm_action('enter',2,'{"guest":"pip"}')$q$) AS r(result jsonb);
	PERFORM dblink_send_query('farm_b',
		$q$SELECT public.farm_action('enter',2,'{"guest":"luna"}')$q$);
	deadline := clock_timestamp() + interval '5 seconds';
	WHILE cardinality(pg_blocking_pids(fair_pid)) = 0 LOOP
		IF clock_timestamp() >= deadline THEN RAISE EXCEPTION 'conflicting Fair entry never waited for the farm'; END IF;
		PERFORM pg_sleep(0.01);
	END LOOP;
	PERFORM dblink_exec('farm_a','COMMIT');
	SELECT result INTO second_result FROM dblink_get_result('farm_b') AS r(result jsonb);
	PERFORM result FROM dblink_get_result('farm_b') AS r(result jsonb);
	IF first_result->'receipt' IS DISTINCT FROM '{"guest":"pip","visits":1,"entries":1,"xp":5,"title":null}'::jsonb
		OR second_result->>'reason' IS DISTINCT FROM 'stale'
		OR second_result#>>'{farm,revision}' IS DISTINCT FROM '3'
		OR second_result#>>'{farm,stock,clover}' IS DISTINCT FROM '0'
		OR second_result#>>'{farm,stock,moonberry}' IS DISTINCT FROM '5'
		OR second_result#>>'{farm,guestbook,visits,luna}' IS DISTINCT FROM '0'
		OR second_result#>>'{farm,guestbook,last}' IS DISTINCT FROM 'pip'
		OR second_result#>'{farm,guestbook,offers}' IS DISTINCT FROM '{"clover":"hazel","moonberry":"luna","mixed":"dot"}'::jsonb
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = p2 AND season_id = 'snout_season_3') IS DISTINCT FROM COALESCE(xp_before,0) + 5
	THEN RAISE EXCEPTION 'conflicting Fair entries charged or rotated two lanes: %, %',first_result,second_result; END IF;
	PERFORM dblink_disconnect('farm_a');
	PERFORM dblink_disconnect('farm_b');
	RAISE NOTICE 'chk farm: overlapping harvest, final crate and sponsored and direct Home tickles';
	RAISE NOTICE 'chk fair guestbook: competing guests through two connections, one charge and one XP grant';
END;
$overlap$;
SELECT public.unflip_season_3();
