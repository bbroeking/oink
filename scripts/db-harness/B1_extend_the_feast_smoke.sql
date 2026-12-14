-- Contract for 20261213190000_extend_the_feast_to_0301.sql on production's season
-- rows as of 2026-12-13. run-extend-the-feast.sh seeds those rows, snapshots them
-- into b1_before, then applies the migration twice before this file runs.
DO $smoke$
DECLARE
	s2 public.seasons;
	in_window text[];
BEGIN
	SELECT * INTO s2 FROM public.seasons WHERE id = 'snout_season_2';
	IF s2.ends_at IS DISTINCT FROM '2027-03-01 00:00:00+00'::timestamptz THEN
		RAISE EXCEPTION 'B1: The Feast should end 2027-03-01 00:00 UTC, got %', s2.ends_at;
	END IF;

	-- Only snout_season_2.ends_at moved: every other column of every row is as seeded.
	IF EXISTS (
		SELECT 1
		FROM public.seasons s
		FULL JOIN b1_before b USING (id)
		WHERE s.id IS NULL OR b.id IS NULL
			OR s.name IS DISTINCT FROM b.name
			OR s.starts_at IS DISTINCT FROM b.starts_at
			OR (s.id <> 'snout_season_2' AND s.ends_at IS DISTINCT FROM b.ends_at)
			OR s.total_tiers IS DISTINCT FROM b.total_tiers
			OR s.xp_per_tier IS DISTINCT FROM b.xp_per_tier
			OR s.premium_price_cents IS DISTINCT FROM b.premium_price_cents
			OR s.premium_plus_price_cents IS DISTINCT FROM b.premium_plus_price_cents
	) THEN
		RAISE EXCEPTION 'B1: something other than The Feast''s cutoff changed';
	END IF;

	-- active_season()'s window (starts_at <= t AND ends_at >= t), sampled across the
	-- old cliff, the new last minute, and just past the new ceiling.
	SELECT array_agg(id ORDER BY id) INTO in_window FROM public.seasons
		WHERE starts_at <= '2027-01-04 00:00:01+00' AND ends_at >= '2027-01-04 00:00:01+00';
	IF in_window IS DISTINCT FROM ARRAY['snout_season_2'] THEN
		RAISE EXCEPTION 'B1: just past the old cliff the live season should be The Feast, got %', in_window;
	END IF;
	SELECT array_agg(id ORDER BY id) INTO in_window FROM public.seasons
		WHERE starts_at <= '2027-02-28 23:59:00+00' AND ends_at >= '2027-02-28 23:59:00+00';
	IF in_window IS DISTINCT FROM ARRAY['snout_season_2'] THEN
		RAISE EXCEPTION 'B1: on 2027-02-28 the live season should be The Feast, got %', in_window;
	END IF;
	SELECT array_agg(id ORDER BY id) INTO in_window FROM public.seasons
		WHERE starts_at <= '2027-03-01 00:00:01+00' AND ends_at >= '2027-03-01 00:00:01+00';
	IF in_window IS NOT NULL THEN
		RAISE EXCEPTION 'B1: 2027-03-01 is a ceiling, but % is still live past it', in_window;
	END IF;
END
$smoke$;
