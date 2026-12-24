-- Private County Fair progression, using the same RPCs as the farm sheet.
BEGIN;
SET LOCAL TIME ZONE 'Pacific/Auckland';

-- Recreate the catalog access policies omitted by the disposable stub.
GRANT SELECT ON public.titles TO authenticated, anon;
GRANT SELECT ON public.user_titles TO authenticated;
ALTER TABLE public.titles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_titles ENABLE ROW LEVEL SECURITY;
CREATE POLICY d3_titles_read ON public.titles FOR SELECT USING (true);
CREATE POLICY d3_user_titles_read ON public.user_titles FOR SELECT TO authenticated USING (user_id = auth.uid());
SET LOCAL ROLE authenticated;
DO $dark$
BEGIN
	IF EXISTS (SELECT FROM public.titles WHERE id IN ('fair_host','friend_of_the_valley','keeper_of_the_guestbook'))
	THEN RAISE EXCEPTION 'new guestbook titles were visible before flip'; END IF;
END;
$dark$;
RESET ROLE;

DO $guestbook$
DECLARE
	pig uuid := '00000000-0000-0000-0000-0000000d3001';
	neighbor uuid := '00000000-0000-0000-0000-0000000d3002';
	late_pig uuid := '00000000-0000-0000-0000-0000000d3003';
	today date := (now() AT TIME ZONE 'UTC')::date;
	same_week date := today + CASE WHEN extract(isodow FROM today) = 1 THEN 1 ELSE -1 END;
	guests text[] := ARRAY['pip','luna','dot','hazel','fern','ash','moss','bramble','maple'];
	lanes text[] := ARRAY['clover','moonberry','mixed'];
	guest text;
	lane text;
	next_lane text;
	bed_crop text;
	expected_entries integer;
	expected_title text;
	state jsonb;
	args jsonb;
	rev bigint;
	original jsonb;
BEGIN
	UPDATE public.seasons SET starts_at = now() - interval '28 days', ends_at = now() + interval '14 days'
	WHERE id = 'snout_season_2';
	UPDATE public.seasons SET starts_at = now() - interval '80 days', ends_at = now() - interval '30 days'
	WHERE id NOT IN ('snout_season_2','snout_season_3');
	PERFORM public.flip_season_3();
	INSERT INTO auth.users (id) VALUES (pig), (neighbor), (late_pig);
	INSERT INTO public.profiles (id,username) VALUES (pig,'Cricket'), (neighbor,'Willow'), (late_pig,'Bloom');
	INSERT INTO public.user_items (user_id,item_count,last_increment) VALUES (pig,0,now());
	PERFORM set_config('smoke.uid',pig::text,true);
	state := public.farm_state()->'farm';
	IF state->'guestbook' IS DISTINCT FROM '{
		"plan":"clover","last":null,"reopens_at":null,
		"offers":{"clover":"pip","moonberry":"luna","mixed":"dot"},
		"visits":{"pip":0,"hazel":0,"moss":0,"luna":0,"fern":0,"bramble":0,"dot":0,"ash":0,"maple":0}
	}'::jsonb
	THEN RAISE EXCEPTION 'first farm must show three fresh guest offers: %',state; END IF;
	original := state;
	state := public.farm_action('plan',0,'{"guest":"luna"}');
	IF state->'receipt' IS DISTINCT FROM '{"guest":"luna"}'::jsonb
		OR state#>>'{farm,guestbook,plan}' IS DISTINCT FROM 'moonberry'
		OR state#>'{farm,stock}' IS DISTINCT FROM original->'stock'
		OR public.farm_action('enter',1,'{"guest":"luna"}')->>'reason' IS DISTINCT FROM 'short_stock'
	THEN RAISE EXCEPTION 'planning is free even when an entry is unaffordable: %',state; END IF;
	state := public.farm_action('harvest',1,'{"crop":"clover"}');
	IF state#>>'{farm,stock,clover}' IS DISTINCT FROM '3' OR public.tickle_balance(pig) IS DISTINCT FROM 0
	THEN RAISE EXCEPTION 'a pig with zero tickles must harvest entry stock: %',state; END IF;
	state := public.farm_action('enter',2,'{"guest":"pip"}');
	IF state->'receipt' IS DISTINCT FROM '{"guest":"pip","visits":1,"entries":1,"xp":5,"title":null}'::jsonb
		OR state#>'{farm,fair}' IS DISTINCT FROM '{"today":true,"best":1,"entries":1}'::jsonb
		OR state#>'{farm,stock}' IS DISTINCT FROM '{"clover":0,"moonberry":0,"seeds":2,"compost":1}'::jsonb
		OR state#>'{farm,guestbook,offers}' IS DISTINCT FROM '{"clover":"hazel","moonberry":"luna","mixed":"dot"}'::jsonb
		OR state#>>'{farm,guestbook,last}' IS DISTINCT FROM 'pip'
		OR state#>>'{farm,guestbook,plan}' IS DISTINCT FROM 'moonberry'
		OR (state#>>'{farm,guestbook,reopens_at}')::timestamptz IS DISTINCT FROM (today + 1)::timestamp AT TIME ZONE 'UTC'
		OR public.farm_action('enter',2,'{"guest":"pip"}')->>'reason' IS DISTINCT FROM 'stale'
		OR public.farm_action('enter',3,'{"guest":"luna"}')->>'reason' IS DISTINCT FROM 'entered'
	THEN RAISE EXCEPTION 'first entry must fill one guestbook mark and close until midnight UTC: %',state; END IF;
	state := public.farm_action('plan',3,'{"guest":"dot"}');
	IF state->'receipt' IS DISTINCT FROM '{"guest":"dot"}'::jsonb
		OR state#>>'{farm,guestbook,plan}' IS DISTINCT FROM 'mixed'
		OR state#>>'{farm,guestbook,last}' IS DISTINCT FROM 'pip'
		OR state#>'{farm,fair}' IS DISTINCT FROM '{"today":true,"best":1,"entries":1}'::jsonb
	THEN RAISE EXCEPTION 'planning must stay open after an entry: %',state; END IF;

	-- Move the last-entry date rather than mint stock or write guest counts.
	-- On Monday, use Tuesday to model a prior entry on the same weekly card.
	FOR i IN 2..45 LOOP
		guest := guests[1 + (i - 1) % 9];
		lane := lanes[1 + (i - 1) % 3];
		next_lane := lanes[1 + i % 3];
		expected_entries := CASE WHEN i BETWEEN 3 AND 6 THEN i - 1 ELSE 1 END;
		UPDATE public.season3_farms SET fair_day = CASE
			WHEN i = 2 THEN today - 14 WHEN i BETWEEN 3 AND 6 THEN same_week ELSE today - 7 END
		WHERE user_id = pig;
		original := public.farm_state()->'farm';
		IF original#>'{guestbook,reopens_at}' IS DISTINCT FROM 'null'::jsonb
			OR original#>>ARRAY['guestbook','offers',lane] IS DISTINCT FROM guest
			OR (i = 2 AND original#>'{guestbook,offers}' IS DISTINCT FROM '{"clover":"hazel","moonberry":"luna","mixed":"dot"}'::jsonb)
		THEN RAISE EXCEPTION 'day rollover or independent guest rotation failed at %: %', i,original; END IF;

		FOREACH bed_crop IN ARRAY ARRAY['clover','moonberry'] LOOP
			IF lane <> 'mixed' AND lane <> bed_crop THEN CONTINUE; END IF;
			state := public.farm_action('plant',(original->>'revision')::bigint,jsonb_build_object('crop',bed_crop));
			IF state->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'plant failed: %',state; END IF;
			UPDATE public.season3_beds SET ready_at = now() WHERE user_id = pig AND crop = bed_crop;
			state := public.farm_action('harvest',(state#>>'{farm,revision}')::bigint,jsonb_build_object('crop',bed_crop));
			IF state->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'harvest failed: %',state; END IF;
			original := state->'farm';
		END LOOP;

		-- A shipped client sends an empty entry, which still serves the mixed guest.
		args := jsonb_build_object('guest',guest);
		IF i = 3 THEN
			state := public.farm_action('plan',(original->>'revision')::bigint,'{"guest":"hazel"}');
			IF state#>>'{farm,guestbook,plan}' IS DISTINCT FROM 'clover'
			THEN RAISE EXCEPTION 'plan failed before legacy entry: %',state; END IF;
			original := state->'farm';
			args := '{}'::jsonb;
		END IF;
		IF i = 45 THEN
			BEGIN
				state := public.farm_action('enter',(original->>'revision')::bigint,'{"guest":"pip"}');
				IF state#>>'{receipt,visits}' IS DISTINCT FROM '6'
					OR state#>>'{farm,guestbook,visits,maple}' IS DISTINCT FROM '4'
					OR state#>'{receipt,title}' IS DISTINCT FROM 'null'::jsonb
				THEN RAISE EXCEPTION '45 total visits do not qualify with a guest below five: %',state; END IF;
				RAISE SQLSTATE 'T3000';
			EXCEPTION WHEN SQLSTATE 'T3000' THEN
				-- Undo this alternate 45th visit before serving Maple.
				NULL;
			END;
		END IF;
		state := public.farm_action('enter',(original->>'revision')::bigint,args);
		expected_title := CASE i WHEN 3 THEN 'fair_host' WHEN 9 THEN 'friend_of_the_valley'
			WHEN 45 THEN 'keeper_of_the_guestbook' END;
		IF state->'receipt' IS DISTINCT FROM jsonb_build_object(
				'guest',guest,'visits',1 + (i - 1) / 9,'entries',expected_entries,'xp',5,'title',expected_title
			)
			OR state#>'{farm,fair}' IS DISTINCT FROM jsonb_build_object(
				'today',true,'best',least(5,greatest(1,i - 1)),'entries',expected_entries
			)
			OR state#>>'{farm,guestbook,last}' IS DISTINCT FROM guest
			OR state#>>'{farm,guestbook,plan}' IS DISTINCT FROM next_lane
			OR state#>>ARRAY['farm','guestbook','offers',lane] IS DISTINCT FROM guests[1 + (i + 2) % 9]
			OR (state#>'{farm,guestbook,offers}') - lane IS DISTINCT FROM (original#>'{guestbook,offers}') - lane
			OR (state#>'{farm,guestbook,visits}') - guest IS DISTINCT FROM (original#>'{guestbook,visits}') - guest
			OR (state#>>ARRAY['farm','guestbook','visits',guest])::integer IS DISTINCT FROM 1 + (i - 1) / 9
			OR (state#>>'{farm,stock,clover}')::integer IS DISTINCT FROM
				(original#>>'{stock,clover}')::integer - (CASE lane WHEN 'clover' THEN 3 WHEN 'mixed' THEN 2 ELSE 0 END)
			OR (state#>>'{farm,stock,moonberry}')::integer IS DISTINCT FROM
				(original#>>'{stock,moonberry}')::integer - (CASE lane WHEN 'moonberry' THEN 5 WHEN 'mixed' THEN 1 ELSE 0 END)
		THEN RAISE EXCEPTION 'guest entry, price, ribbon or reward failed at %: %',i,state; END IF;
	END LOOP;
	IF state#>'{farm,guestbook,visits}' IS DISTINCT FROM '{
		"pip":5,"hazel":5,"moss":5,"luna":5,"fern":5,"bramble":5,"dot":5,"ash":5,"maple":5
	}'::jsonb
		OR state#>'{farm,stock}' IS DISTINCT FROM '{"clover":15,"moonberry":60,"seeds":2,"compost":1}'::jsonb
		OR state#>>'{farm,harvests}' IS DISTINCT FROM '60'
		OR public.tickle_balance(pig) IS DISTINCT FROM 0
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = pig AND season_id = 'snout_season_3') IS DISTINCT FROM 243
		OR (SELECT array_agg(title_id ORDER BY title_id) FROM public.user_titles WHERE user_id = pig)
			IS DISTINCT FROM ARRAY['fair_host','friend_of_the_valley','keeper_of_the_guestbook']
	THEN RAISE EXCEPTION '45 entries exceeded the economy or left a title unearned: %',state; END IF;
	RAISE NOTICE 'chk fair guestbook: three lanes, legacy mixed entry, missed days, ribbons, exact prices and all 45 entries';

	UPDATE public.season3_farms SET fair_day = today - 1 WHERE user_id = pig;
	state := public.farm_action('enter',(state#>>'{farm,revision}')::bigint,'{"guest":"pip"}');
	IF state#>>'{receipt,visits}' IS DISTINCT FROM '6' OR state#>'{receipt,title}' IS DISTINCT FROM 'null'::jsonb
	THEN RAISE EXCEPTION 'repeat service must keep history without re-awarding the title: %',state; END IF;

	original := state->'farm';
	rev := (original->>'revision')::bigint;
	FOREACH args IN ARRAY ARRAY[
		'{"guest":"pip","visits":99}'::jsonb, '{"guest":"hazel","amount":0}'::jsonb,
		'{"guest":"hazel","title":"fair_host"}'::jsonb, '{"guest":"hazel","user_id":"any"}'::jsonb,
		'{"guest":null}'::jsonb, '{"guest":["hazel"]}'::jsonb, '{"guest":20}'::jsonb
	] LOOP
		IF public.farm_action('enter',rev,args)->>'reason' IS DISTINCT FROM 'invalid_args'
			OR public.farm_action('plan',rev,args)->>'reason' IS DISTINCT FROM 'invalid_args'
		THEN RAISE EXCEPTION 'guest action accepted malformed or forged args: %',args; END IF;
	END LOOP;
	IF public.farm_action('plan',rev,'{}')->>'reason' IS DISTINCT FROM 'invalid_args'
		OR public.farm_action('plan',rev,'{"guest":"pip"}')->>'reason' IS DISTINCT FROM 'invalid_guest'
		OR public.farm_action('enter',rev,'{"guest":"pip"}')->>'reason' IS DISTINCT FROM 'invalid_guest'
		OR public.farm_action('enter',rev,'{"guest":"pretender"}')->>'reason' IS DISTINCT FROM 'invalid_guest'
		OR public.farm_state()->'farm' IS DISTINCT FROM original
	THEN RAISE EXCEPTION 'an unoffered or forged guest changed the farm'; END IF;

	IF has_function_privilege('authenticated','public._farm_fair_offers(public.season3_farms)','EXECUTE')
		OR has_function_privilege('anon','public._farm_fair_offers(public.season3_farms)','EXECUTE')
		OR has_function_privilege('authenticated','public._farm_fair(public.season3_farms,text,jsonb)','EXECUTE')
		OR has_function_privilege('anon','public._farm_fair(public.season3_farms,text,jsonb)','EXECUTE')
	THEN RAISE EXCEPTION 'a player can execute a private Fair helper'; END IF;
	INSERT INTO public.friendships(requester_id,receiver_id,status) VALUES (neighbor,pig,'accepted');
	PERFORM public.farm_action('share',rev,'{"enabled":true}');
	PERFORM set_config('smoke.uid',neighbor::text,true);
	state := public.farm_visit(pig);
	IF state#>>'{visit,name}' IS DISTINCT FROM 'Cricket'
		OR (state->'visit') - ARRAY['name','beds','improvements','decoration','ribbon'] IS DISTINCT FROM '{}'::jsonb
		OR public.farm_state()#>>'{farm,guestbook,visits,pip}' IS DISTINCT FROM '0'
	THEN RAISE EXCEPTION 'neighbor could see private Fair history: %',state; END IF;
	PERFORM set_config('smoke.uid','',true);
	IF public.farm_action('plan',rev,'{"guest":"hazel"}')->>'reason' IS DISTINCT FROM 'unauthenticated'
		OR public.farm_action('supply',rev,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'unauthenticated'
	THEN RAISE EXCEPTION 'unauthenticated guestbook action accepted'; END IF;
	RAISE NOTICE 'chk fair guestbook: malformed/forged args, stale offers, access control and sharing privacy';

	-- Two late players obtain bunting with either crop. Claiming it does not
	-- create a crate, use a quota slot, award XP or force a decoration choice.
	PERFORM set_config('smoke.uid',neighbor::text,true);
	state := public.farm_action('harvest',0,'{"crop":"clover"}');
	IF state#>>'{farm,stock,clover}' IS DISTINCT FROM '3'
		OR public.farm_action('supply',1,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'locked'
		OR public.farm_action('decorate',1,'{"item":"bunting"}')->>'reason' IS DISTINCT FROM 'locked'
	THEN RAISE EXCEPTION 'late-player supply bypassed the incomplete herd project: %',state; END IF;
	UPDATE public.season3_valley SET crates = 71 WHERE singleton;
	PERFORM set_config('smoke.uid',pig::text,true);
	state := public.farm_state()->'farm';
	rev := (state->>'revision')::bigint;
	state := public.farm_action('contribute',rev,'{"crop":"clover"}');
	IF state#>'{farm,valley}' IS DISTINCT FROM '{"total":72,"mine":1,"today":1}'::jsonb
		OR state#>>'{farm,heirlooms,bunting}' IS DISTINCT FROM 'true'
		OR public.farm_action('supply',rev+1,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'owned'
	THEN RAISE EXCEPTION 'crate contributor lost the original bunting unlock: %',state; END IF;
	PERFORM set_config('smoke.uid',neighbor::text,true);
	IF public.farm_action('supply',1,'{"crop":"clover","amount":0}')->>'reason' IS DISTINCT FROM 'invalid_args'
		OR public.farm_action('supply',1,'{"crop":["clover"]}')->>'reason' IS DISTINCT FROM 'invalid_args'
		OR public.farm_action('supply',1,'{"crop":"mixed"}')->>'reason' IS DISTINCT FROM 'invalid_crop'
		OR public.farm_action('supply',1,'{"crop":"moonberry"}')->>'reason' IS DISTINCT FROM 'short_stock'
	THEN RAISE EXCEPTION 'forged or unaffordable supply accepted'; END IF;
	state := public.farm_action('supply',1,'{"crop":"clover"}');
	IF state->'receipt' IS DISTINCT FROM '{"crop":"clover","item":"bunting"}'::jsonb
		OR state#>'{farm,valley}' IS DISTINCT FROM '{"total":72,"mine":0,"today":0}'::jsonb
		OR state#>'{farm,stock}' IS DISTINCT FROM '{"clover":0,"moonberry":0,"seeds":2,"compost":1}'::jsonb
		OR state#>'{farm,heirlooms}' IS DISTINCT FROM '{"jam":false,"bunting":true,"ribbon":false}'::jsonb
		OR state#>>'{farm,decoration}' IS DISTINCT FROM 'none'
		OR public.farm_action('supply',1,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'stale'
		OR public.farm_action('supply',2,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'owned'
		OR public.farm_action('decorate',2,'{"item":"bunting"}')#>>'{farm,decoration}' IS DISTINCT FROM 'bunting'
		OR (SELECT xp FROM public.user_season_progress
			WHERE user_id = neighbor AND season_id = 'snout_season_3') IS DISTINCT FROM 3
		OR EXISTS (SELECT FROM public.user_titles WHERE user_id = neighbor)
	THEN RAISE EXCEPTION 'Clover supply charged twice, affected crates or failed to unlock bunting: %',state; END IF;

	PERFORM set_config('smoke.uid',late_pig::text,true);
	PERFORM public.farm_state();
	PERFORM public.farm_action('harvest',0,'{"crop":"clover"}');
	PERFORM public.farm_action('plant',1,'{"crop":"moonberry"}');
	UPDATE public.season3_beds SET ready_at = now() WHERE user_id = late_pig AND crop = 'moonberry';
	PERFORM public.farm_action('harvest',2,'{"crop":"moonberry"}');
	state := public.farm_action('supply',3,'{"crop":"moonberry"}');
	IF state->'receipt' IS DISTINCT FROM '{"crop":"moonberry","item":"bunting"}'::jsonb
		OR state#>'{farm,valley}' IS DISTINCT FROM '{"total":72,"mine":0,"today":0}'::jsonb
		OR state#>'{farm,stock}' IS DISTINCT FROM '{"clover":3,"moonberry":2,"seeds":2,"compost":1}'::jsonb
		OR state#>>'{farm,heirlooms,bunting}' IS DISTINCT FROM 'true'
	THEN RAISE EXCEPTION 'Moonberry supply used the wrong stock or changed contribution counts: %',state; END IF;
	RAISE NOTICE 'chk fair guestbook: both late supply paths, prices, no double spend or crate/XP awards';

	PERFORM public.unflip_season_3();
	PERFORM set_config('smoke.uid',pig::text,true);
	IF public.farm_state()->>'reason' IS DISTINCT FROM 'inactive'
		OR public.farm_action('plan',rev,'{"guest":"hazel"}')->>'reason' IS DISTINCT FROM 'inactive'
		OR public.farm_action('enter',rev,'{"guest":"hazel"}')->>'reason' IS DISTINCT FROM 'inactive'
		OR public.farm_action('supply',rev,'{"crop":"clover"}')->>'reason' IS DISTINCT FROM 'inactive'
	THEN RAISE EXCEPTION 'an unflipped farm still accepted Fair actions'; END IF;
	-- The service unflip retains earned titles and season progress for their owner.
	IF (SELECT xp FROM public.user_season_progress
		WHERE user_id = pig AND season_id = 'snout_season_3') IS DISTINCT FROM 248
	THEN RAISE EXCEPTION 'unflip removed earned Fair XP'; END IF;

	-- Reopening the same season retains the private guestbook and supplied keepsake.
	PERFORM public.flip_season_3();
	state := public.farm_state()->'farm';
	IF state#>>'{guestbook,visits,pip}' IS DISTINCT FROM '6'
		OR state#>>'{guestbook,last}' IS DISTINCT FROM 'pip'
		OR state#>>'{valley,total}' IS DISTINCT FROM '72'
	THEN RAISE EXCEPTION 'unflip/reflip erased progression: %',state; END IF;
	PERFORM set_config('smoke.uid',neighbor::text,true);
	IF public.farm_state()#>>'{farm,heirlooms,bunting}' IS DISTINCT FROM 'true'
	THEN RAISE EXCEPTION 'unflip/reflip erased the supplied bunting'; END IF;
	PERFORM public.unflip_season_3();
END;
$guestbook$;

SET LOCAL ROLE authenticated;
DO $rolled_back_titles$
BEGIN
	PERFORM set_config('smoke.uid','00000000-0000-0000-0000-0000000d3001',true);
	IF (SELECT jsonb_object_agg(id, name) FROM public.titles
		WHERE id IN ('fair_host','friend_of_the_valley','keeper_of_the_guestbook') AND NOT for_sale) IS DISTINCT FROM
		'{"fair_host":"Fair Host","friend_of_the_valley":"Friend of the Valley","keeper_of_the_guestbook":"Keeper of the Guestbook"}'::jsonb
	THEN RAISE EXCEPTION 'unflip hid an earned, non-store guestbook title from its owner'; END IF;
	PERFORM set_config('smoke.uid','00000000-0000-0000-0000-0000000d3002',true);
	IF EXISTS (SELECT FROM public.titles WHERE id IN ('fair_host','friend_of_the_valley','keeper_of_the_guestbook'))
	THEN RAISE EXCEPTION 'unflip exposed an unearned guestbook title'; END IF;
END;
$rolled_back_titles$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $anon_titles$
BEGIN
	IF EXISTS (SELECT FROM public.titles WHERE id IN ('fair_host','friend_of_the_valley','keeper_of_the_guestbook'))
	THEN RAISE EXCEPTION 'anonymous title catalog exposed the guestbook'; END IF;
	RAISE NOTICE 'chk fair guestbook: catalog darkness and rollback preserve earned non-store titles';
END;
$anon_titles$;
RESET ROLE;
ROLLBACK;
